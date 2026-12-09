"""Read MCP tools from an authorized Agent Runtime sandbox command."""

import json
import os
import socket

MAX_REQUEST = 128 * 1024
MAX_RESPONSE = 8 * 1024 * 1024


class McpError(ValueError):
    """A relay error, including tool denial, unavailability, and call limits."""

    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code = code


def _request(message):
    path = os.environ.get("AGENT_MCP_SOCKET")
    if not path:
        raise ValueError("MCP tools are unavailable to this sandbox command.")
    token = os.environ.get("AGENT_MCP_SCOPE_TOKEN")
    if token:
        message = {**message, "scopeToken": token}
    frame = json.dumps(message, allow_nan=False).encode() + b"\n"
    if len(frame) > MAX_REQUEST:
        raise ValueError("MCP arguments exceed the 128 KiB request limit.")
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
        connection.connect(path)
        connection.sendall(frame)
        with connection.makefile("rb") as stream:
            response = stream.readline(MAX_RESPONSE + 1)
    if not response.endswith(b"\n") or len(response) > MAX_RESPONSE:
        raise ValueError("The MCP relay closed before delivering a complete result.")
    result = json.loads(response)
    if "error" in result:
        error = result["error"]
        raise McpError(error["code"], error["message"])
    return result["output"]


def list_tools():
    """Return dictionaries with 'connection' and 'tool' keys. Pass one to describe(**entry)."""
    return _request({"op": "list"})


def describe(connection, tool):
    """Return the tool description, inputSchema, and outputSchema when available."""
    return _request({"op": "describe", "connection": connection, "tool": tool})


def call(connection, tool, arguments=None):
    """Return the full MCP result; outputSchema describes result['structuredContent']."""
    arguments = {} if arguments is None else arguments
    if not isinstance(arguments, dict):
        raise ValueError("MCP tool arguments must be a JSON object.")
    return _request({
        "op": "call", "connection": connection, "tool": tool, "arguments": arguments,
    })
