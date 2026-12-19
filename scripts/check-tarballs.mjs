#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const packagesDirectory = path.join(root, "packages");
const npmCommand = process.env.npm_execpath
  ? process.execPath
  : process.platform === "win32"
    ? "npm.cmd"
    : "npm";
const npmArguments = process.env.npm_execpath ? [process.env.npm_execpath] : [];
const packageLicenseCleanup = path.join(
  root,
  "scripts",
  "cleanup-package-license.mjs",
);
const npmCache = await mkdtemp(path.join(tmpdir(), "agent-runtime-pack-"));
// The release wrapper supplies a fresh directory. Local checks discard the archives.
const destination =
  process.argv[2] === "--pack-dir" ? process.argv[3] : undefined;
const entries = (
  await readdir(packagesDirectory, { withFileTypes: true })
).filter((entry) => entry.isDirectory());
const failures = [];
const reports = [];
const forbiddenPath =
  /(^|\/)(?:src|test|tests|coverage|node_modules)(?:\/|$)|(?:^|\/)\.env(?:\.|$)|\.test\.[cm]?[jt]sx?$|\.tsbuildinfo$|(?:^|\/)(?:id_rsa|id_ed25519)$|\.(?:pem|key)$/u;

for (const entry of entries) {
  const packageRoot = path.join(packagesDirectory, entry.name);
  const manifest = JSON.parse(
    await readFile(path.join(packageRoot, "package.json"), "utf8"),
  );
  const prepack = spawnSync(npmCommand, [...npmArguments, "run", "prepack"], {
    cwd: packageRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      npm_config_audit: "false",
      npm_config_cache: npmCache,
      npm_config_fund: "false",
      npm_config_loglevel: "error",
    },
  });
  if (prepack.status !== 0) {
    failures.push(
      `${manifest.name}: prepack failed: ${[prepack.stdout, prepack.stderr]
        .filter(Boolean)
        .join("\n")
        .trim()}`,
    );
  }
  const result = spawnSync(
    npmCommand,
    [
      ...npmArguments,
      "pack",
      "--pack-destination",
      destination ?? npmCache,
      "--json",
      "--ignore-scripts",
    ],
    {
      cwd: packageRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        npm_config_audit: "false",
        npm_config_cache: npmCache,
        npm_config_fund: "false",
        npm_config_loglevel: "error",
      },
    },
  );
  const cleanup = spawnSync(process.execPath, [packageLicenseCleanup], {
    cwd: packageRoot,
    encoding: "utf8",
  });
  if (cleanup.status !== 0) {
    failures.push(
      `${manifest.name}: package license cleanup failed: ${(
        cleanup.stderr || cleanup.stdout
      ).trim()}`,
    );
  }

  if (prepack.status !== 0) continue;
  if (result.status !== 0) {
    failures.push(
      `${manifest.name}: npm pack failed: ${(
        result.stderr || result.stdout
      ).trim()}`,
    );
    continue;
  }

  let pack;
  try {
    const parsed = JSON.parse(result.stdout);
    pack = Array.isArray(parsed)
      ? parsed[0]
      : (parsed[manifest.name] ?? Object.values(parsed)[0]);
    if (!pack || typeof pack !== "object") throw new Error("missing package");
  } catch {
    failures.push(`${manifest.name}: npm pack returned invalid JSON`);
    continue;
  }
  if (
    pack.name !== manifest.name ||
    pack.version !== manifest.version ||
    typeof pack.filename !== "string" ||
    path.basename(pack.filename) !== pack.filename ||
    !pack.filename.endsWith(".tgz") ||
    !pack.integrity
  ) {
    failures.push(`${manifest.name}: unexpected npm archive metadata`);
    continue;
  }
  const bytes = await readFile(
    path.join(destination ?? npmCache, pack.filename),
  );
  const integrity =
    "sha512-" + createHash("sha512").update(bytes).digest("base64");
  if (integrity !== pack.integrity) {
    failures.push(`${manifest.name}: tarball integrity mismatch`);
    continue;
  }
  const files = new Map(pack.files.map((file) => [file.path, file]));
  for (const required of [
    "package.json",
    "README.md",
    "LICENSE",
    "NOTICE",
    "dist/index.js",
    "dist/index.d.ts",
  ]) {
    if (!files.has(required))
      failures.push(`${manifest.name}: tarball is missing ${required}`);
  }
  if (manifest.bin) {
    for (const target of Object.values(manifest.bin)) {
      if (!files.has(target.replace(/^\.\//u, ""))) {
        failures.push(
          `${manifest.name}: tarball is missing executable ${target}`,
        );
      }
    }
  }
  for (const file of files.values()) {
    if (forbiddenPath.test(file.path)) {
      failures.push(
        `${manifest.name}: tarball contains forbidden path ${file.path}`,
      );
    }
    if (file.size > 2 * 1024 * 1024) {
      failures.push(
        `${manifest.name}: ${file.path} exceeds the 2 MiB per-file limit`,
      );
    }
  }
  if (pack.unpackedSize > 5 * 1024 * 1024) {
    failures.push(`${manifest.name}: unpacked tarball exceeds 5 MiB`);
  }
  reports.push({
    name: manifest.name,
    version: pack.version,
    filename: pack.filename,
    integrity: pack.integrity,
    files: files.size,
    bytes: pack.size,
    unpackedBytes: pack.unpackedSize,
  });
}

await rm(npmCache, { recursive: true, force: true });

if (failures.length > 0) {
  process.stderr.write(
    `Tarball validation failed:\n${failures
      .map((value) => `- ${value}`)
      .join("\n")}\n`,
  );
  process.exitCode = 1;
} else {
  if (destination) {
    await writeFile(
      path.join(destination, "tarballs.json"),
      JSON.stringify(reports),
      { flag: "wx" },
    );
  }
  process.stdout.write(`${JSON.stringify(reports, null, 2)}\n`);
  process.stdout.write(
    `Tarball contents are clean (${reports.length} packages).\n`,
  );
}
