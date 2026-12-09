import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createMcpCatalog, projectMcpTools } from "./mcp-catalog.js";
import { openMcpTransport } from "./mcp-relay.js";
import { DockerSandboxProvider } from "./docker.js";
import type { SandboxSpec } from "./contracts.js";

const spec = (overrides: Partial<SandboxSpec> = {}): SandboxSpec => ({
  image: "python:3.12-slim",
  workingDirectory: "/workspace",
  network: "none",
  limits: {
    timeoutMs: 60_000,
    memoryMb: 1024,
    cpuCount: 2,
    processLimit: 128,
    workspaceTmpfsMb: 512,
  },
  ...overrides,
});

describe("DockerSandboxProvider", () => {
  let directory: string;
  let binary: string;
  let log: string;

  beforeEach(async () => {
    directory = await mkdtemp(
      path.join(tmpdir(), "agent-runtime-docker-stub-"),
    );
    binary = path.join(directory, "docker");
    log = path.join(directory, "calls.log");
    await writeFile(
      binary,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\ncase "$1" in\n  create) echo 0123456789abcdef ;;\n  exec) cat >/dev/null; exit 0 ;;\nesac\nexit 0\n`,
    );
    await chmod(binary, 0o755);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("matches concurrent relay replies to their clients when a later request finishes first", async () => {
    // Run the Docker relay script in a local subprocess without a container.
    await writeFile(binary, '#!/bin/sh\nshift 3\nexec "$@"\n');
    let notifySlow!: () => void;
    let releaseSlow!: () => void;
    const slowStarted = new Promise<void>((resolve) => {
      notifySlow = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    let active = 0;
    let peak = 0;
    const relay = await openMcpTransport(
      binary,
      ["exec", "-i", "stub", "python3"],
      `/tmp/agent-runtime-mcp-test-${process.pid}.sock`,
      async (input) => {
        peak = Math.max(peak, ++active);
        if (input.name === "slow") {
          notifySlow();
          await release;
        }
        active -= 1;
        return { output: input.name };
      },
      AbortSignal.timeout(4_000),
      2,
    );
    const lookup = async (name: string) => {
      const connection = createConnection(relay.socket);
      connection.write(JSON.stringify({ op: "call", name }) + "\n");
      const chunks = await Array.fromAsync(connection);
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    };
    const slow = lookup("slow");
    try {
      await slowStarted;
      await expect(lookup("fast")).resolves.toEqual({ output: "fast" });
      expect(peak).toBe(2);
      releaseSlow();
      await expect(slow).resolves.toEqual({ output: "slow" });
    } finally {
      releaseSlow();
      await Promise.allSettled([slow, relay.close()]);
    }
  });

  it("validates images, attachments, and labels without invoking docker", async () => {
    const provider = new DockerSandboxProvider({
      binary,
      allowedImages: ["python:3.12-slim"],
    });
    expect(provider.capabilities).toEqual({ readOnlyAttachments: true });
    await expect(
      provider.validate(spec({ image: "evil:latest" })),
    ).rejects.toThrow(/not allowed/u);
    await expect(
      provider.validate(spec({ network: "restricted" })),
    ).rejects.toThrow(/network/u);
    await expect(
      provider.validate(
        spec({
          attachments: [
            { source: "relative/dir", target: "/workspace/mounts/x" },
          ],
        }),
      ),
    ).rejects.toThrow(/absolute path/u);
    await expect(
      provider.validate(
        spec({
          attachments: [{ source: "/srv/a:b", target: "/workspace/mounts/x" }],
        }),
      ),
    ).rejects.toThrow(/colons/u);
    await expect(
      provider.validate(
        spec({ attachments: [{ source: "/srv/a", target: "/etc" }] }),
      ),
    ).rejects.toThrow(/beneath \/workspace/u);
    await expect(
      provider.validate(spec({ metadata: { "bad key": "x" } })),
    ).rejects.toThrow(/label/u);
    await expect(
      provider.validate(spec({ metadata: { "agent-runtime.run": "run;rm" } })),
    ).rejects.toThrow(/label/u);
    await expect(
      provider.validate(
        spec({
          mcpCatalog: true,
          attachments: [{ source: "/srv/a", target: "/workspace/mcp/alias" }],
        }),
      ),
    ).rejects.toThrow(/conflicts with the MCP directory/u);
    await expect(readFile(log, "utf8")).rejects.toThrow();
  });

  // The stub binary is a POSIX shell script; on Windows the provider would spawn docker.exe.
  it.skipIf(process.platform === "win32")(
    "creates containers with attachments, tmpfs sizing, and labels",
    async () => {
      const provider = new DockerSandboxProvider({
        binary,
        allowedImages: ["python:3.12-slim"],
      });
      const handle = await provider.create(
        spec({
          mcpCatalog: true,
          attachments: [
            { source: "/srv/docs", target: "/workspace/mounts/docs" },
          ],
          metadata: { "agent-runtime.run": "run_1" },
        }),
      );
      expect(handle.providerData?.containerId).toBe("0123456789abcdef");
      const calls = (await readFile(log, "utf8")).trim().split("\n");
      expect(calls[0]).toContain(
        "--tmpfs /workspace:rw,noexec,nosuid,nodev,size=512m",
      );
      expect(calls[0]).toContain(
        "--volume /srv/docs:/workspace/mounts/docs:ro",
      );
      expect(calls[0]).toContain("--label agent-runtime.run=run_1");
      expect(calls[0]).toContain("--memory 1024m --cpus 2 --pids-limit 128");
      expect(calls[0]).toContain("--network none");
      const catalogPath = calls[0]?.match(
        /--mount type=bind,src=(.+?),dst=\/workspace\/mcp,readonly/u,
      )?.[1];
      expect(catalogPath).toBeDefined();
      expect(await readdir(catalogPath!)).toEqual([
        ".invoke.py",
        "mcp_client.py",
      ]);
      expect(calls[1]).toBe("start 0123456789abcdef");
      await provider.terminate(handle);
      await expect(stat(catalogPath!)).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect((await readFile(log, "utf8")).trim().split("\n").at(-1)).toBe(
        "rm -f 0123456789abcdef",
      );
    },
  );
});

describe("Sandbox MCP catalog", () => {
  it("projects safe executable paths and clears command-specific entries", async () => {
    const directory = await createMcpCatalog();
    try {
      const clear = await projectMcpTools(
        directory,
        [
          {
            alias: "vendor",
            sourceTool: "get_vendor",
            name: "vendor__get_vendor",
          },
          { alias: "vendor", sourceTool: "../other", name: "vendor___other" },
        ],
        new AbortController().signal,
      );
      const tools = path.join(directory, "vendor", "tools");
      const files = await readdir(tools);
      expect(files).toHaveLength(2);
      expect(files).toContain("get_vendor");
      expect(files.some((name) => /^~[a-f0-9]{64}$/u.test(name))).toBe(true);
      const command = path.join(tools, "get_vendor");
      expect(await readFile(command, "utf8")).toContain(
        `'vendor__get_vendor' "$@"`,
      );
      if (process.platform !== "win32")
        expect((await stat(command)).mode & 0o777).toBe(0o555);
      await clear();
      expect((await readdir(directory)).sort()).toEqual([
        ".invoke.py",
        "mcp_client.py",
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("removes partially projected tools when a path collides", async () => {
    const directory = await createMcpCatalog();
    try {
      await expect(
        projectMcpTools(
          directory,
          [
            { alias: "vendor", sourceTool: "same", name: "first" },
            { alias: "vendor", sourceTool: "same", name: "second" },
          ],
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code: "EEXIST" });
      expect((await readdir(directory)).sort()).toEqual([
        ".invoke.py",
        "mcp_client.py",
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
