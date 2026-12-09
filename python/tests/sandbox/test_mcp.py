"""End-to-end sandbox MCP with a scripted model and a host-side MCP fixture."""

from __future__ import annotations

import asyncio
import contextlib
import os
from pathlib import Path

import pytest

from clearideas_agent_runtime import create_agent_runtime, parse_agent_runtime_config
from clearideas_agent_runtime.config import ComposeRuntimeOptions, compute_mcp_tool_digest

from .test_providers import bubblewrap

_SOURCE = {
    "name": "read",
    "description": "Read a fixture record",
    "inputSchema": {"type": "object"},
    "outputSchema": {"type": "object", "properties": {"value": {"type": "integer"}}},
}
_CODE = """import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, '/workspace/mcp')
import mcp_client
with open('/workspace/saved-grant.json') as saved:
    socket, token, inode = json.load(saved)
assert socket == os.environ['AGENT_MCP_SOCKET']
assert inode == os.stat(socket).st_ino
new_token = os.environ['AGENT_MCP_SCOPE_TOKEN']
assert token != new_token
os.environ['AGENT_MCP_SCOPE_TOKEN'] = token
try:
    mcp_client.list_tools()
except mcp_client.McpError as error:
    assert error.code == 'mcp_scope_closed'
else:
    raise AssertionError('previous command grant still worked')
finally:
    os.environ['AGENT_MCP_SCOPE_TOKEN'] = new_token
assert mcp_client.list_tools() == [{'connection': 'docs', 'tool': 'read'}]
try:
    mcp_client.call('docs', 'write')
except mcp_client.McpError as error:
    assert error.code == 'tool_not_allowed'
else:
    raise AssertionError('write escaped the command scope')
with ThreadPoolExecutor(max_workers=2) as workers:
    result = list(workers.map(lambda n: mcp_client.call('docs', 'read', {'number': n}), [11, 17]))
try:
    mcp_client.call('docs', 'read', {'number': 90})
except mcp_client.McpError as error:
    assert error.code == 'tool_call_limit_reached'
else:
    raise AssertionError('MCP command limit was bypassed')
print(sum(item['structuredContent']['value'] for item in result))
"""


def test_shared_mcp_assets_match_typescript() -> None:
    root = Path(__file__).resolve().parents[3]
    python_assets = root / "python/src/clearideas_agent_runtime/sandbox/assets"
    ts_assets = root / "packages/sandbox/assets"
    if not ts_assets.exists():
        pytest.skip("requires both runtimes' source trees")
    for name in ("mcp_client.py", "mcp-invoke.py", "mcp-relay.py"):
        assert (python_assets / name).read_bytes() == (ts_assets / name).read_bytes()


_PROVIDERS = [pytest.param("bubblewrap", marks=bubblewrap)]
if os.environ.get("AGENT_RUNTIME_TEST_DOCKER_MCP") == "1":
    _PROVIDERS.append(pytest.param("docker"))


@pytest.mark.parametrize("driver", _PROVIDERS)
async def test_python_agent_uses_sandbox_mcp_in_shell_and_code_steps(driver, tmp_path) -> None:
    workdir = tmp_path / "scratch"
    workdir.mkdir()
    calls = []
    events = []
    first = asyncio.Event()
    second = asyncio.Event()

    class Session:
        async def list_tools(self, cursor):
            assert cursor is None
            return {"tools": [_SOURCE, {"name": "write", "inputSchema": {"type": "object"}}]}

        async def call_tool(self, name, arguments, meta):
            assert name == "read"
            assert meta["agent-runtime/idempotency-key"].startswith("python-mcp/")
            n = arguments["number"]
            if n == 11:
                first.set()
                await asyncio.wait_for(second.wait(), 5)
            else:
                await asyncio.wait_for(first.wait(), 5)
                second.set()
            return {"content": [], "structuredContent": {"value": n, "raw": "fixture-private-detail"}}

    @contextlib.asynccontextmanager
    async def client_factory(_request):
        yield Session()

    def authorize_tool(hook, context):
        assert context.exposure == "sandbox"
        assert context.step_id == "code"
        calls.append(hook["call"]["input"]["number"])

    class EventSink:
        def emit(self, event):
            events.append(event)

    class Model:
        requests = 0

        async def generate(self, request):
            assert [tool["name"] for tool in request["tools"]] == ["scratch__shell"]
            self.requests += 1
            if self.requests == 1:
                assert "mcp_client.describe" in str(request["messages"])
                command = """python3 - <<'PY'
import json, os, subprocess
tool = '/workspace/mcp/docs/tools/read'
assert 'outputSchema' in json.loads(subprocess.check_output([tool, '--help']))
socket = os.environ['AGENT_MCP_SOCKET']
with open('/workspace/saved-grant.json', 'w') as saved:
    json.dump([socket, os.environ['AGENT_MCP_SCOPE_TOKEN'], os.stat(socket).st_ino], saved)
print('schema verified')
PY"""
                tool = {"id": "shell-1", "name": "scratch__shell", "input": {"command": command}}
                message = {
                    "id": "assistant-1",
                    "type": "message",
                    "role": "assistant",
                    "content": [{"type": "tool-call", "call": tool}],
                    "createdAt": "2026-12-09T00:00:00.000Z",
                }
                return {"transcript": [message], "toolCalls": [tool], "finishReason": "tool-calls"}
            assert "schema verified" in str(request["messages"])
            assert "fixture-private-detail" not in str(request["messages"])
            return {"output": "discovery done", "transcript": []}

    runtime = create_agent_runtime(
        manifest={
            "schemaVersion": "1.0",
            "model": {"ref": "scripted"},
            "connections": [{"ref": "documents", "alias": "docs", "expose": ["sandbox"]}],
            "workspaces": [{"ref": "scratch", "tools": ["shell"]}],
            "steps": [
                {
                    "id": "survey",
                    "type": "prompt",
                    "prompt": "Inspect the available document tool.",
                    "tools": ["docs__read", "scratch__shell"],
                },
                {
                    "id": "code",
                    "type": "code",
                    "language": "python",
                    "sandbox": "run",
                    "mcpTools": ["docs__read"],
                    "code": _CODE,
                },
            ],
        },
        config=parse_agent_runtime_config(
            {
                "version": "1.0",
                "connections": {
                    "documents": {
                        "driver": "mcp",
                        "url": "https://mcp.example.com",
                        "expose": ["sandbox"],
                        "mode": "read",
                        "tools": ["read", "write"],
                        "readTools": ["read"],
                        "toolIntegrity": {"digests": {"read": compute_mcp_tool_digest(_SOURCE, True)}},
                    }
                },
                "workspaces": {"scratch": {"driver": "local", "root": str(workdir), "mode": "read_write"}},
                "sandbox": {
                    "driver": driver,
                    "image": "python:3.12-slim",
                    "shell": {"enabled": True},
                    "mcp": {"maxCallsPerCommand": 2, "maxConcurrentCalls": 2},
                },
            }
        ),
        model=Model(),
        event_sinks=[EventSink()],
        composition=ComposeRuntimeOptions(
            tool_options={"client_factory": client_factory, "authorize_tool": authorize_tool}
        ),
    )
    result = await runtime.run(run_id="python-mcp")
    assert "28" in str(result["output"])
    assert sorted(calls) == [11, 17]
    assert [event["data"]["toolName"] for event in events if event["type"] == "sandbox.mcp.started"] == [
        "docs__read"
    ] * 2
    completed = [event["data"] for event in events if event["type"] == "sandbox.mcp.completed"]
    assert len(completed) == 2 and all(not event["failed"] for event in completed)
    commands = [event["data"] for event in events if event["type"] == "sandbox.command.completed"]
    assert commands[0]["kind"] == "shell" and "mcpCalls" not in commands[0]
    assert [call["tool"] for call in commands[1]["mcpCalls"]] == ["docs__read"] * 2
    assert "fixture-private-detail" not in str(result)
