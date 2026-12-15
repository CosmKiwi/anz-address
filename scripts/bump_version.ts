/**
 * Lockstep version bumper for all publishable @cosmkiwi/nz-address* packages.
 *
 * Usage:
 *   bun run bump 0.2.1
 *   bun run bump patch | minor | major
 */
import fs from "node:fs";
import path from "node:path";

const PUBLISHABLE_PACKAGES = [
  "packages/core/package.json",
  "packages/svelte/package.json",
  "packages/web-component/package.json",
  "packages/packer/package.json",
  "packages/wrappers/nz-address/package.json",
  "packages/wrappers/nz-address-svelte/package.json",
  "packages/wrappers/nz-address-elements/package.json",
  "packages/wrappers/nz-address-pack/package.json",
  "packages/wrappers/au-address/package.json",
  "packages/wrappers/au-address-svelte/package.json",
  "packages/wrappers/au-address-elements/package.json",
];

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function computeNextVersion(current: string, arg: string): string {
  const clean = arg.replace(/^v/, "").trim();
  if (clean === "patch" || clean === "minor" || clean === "major") {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(current);
    if (!match) {
      throw new Error(`Cannot increment non-semver current version: "${current}"`);
    }
    let [major, minor, patch] = [
      Number.parseInt(match[1], 10),
      Number.parseInt(match[2], 10),
      Number.parseInt(match[3], 10),
    ];
    if (clean === "major") {
      major++;
      minor = 0;
      patch = 0;
    } else if (clean === "minor") {
      minor++;
      patch = 0;
    } else {
      patch++;
    }
    return `${major}.${minor}.${patch}`;
  }
  if (!SEMVER_RE.test(clean)) {
    throw new Error(
      `Invalid version "${arg}". Use X.Y.Z (e.g. 0.2.1, 0.3.0-alpha.1) or patch | minor | major.`,
    );
  }
  return clean;
}

const arg = process.argv[2];
if (!arg) {
  console.error("Usage: bun run bump <X.Y.Z | patch | minor | major>");
  process.exit(1);
}

const rootDir = path.resolve(import.meta.dir, "..");
const corePkgPath = path.join(rootDir, PUBLISHABLE_PACKAGES[0]);
const currentVersion = (
  JSON.parse(fs.readFileSync(corePkgPath, "utf8")) as { version: string }
).version;

const nextVersion = computeNextVersion(currentVersion, arg);

for (const relPath of PUBLISHABLE_PACKAGES) {
  const fullPath = path.join(rootDir, relPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  const updated = raw.replace(
    /("version"\s*:\s*")[^"]+(")/,
    `$1${nextVersion}$2`,
  );
  if (updated === raw && currentVersion !== nextVersion) {
    throw new Error(`Failed to update version in ${relPath}`);
  }
  fs.writeFileSync(fullPath, updated, "utf8");
  console.log(`  ✓ ${relPath} -> ${nextVersion}`);
}

console.log("\nSyncing bun.lock via bun install...");
const install = Bun.spawnSync(["bun", "install"], {
  cwd: rootDir,
  stdout: "inherit",
  stderr: "inherit",
});
if (install.exitCode !== 0) {
  console.error("❌ bun install failed");
  process.exit(install.exitCode ?? 1);
}

console.log(`\n✅ Bumped all ${PUBLISHABLE_PACKAGES.length} packages from ${currentVersion} -> ${nextVersion}`);
console.log(
  `Next: commit to dev, merge dev -> main, and publish GitHub Release v${nextVersion}`,
);
