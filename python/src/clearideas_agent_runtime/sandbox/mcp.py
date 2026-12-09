"""Executable catalogs, command grants, and the bounded MCP relay transport."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import os
import re
import shutil
import tempfile
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .._js import json as js_json
from .._js.abort import AbortController, AbortSignal, race_abort
from .._js.errors import Error

MCP_DIRECTORY = "/workspace/mcp"
_ASSETS = Path(__file__).parent / "assets"
_CATALOG_FILES = {".invoke.py": "mcp-invoke.py", "mcp_client.py": "mcp_client.py"}
_MAX_REQUEST = 128 * 1024
_MAX_RESPONSE = 8 * 1024 * 1024
_MAX_FRAME = _MAX_REQUEST + 17
_Request = dict[str, Any]
McpDispatch = Callable[[_Request, AbortSignal], Awaitable[_Request]]


@dataclass
class SandboxMcpRelay:
    socket: str
    close: Callable[[], Awaitable[None]]
    token: str | None = None


def _path_part(name: str) -> str:
    if re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}", name):
        return name
    return "~" + hashlib.sha256(name.encode()).hexdigest()


def validate_mcp_attachment(spec: _Request, target: str, provider: str) -> None:
    if spec.get("mcpCatalog") and (
        target == MCP_DIRECTORY or target.startswith(MCP_DIRECTORY + "/") or MCP_DIRECTORY.startswith(target + "/")
    ):
        raise Error(f"{provider} attachment conflicts with the MCP directory: {target}")


def _failure(code: str, message: str) -> _Request:
    return {"error": {"code": code, "message": message}}


class _McpTransport:
    def __init__(self, process: asyncio.subprocess.Process, dispatch: McpDispatch, concurrency: int) -> None:
        self.process = process
        self.closed = AbortController()
        self.ready: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        self._reader = asyncio.create_task(self._serve(dispatch, concurrency))

    async def _serve(self, dispatch: McpDispatch, concurrency: int) -> None:
        reader, writer = self.process.stdout, self.process.stdin
        assert reader is not None and writer is not None
        active: dict[bytes, asyncio.Task[None]] = {}
        output_lock = asyncio.Lock()

        async def respond(request_id: bytes, payload: bytes) -> None:
            try:
                try:
                    request = js_json.parse(payload)
                except (ValueError, RecursionError):
                    request = None
                if self.closed.signal.aborted:
                    return
                reply = (
                    await dispatch(request, self.closed.signal)
                    if isinstance(request, dict)
                    else _failure("invalid_request", "Expected a JSON object.")
                )
                body = js_json.stringify(reply).encode() + b"\n"
                if len(body) > _MAX_RESPONSE:
                    body = b'{"error":{"code":"result_too_large","message":"MCP response exceeds 8 MiB."}}\n'
                async with output_lock:
                    writer.write(request_id + b"\t" + body)
                    active.pop(request_id, None)
                    await writer.drain()
            except Exception:
                writer.close()
            finally:
                active.pop(request_id, None)

        try:
            if await reader.readline() != b'{"ready":true}\n':
                raise Error("Sandbox MCP relay exited before becoming ready. Check that the sandbox has Python 3.")
            self.ready.set_result(None)
            while frame := await reader.readline():
                request_id, separator, payload = frame.partition(b"\t")
                if (
                    not separator
                    or not re.fullmatch(rb"[1-9][0-9]{0,15}", request_id)
                    or len(frame) > _MAX_FRAME
                    or len(payload) > _MAX_REQUEST
                    or not payload.endswith(b"\n")
                    or request_id in active
                    or len(active) >= concurrency
                ):
                    raise Error("Invalid sandbox MCP relay request frame.")
                active[request_id] = asyncio.create_task(respond(request_id, payload))
        except Exception as error:
            if not self.ready.done():
                self.ready.set_exception(error)
        finally:
            self.closed.abort()
            writer.close()
            pending = list(active.values())
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)

    async def close(self) -> None:
        self.closed.abort()
        if self.process.stdin is not None:
            self.process.stdin.close()
        try:
            await asyncio.wait_for(self.process.wait(), 3)
        except TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                self.process.kill()
            await self.process.wait()
        await self._reader


class McpCommandScope:
    """Reuse the transport and hold a separate capability for each serialized command."""

    def __init__(
        self,
        argv: list[str],
        socket: Callable[[], str],
        *,
        directory: str | None = None,
        guest_socket: str | None = None,
        local: bool = False,
    ) -> None:
        self.directory = Path(tempfile.mkdtemp(prefix="agent-runtime-mcp-", dir=directory)).resolve()
        try:
            self.directory.chmod(0o755)
            for filename, asset in _CATALOG_FILES.items():
                target = self.directory / filename
                target.write_bytes((_ASSETS / asset).read_bytes())
                target.chmod(0o444)
        except BaseException:
            shutil.rmtree(self.directory)
            raise
        self._argv = argv
        self._socket = socket
        self._guest_socket = guest_socket
        self._local = local
        self._transport: _McpTransport | None = None
        self._host_socket: str | None = None
        self._concurrency = 0
        self._dispatch: McpDispatch | None = None
        self._active = False
        self._lifetime = AbortController()

    async def _forward(self, request: _Request, signal: AbortSignal) -> _Request:
        if self._dispatch is None:
            return _failure("mcp_scope_closed", "There is no active sandbox MCP command.")
        return await self._dispatch(request, signal)

    async def open(self, request: McpDispatch, options: _Request) -> SandboxMcpRelay:
        signal = AbortSignal.any([options.get("signal"), self._lifetime.signal])
        signal.throw_if_aborted()
        if self._active:
            raise Error("This sandbox already has an active MCP relay.")
        concurrency = options.get("maxConcurrentCalls", 1)
        if type(concurrency) is not int or not 1 <= concurrency <= 16:
            raise Error("Sandbox MCP maxConcurrentCalls must be between 1 and 16.")
        self._active = True
        aliases: set[Path] = set()
        scope = AbortController()
        command_signal = AbortSignal.any([signal, scope.signal])
        released = False

        async def release() -> None:
            nonlocal released
            if released:
                return
            released = True
            self._dispatch = None
            scope.abort()
            try:
                for alias in aliases:
                    if alias.exists():
                        shutil.rmtree(alias)
            finally:
                self._active = False

        try:
            if {entry.name for entry in self.directory.iterdir()} != set(_CATALOG_FILES):
                raise Error("The previous sandbox MCP catalog was not cleared.")
            for tool in options["tools"]:
                signal.throw_if_aborted()
                name = tool["name"]
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
                    raise Error(f"Invalid runtime MCP tool name: {name}")
                alias = self.directory / _path_part(tool["alias"])
                if alias not in aliases:
                    alias.mkdir(mode=0o755)
                    aliases.add(alias)
                    alias.chmod(0o755)
                    commands = alias / "tools"
                    commands.mkdir(mode=0o755)
                    commands.chmod(0o755)
                target = alias / "tools" / _path_part(tool["sourceTool"])
                with target.open("x", encoding="utf-8") as file:
                    file.write(f"#!/bin/sh\nexec python3 -I '{MCP_DIRECTORY}/.invoke.py' '{name}' \"$@\"\n")
                target.chmod(0o555)
            if not self._transport or self._transport.closed.signal.aborted or self._concurrency != concurrency:
                if self._transport is not None:
                    await self._transport.close()
                self._host_socket = self._socket()
                if self._local:
                    Path(self._host_socket).unlink(missing_ok=True)
                signal.throw_if_aborted()
                process = await asyncio.create_subprocess_exec(
                    *self._argv,
                    "-I",
                    "-c",
                    (_ASSETS / "mcp-relay.py").read_text(),
                    self._host_socket,
                    str(concurrency),
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL,
                    env={"PATH": os.environ.get("PATH", os.defpath)} if self._local else None,
                    limit=_MAX_FRAME,
                )
                self._transport = _McpTransport(process, self._forward, concurrency)
                try:
                    signal.throw_if_aborted()
                    await race_abort(self._transport.ready, signal)
                except BaseException:
                    self._transport.ready.cancel()
                    await self._transport.close()
                    raise
                self._concurrency = concurrency
            signal.throw_if_aborted()
            token = str(uuid.uuid4())

            async def dispatch(input: _Request, transport_signal: AbortSignal) -> _Request:
                supplied = input.pop("scopeToken", None)
                if supplied != token or command_signal.aborted:
                    return _failure("mcp_scope_closed", "This command's MCP scope is unavailable.")
                combined = AbortSignal.any([command_signal, transport_signal])
                return await request(input, combined)

            self._dispatch = dispatch
            assert self._host_socket is not None
            return SandboxMcpRelay(self._guest_socket or self._host_socket, release, token)
        except BaseException:
            await release()
            raise

    async def close(self) -> None:
        self._lifetime.abort()
        self._dispatch = None
        try:
            if self._transport is not None:
                await self._transport.close()
        finally:
            if self.directory.exists():
                shutil.rmtree(self.directory)
