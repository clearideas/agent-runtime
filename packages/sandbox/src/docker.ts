import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";

import { createMcpCatalog, MCP_DIRECTORY } from "./mcp-catalog.js";
import { McpCommandScope } from "./mcp-command-scope.js";
import { openMcpTransport } from "./mcp-relay.js";

import {
  assertSandboxResourceLimits,
  assertSandboxPath,
  type SandboxCommand,
  type SandboxFileInfo,
  type SandboxHandle,
  type SandboxInputFile,
  type SandboxMcpRelay,
  type SandboxProcessEvent,
  type SandboxProvider,
  type SandboxProviderCapabilities,
  type SandboxSpec,
} from "./contracts.js";

const LABEL_KEY = /^[a-z0-9][a-z0-9._-]*$/u;
const LABEL_VALUE = /^[A-Za-z0-9._:-]*$/u;

export interface DockerSandboxProviderOptions {
  binary?: string;
  allowedImages: string[];
  now?: () => Date;
}

const collect = async (
  binary: string,
  args: string[],
  input?: Uint8Array | string,
  signal?: AbortSignal,
): Promise<{ stdout: Buffer; stderr: Buffer; exitCode: number }> => {
  const child = spawn(binary, args, {
    stdio: ["pipe", "pipe", "pipe"],
    signal,
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const maximumCollectedBytes = 32 * 1024 * 1024;
  let collectedBytes = 0;
  let overflow = false;
  const append = (target: Buffer[], chunk: unknown): void => {
    if (overflow) return;
    const buffer = Buffer.from(chunk as Uint8Array);
    collectedBytes += buffer.byteLength;
    if (collectedBytes > maximumCollectedBytes) {
      overflow = true;
      child.kill("SIGKILL");
      return;
    }
    target.push(buffer);
  };
  child.stdout.on("data", (chunk) => append(stdout, chunk));
  child.stderr.on("data", (chunk) => append(stderr, chunk));
  if (input == null) child.stdin.end();
  else child.stdin.end(input);
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  if (overflow)
    throw new Error(
      `Docker command output exceeded ${maximumCollectedBytes} bytes.`,
    );
  return {
    stdout: Buffer.concat(stdout),
    stderr: Buffer.concat(stderr),
    exitCode,
  };
};

export class DockerSandboxProvider implements SandboxProvider {
  readonly name = "docker";
  readonly capabilities: SandboxProviderCapabilities = {
    readOnlyAttachments: true,
  };
  readonly #binary: string;
  readonly #allowedImages: ReadonlySet<string>;
  readonly #now: () => Date;
  readonly #mcpCatalogs = new Map<string, McpCommandScope>();

  constructor(options: DockerSandboxProviderOptions) {
    if (options.allowedImages.length === 0)
      throw new Error("Docker sandbox requires allowedImages.");
    this.#binary = options.binary ?? "docker";
    this.#allowedImages = new Set(options.allowedImages);
    this.#now = options.now ?? (() => new Date());
  }

  async validate(spec: SandboxSpec): Promise<void> {
    if (!this.#allowedImages.has(spec.image))
      throw new Error(`Docker image is not allowed: ${spec.image}`);
    if (spec.network !== "none")
      throw new Error("Docker reference sandbox only permits network: none.");
    assertSandboxPath(spec.workingDirectory);
    assertSandboxResourceLimits(spec.limits);
    for (const attachment of spec.attachments ?? []) {
      assertSandboxPath(attachment.target);
      if (
        spec.mcpCatalog &&
        (attachment.target === MCP_DIRECTORY ||
          attachment.target.startsWith(`${MCP_DIRECTORY}/`) ||
          MCP_DIRECTORY.startsWith(`${attachment.target}/`))
      ) {
        throw new Error(
          `Docker attachment conflicts with the MCP directory: ${attachment.target}`,
        );
      }
      if (
        !attachment.source.startsWith("/") ||
        attachment.source.includes(":")
      ) {
        throw new Error(
          `Docker attachment source must be an absolute path without colons: ${attachment.source}`,
        );
      }
    }
    for (const [key, value] of Object.entries(spec.metadata ?? {})) {
      if (!LABEL_KEY.test(key) || !LABEL_VALUE.test(String(value))) {
        throw new Error(`Docker label is invalid: ${key}`);
      }
    }
  }

  async create(
    spec: SandboxSpec,
    options?: { signal?: AbortSignal },
  ): Promise<SandboxHandle> {
    await this.validate(spec);
    const name = `agent-runtime-${randomUUID()}`;
    const workspaceSize = spec.limits.workspaceTmpfsMb ?? 256;
    const mcpDirectory = spec.mcpCatalog ? await createMcpCatalog() : undefined;
    const args = [
      "create",
      "--name",
      name,
      "--network",
      "none",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--user",
      "65532:65532",
      "--read-only",
      "--tmpfs",
      `/workspace:rw,noexec,nosuid,nodev,size=${workspaceSize}m,uid=65532,gid=65532,mode=0700`,
      "--tmpfs",
      "/tmp:rw,noexec,nosuid,nodev,size=64m,uid=65532,gid=65532,mode=0700",
      "--workdir",
      spec.workingDirectory,
      "--memory",
      `${spec.limits.memoryMb ?? 512}m`,
      "--cpus",
      String(spec.limits.cpuCount ?? 1),
      "--pids-limit",
      String(spec.limits.processLimit ?? 64),
      ...(spec.attachments ?? []).flatMap((attachment) => [
        "--volume",
        `${attachment.source}:${attachment.target}:ro`,
      ]),
      ...(mcpDirectory
        ? [
            "--mount",
            `type=bind,src=${mcpDirectory},dst=${MCP_DIRECTORY},readonly`,
          ]
        : []),
      ...Object.entries(spec.metadata ?? {}).flatMap(([key, value]) => [
        "--label",
        `${key}=${String(value)}`,
      ]),
      spec.image,
      "sleep",
      "infinity",
    ];
    try {
      const created = await collect(
        this.#binary,
        args,
        undefined,
        options?.signal,
      );
      if (created.exitCode !== 0)
        throw new Error(
          `docker create failed: ${created.stderr.toString("utf8").trim()}`,
        );

      const containerId = created.stdout.toString("utf8").trim();
      if (!/^[a-f0-9]{12,64}$/u.test(containerId)) {
        throw new Error("docker create returned an invalid container ID.");
      }
      const started = await collect(
        this.#binary,
        ["start", containerId],
        undefined,
        options?.signal,
      );
      if (started.exitCode !== 0) {
        throw new Error(
          `docker start failed: ${started.stderr.toString("utf8").trim()}`,
        );
      }
      if (mcpDirectory) {
        this.#mcpCatalogs.set(
          containerId,
          new McpCommandScope(mcpDirectory, (dispatch, signal, concurrency) =>
            openMcpTransport(
              this.#binary,
              ["exec", "-i", containerId, "python3"],
              `/tmp/agent-runtime-mcp-${randomUUID()}.sock`,
              dispatch,
              signal,
              concurrency,
            ),
          ),
        );
      }
      return {
        id: name,
        provider: this.name,
        createdAt: this.#now().toISOString(),
        providerData: { containerId },
      };
    } catch (error) {
      await collect(this.#binary, ["rm", "-f", name]).catch(() => undefined);
      if (mcpDirectory) {
        await rm(mcpDirectory, { recursive: true, force: true });
      }
      throw error;
    }
  }

  async putFiles(
    handle: SandboxHandle,
    files: SandboxInputFile[],
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    const containerId = this.#containerId(handle);
    for (const file of files) {
      const target = assertSandboxPath(file.path);
      const parent = target.slice(0, target.lastIndexOf("/")) || "/workspace";
      const mode = file.mode ?? 0o600;
      if (!Number.isSafeInteger(mode) || mode < 0 || mode > 0o777) {
        throw new Error(`Invalid sandbox file mode: ${String(file.mode)}`);
      }
      const command = `mkdir -p '${parent}' && cat > '${target}' && chmod ${mode.toString(8)} '${target}'`;
      const result = await collect(
        this.#binary,
        ["exec", "-i", containerId, "sh", "-c", command],
        file.content,
        options?.signal,
      );
      if (result.exitCode !== 0)
        throw new Error(
          `docker file staging failed: ${result.stderr.toString("utf8").trim()}`,
        );
    }
  }

  async *execute(
    handle: SandboxHandle,
    command: SandboxCommand,
    options?: { signal?: AbortSignal },
  ): AsyncIterable<SandboxProcessEvent> {
    const containerId = this.#containerId(handle);
    const args = ["exec", "-i"];
    if (command.cwd) args.push("--workdir", assertSandboxPath(command.cwd));
    for (const [name, value] of Object.entries(command.environment ?? {})) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name))
        throw new Error(`Invalid environment name: ${name}`);
      args.push("--env", `${name}=${value}`);
    }
    args.push(containerId, command.command, ...(command.args ?? []));
    const controller = new AbortController();
    const onAbort = (): void => controller.abort(options?.signal?.reason);
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    const timeout = command.timeoutMs
      ? setTimeout(
          () => controller.abort(new Error("Sandbox command timed out.")),
          command.timeoutMs,
        )
      : undefined;
    try {
      const child = spawn(this.#binary, args, {
        stdio: ["ignore", "pipe", "pipe"],
        signal: controller.signal,
      });
      const events: SandboxProcessEvent[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      const append = (event: SandboxProcessEvent): void => {
        events.push(event);
        wake?.();
        wake = undefined;
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (data) => append({ type: "stdout", data }));
      child.stderr.on("data", (data) => append({ type: "stderr", data }));
      child.once("error", (error) => {
        append({ type: "stderr", data: error.message });
      });
      child.once("exit", (code, signal) => {
        append({
          type: "exit",
          exitCode: code ?? 1,
          ...(signal ? { signal } : {}),
        });
        ended = true;
        wake?.();
      });
      while (!ended || events.length > 0) {
        const event = events.shift();
        if (event) yield event;
        else
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
      }
    } finally {
      if (timeout) clearTimeout(timeout);
      options?.signal?.removeEventListener("abort", onAbort);
    }
  }

  async openMcpRelay(
    handle: SandboxHandle,
    request: Parameters<NonNullable<SandboxProvider["openMcpRelay"]>>[1],
    options: Parameters<NonNullable<SandboxProvider["openMcpRelay"]>>[2],
  ): Promise<SandboxMcpRelay> {
    const containerId = this.#containerId(handle);
    const catalog = this.#mcpCatalogs.get(containerId);
    if (!catalog)
      throw new Error("This Docker sandbox has no MCP catalog mount.");
    return catalog.open(request, options);
  }

  async listFiles(
    handle: SandboxHandle,
    directory: string,
    options?: { signal?: AbortSignal },
  ): Promise<SandboxFileInfo[]> {
    const normalized = assertSandboxPath(directory);
    const result = await collect(
      this.#binary,
      [
        "exec",
        this.#containerId(handle),
        "find",
        normalized,
        "-type",
        "f",
        "-print",
      ],
      undefined,
      options?.signal,
    );
    if (result.exitCode !== 0) return [];
    return result.stdout
      .toString("utf8")
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((file) => ({ path: assertSandboxPath(file) }));
  }

  async readFile(
    handle: SandboxHandle,
    path: string,
    options?: { signal?: AbortSignal },
  ): Promise<Uint8Array> {
    const result = await collect(
      this.#binary,
      ["exec", this.#containerId(handle), "cat", assertSandboxPath(path)],
      undefined,
      options?.signal,
    );
    if (result.exitCode !== 0)
      throw new Error(
        `docker read failed: ${result.stderr.toString("utf8").trim()}`,
      );
    return result.stdout;
  }

  async terminate(handle: SandboxHandle): Promise<void> {
    const containerId = this.#containerId(handle);
    const catalog = this.#mcpCatalogs.get(containerId);
    try {
      await catalog?.close();
    } finally {
      try {
        const result = await collect(this.#binary, ["rm", "-f", containerId]);
        if (
          result.exitCode !== 0 &&
          !result.stderr.toString("utf8").includes("No such container")
        ) {
          throw new Error(
            `docker cleanup failed: ${result.stderr.toString("utf8").trim()}`,
          );
        }
      } finally {
        if (catalog) {
          await rm(catalog.directory, { recursive: true, force: true });
          this.#mcpCatalogs.delete(containerId);
        }
      }
    }
  }

  #containerId(handle: SandboxHandle): string {
    if (
      handle.provider !== this.name ||
      typeof handle.providerData?.containerId !== "string"
    ) {
      throw new Error(
        "Sandbox handle does not belong to DockerSandboxProvider.",
      );
    }
    return handle.providerData.containerId;
  }
}
