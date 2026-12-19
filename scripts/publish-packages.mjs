import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.argv.length !== 2) {
  throw new Error("release:packages does not accept arguments");
}

const cli = fileURLToPath(import.meta.resolve("@changesets/cli/bin.js"));
const run = (...args) =>
  execFileSync(process.execPath, args, { stdio: "inherit" });
const dir = await mkdtemp(path.join(tmpdir(), "agent-runtime-release-"));
try {
  // Changesets decides which versions are missing and their dependency order.
  const planFile = path.join(dir, "publish-plan.json");
  run(cli, "publish-plan", "--output", planFile);
  const plan = JSON.parse(await readFile(planFile, "utf8"));
  if (plan.version !== 1 || !Array.isArray(plan.plan)) {
    throw new Error("Unsupported Changesets publish plan");
  }
  const releases = plan.plan.flat().filter((entry) => entry.kind === "publish");
  if (releases.length) {
    // Workspace prepack builds share TypeScript project outputs. Finish them
    // serially before Changesets can start any concurrent registry uploads.
    run("scripts/check-tarballs.mjs", "--pack-dir", dir);
    const reports = JSON.parse(
      await readFile(path.join(dir, "tarballs.json"), "utf8"),
    );
    for (const release of releases) {
      const id = `${release.name}@${release.version}`;
      const pack = reports.find(
        (item) =>
          item.name === release.name && item.version === release.version,
      );
      if (!pack) throw new Error(`Missing validated tarball for ${id}`);
      release.tarball = { path: pack.filename, integrity: pack.integrity };
    }
    await writeFile(planFile, JSON.stringify(plan));
  }
  run(cli, "publish", "--from-pack-dir", dir);
} finally {
  await rm(dir, { recursive: true, force: true });
}
