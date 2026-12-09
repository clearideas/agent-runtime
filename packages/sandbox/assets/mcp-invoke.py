"""Invoke the host MCP relay on behalf of a projected tool."""

import argparse
import json
import sys

sys.path.insert(0, "/workspace/mcp")
sys.dont_write_bytecode = True
from mcp_client import MAX_REQUEST, _request


def emit(message):
    output = _request(message)
    print(json.dumps(output, ensure_ascii=False, separators=(",", ":")))


def main():
    tool = sys.argv[1]
    parser = argparse.ArgumentParser(prog=tool, add_help=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--args", metavar="JSON")
    mode.add_argument("--stdin", action="store_true")
    mode.add_argument("-h", "--help", action="store_true")
    options = parser.parse_args(sys.argv[2:])
    if options.help:
        emit({"op": "describe", "name": tool})
        return
    raw = sys.stdin.buffer.read(MAX_REQUEST + 1) if options.stdin else options.args or "{}"
    arguments = json.loads(raw)
    if not isinstance(arguments, dict):
        parser.error("tool arguments must be a JSON object")
    emit({"op": "call", "name": tool, "arguments": arguments})


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
