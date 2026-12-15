#!/usr/bin/env bun
/**
 * Local, zero-.env atomic R2 uploader using Wrangler's OAuth session
 * (`bunx wrangler r2 object put --remote`).
 *
 * Works for both NZ (`--prefix v1`) and AU (`--prefix au/v1`) indexes.
 * Uploads all immutable files listed in `manifest.json` under `<prefix>/<artifact_prefix>/`
 * first, then promotes `<prefix>/manifest.json` last for atomic cutover.
 *
 * Usage:
 *   bun run scripts/upload_r2_wrangler.ts ./search_index/au --prefix au/v1
 *   bun run scripts/upload_r2_wrangler.ts ./search_index/nz --prefix v1
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
let indexDirArg = "./search_index/nz";
let rootPrefix = "v1";
let bucket = "nz-address";
let dryRun = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--prefix" && args[i + 1]) {
    rootPrefix = args[++i].replace(/^\/|\/$/g, "");
  } else if (a === "--bucket" && args[i + 1]) {
    bucket = args[++i];
  } else if (a === "--dry-run") {
    dryRun = true;
  } else if (!a.startsWith("--")) {
    indexDirArg = a;
  }
}

const indexDir = path.resolve(indexDirArg);
const manifestPath = path.join(indexDir, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error(`❌ Missing manifest.json in ${indexDir}`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
  artifact_prefix?: string;
  data_version?: string;
  files?: Record<string, { bytes?: number; sha256?: string }>;
};

const artifactPrefix = manifest.artifact_prefix?.trim().replace(/^\/|\/$/g, "");
if (!artifactPrefix) {
  console.error(
    "❌ manifest.json must include artifact_prefix (pass --artifact-prefix to nz-address-pack).",
  );
  process.exit(1);
}

const fileNames = Object.keys(manifest.files ?? {});
if (fileNames.length === 0) {
  console.error("❌ manifest.json contains no files to upload.");
  process.exit(1);
}

function contentTypeFor(fileName: string): string {
  if (fileName.endsWith(".parquet")) return "application/vnd.apache.parquet";
  if (fileName.endsWith(".txt")) return "text/plain; charset=utf-8";
  if (fileName.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

function putObject(r2Key: string, localPath: string, contentType: string) {
  const objectSpec = `${bucket}/${r2Key}`;
  const size = fs.statSync(localPath).size;
  console.log(
    `📤 ${dryRun ? "[dry-run] " : ""}${objectSpec} (${(size / 1024 / 1024).toFixed(2)} MB, ${contentType})`,
  );
  if (dryRun) return;

  const res = spawnSync(
    "bunx",
    [
      "wrangler",
      "r2",
      "object",
      "put",
      objectSpec,
      "--file",
      localPath,
      "--content-type",
      contentType,
      "--remote",
    ],
    { stdio: "inherit", shell: process.platform === "win32" },
  );
  if (res.status !== 0) {
    console.error(`❌ Wrangler R2 upload failed for ${objectSpec}`);
    process.exit(res.status ?? 1);
  }
}

const keyFor = (sub: string) => (rootPrefix ? `${rootPrefix}/${sub}` : sub);

console.log(
  `🚀 Atomic Wrangler R2 upload: ${indexDir} -> r2://${bucket}/${rootPrefix}/${artifactPrefix}/`,
);

// 1. Upload all immutable snapshot artifacts first
for (const name of fileNames) {
  const localPath = path.join(indexDir, name);
  if (!fs.existsSync(localPath)) {
    console.error(`❌ Missing artifact listed in manifest.json: ${localPath}`);
    process.exit(1);
  }
  putObject(keyFor(`${artifactPrefix}/${name}`), localPath, contentTypeFor(name));
}

// 2. Promote manifest.json last for atomic cutover
putObject(
  keyFor("manifest.json"),
  manifestPath,
  "application/json; charset=utf-8",
);

console.log(
  `✅ Atomic cutover complete: r2://${bucket}/${keyFor("manifest.json")} -> ${artifactPrefix}`,
);
