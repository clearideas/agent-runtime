import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SandboxMcpTool } from "./contracts.js";

export const MCP_DIRECTORY = "/workspace/mcp";
const HELPER = ".invoke.py";
const CLIENT = "mcp_client.py";

const pathPart = (name: string): string =>
  /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/u.test(name)
    ? name
    : `~${createHash("sha256").update(name).digest("hex")}`;

export async function createMcpCatalog(parent = tmpdir()): Promise<string> {
  const directory = await mkdtemp(join(parent, "agent-runtime-mcp-"));
  try {
    await chmod(directory, 0o755);
    for (const [filename, asset] of [
      [HELPER, "mcp-invoke.py"],
      [CLIENT, CLIENT],
    ] as const) {
      await writeFile(
        join(directory, filename),
        await readFile(new URL(`../assets/${asset}`, import.meta.url)),
        { mode: 0o444 },
      );
    }
    return await realpath(directory);
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

/** Populate the run's read-only mount for one command. The session serializes access. */
export async function projectMcpTools(
  directory: string,
  tools: readonly SandboxMcpTool[],
  signal: AbortSignal,
): Promise<() => Promise<void>> {
  const entries = await readdir(directory);
  if (
    entries.length !== 2 ||
    !entries.includes(HELPER) ||
    !entries.includes(CLIENT)
  ) {
    throw new Error("The previous sandbox MCP catalog was not cleared.");
  }
  const aliases = new Set<string>();
  const clear = async (): Promise<void> => {
    await Promise.all(
      [...aliases].map((alias) =>
        rm(join(directory, alias), { recursive: true, force: true }),
      ),
    );
  };

  try {
    for (const { name, alias, sourceTool } of tools) {
      signal.throwIfAborted();
      if (!/^[A-Za-z0-9_-]{1,64}$/u.test(name)) {
        throw new Error(`Invalid runtime MCP tool name: ${name}`);
      }
      const segment = pathPart(alias);
      const connection = join(directory, segment);
      const commands = join(connection, "tools");
      if (!aliases.has(segment)) {
        await mkdir(connection);
        aliases.add(segment);
        await chmod(connection, 0o755);
        await mkdir(commands);
        await chmod(commands, 0o755);
      }
      const command = join(commands, pathPart(sourceTool));
      await writeFile(
        command,
        `#!/bin/sh\nexec python3 -I '${MCP_DIRECTORY}/${HELPER}' '${name}' "$@"\n`,
        { flag: "wx" },
      );
      await chmod(command, 0o555);
    }
    return clear;
  } catch (error) {
    await clear();
    throw error;
  }
}
