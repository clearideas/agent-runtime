import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

import type { JsonObject } from "@clearideas/agent-runtime-contracts";

import type { SandboxMcpRelay, SandboxProvider } from "./contracts.js";

const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_REQUEST_FRAME_BYTES = MAX_REQUEST_BYTES + 17; // request ID and tab

export interface McpTransport extends SandboxMcpRelay {
  signal: AbortSignal;
}

export const openMcpTransport = async (
  binary: string,
  commandPrefix: readonly string[],
  socket: string,
  request: Parameters<NonNullable<SandboxProvider["openMcpRelay"]>>[1],
  commandSignal: AbortSignal,
  maxConcurrentCalls = 1,
): Promise<McpTransport> => {
  if (
    !Number.isInteger(maxConcurrentCalls) ||
    maxConcurrentCalls < 1 ||
    maxConcurrentCalls > 16
  ) {
    throw new Error("Sandbox MCP maxConcurrentCalls must be between 1 and 16.");
  }
  const source = await readFile(
    new URL("../assets/mcp-relay.py", import.meta.url),
    "utf8",
  );
  const requests = new AbortController();
  const signal = AbortSignal.any([commandSignal, requests.signal]);
  signal.throwIfAborted();
  const child = spawn(
    binary,
    [...commandPrefix, "-I", "-c", source, socket, String(maxConcurrentCalls)],
    {
      stdio: ["pipe", "pipe", "pipe"],
      signal: commandSignal,
      ...(commandPrefix.length === 0
        ? { env: { PATH: process.env.PATH } }
        : {}),
    },
  );
  let resolveReady!: () => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => {
      requests.abort();
      rejectReady(
        new Error(
          "Sandbox MCP relay exited before becoming ready. Check that the sandbox has Python 3.",
        ),
      );
      resolve();
    }),
  );
  child.on("error", (error) => rejectReady(error));
  child.stdin.on("error", () => requests.abort());
  child.stderr.resume();
  const close = async (): Promise<void> => {
    requests.abort();
    child.stdin.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 3_000);
    timer.unref();
    try {
      await closed;
    } finally {
      clearTimeout(timer);
    }
  };

  const active = new Set<string>();
  const fail = (error: unknown): void => {
    rejectReady(error);
    requests.abort();
    child.stdin.end();
  };
  const respond = async (requestId: string, payload: string): Promise<void> => {
    try {
      let message: unknown;
      try {
        message = JSON.parse(payload);
      } catch {
        // Parsed below as an invalid request, without reaching the tool adapter.
      }
      const reply =
        message !== null &&
        typeof message === "object" &&
        !Array.isArray(message)
          ? await request(message as JsonObject, signal)
          : {
              error: {
                code: "invalid_request",
                message: "Expected a JSON object.",
              },
            };
      if (signal.aborted) return;
      const body = JSON.stringify(reply) + "\n";
      const response =
        Buffer.byteLength(body) <= MAX_RESPONSE_BYTES
          ? body
          : '{"error":{"code":"result_too_large","message":"MCP response exceeds 8 MiB."}}\n';
      child.stdin.write(`${requestId}\t${response}`);
    } catch (error) {
      if (!signal.aborted) fail(error);
    } finally {
      active.delete(requestId);
    }
  };

  void (async () => {
    let pending = Buffer.alloc(0);
    let started = false;
    try {
      for await (const chunk of child.stdout) {
        pending = Buffer.concat([pending, Buffer.from(chunk as Uint8Array)]);
        let end: number;
        while ((end = pending.indexOf(10)) >= 0) {
          if (end >= MAX_REQUEST_FRAME_BYTES)
            throw new Error("MCP relay frame exceeds its limit.");
          const line = pending.subarray(0, end).toString("utf8");
          pending = pending.subarray(end + 1);
          if (!started) {
            if (line !== '{"ready":true}')
              throw new Error("Invalid Sandbox MCP relay handshake.");
            started = true;
            resolveReady();
            continue;
          }
          if (signal.aborted) continue;
          const separator = line.indexOf("\t");
          const requestId = line.slice(0, separator);
          if (
            separator < 1 ||
            !/^[1-9][0-9]{0,15}$/u.test(requestId) ||
            end - separator > MAX_REQUEST_BYTES ||
            active.has(requestId) ||
            active.size >= maxConcurrentCalls
          )
            throw new Error("Invalid Sandbox MCP relay request frame.");
          active.add(requestId);
          void respond(requestId, line.slice(separator + 1));
        }
        if (pending.length >= MAX_REQUEST_FRAME_BYTES)
          throw new Error("MCP relay frame exceeds its limit.");
      }
    } catch (error) {
      fail(error);
    }
  })();

  try {
    await ready;
    signal.throwIfAborted();
    return { socket, close, signal };
  } catch (error) {
    await close();
    throw error;
  }
};
