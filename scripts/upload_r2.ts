/**
 * Atomic uploader for NZ Address binary artifacts using a single-bucket
 * Cloudflare R2 S3-compatible API token (Bun's built-in S3Client, zero extra deps).
 *
 * Required env vars:
 *   R2_ENDPOINT          e.g. https://<account_id>.r2.cloudflarestorage.com
 *   R2_ACCESS_KEY_ID     R2 API Token Access Key ID (scoped to bucket "nz-address")
 *   R2_SECRET_ACCESS_KEY R2 API Token Secret Access Key
 * Optional env vars:
 *   R2_BUCKET            default "nz-address"
 *   R2_PREFIX            default "v1"
 */
import { S3Client } from "bun";
import fs from "node:fs";
import path from "node:path";

const endpoint = process.env.R2_ENDPOINT;
const accessKeyId = process.env.R2_ACCESS_KEY_ID;
const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
const bucket = process.env.R2_BUCKET || "nz-address";
const rootPrefix = (process.env.R2_PREFIX || "v1").replace(/^\/|\/$/g, "");

if (!endpoint || !accessKeyId || !secretAccessKey) {
  console.error(
    "❌ Missing required env vars: R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY",
  );
  process.exit(1);
}

const indexDir = path.resolve(process.argv[2] || "./search_index/nz");
const explicitBundlePath = process.argv[3] ? path.resolve(process.argv[3]) : null;

const manifestPath = path.join(indexDir, "manifest.json");
const manifestRaw = fs.readFileSync(manifestPath, "utf8");
const manifest = JSON.parse(manifestRaw) as {
  artifact_prefix?: string;
  created_at?: string;
  data_version?: string;
  files?: Record<string, { bytes?: number; sha256?: string }>;
};

const artifactPrefix = manifest.artifact_prefix?.trim().replace(/^\/|\/$/g, "");
if (!artifactPrefix) {
  console.error(
    "❌ manifest.json must include artifact_prefix for atomic immutable uploads (pass --artifact-prefix to nz-address-pack).",
  );
  process.exit(1);
}

const s3 = new S3Client({
  endpoint,
  accessKeyId,
  secretAccessKey,
  bucket,
  region: "auto",
});

const keyFor = (subPath: string) =>
  rootPrefix ? `${rootPrefix}/${subPath}` : subPath;

function contentTypeFor(fileName: string): string {
  if (fileName.endsWith(".parquet")) return "application/vnd.apache.parquet";
  if (fileName.endsWith(".txt")) return "text/plain; charset=utf-8";
  if (fileName.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

const manifestFileNames = Object.keys(manifest.files ?? {});
if (manifestFileNames.length === 0) {
  console.error("❌ manifest.json contains no files to upload.");
  process.exit(1);
}

const immutableFiles = manifestFileNames.map((name) => ({
  name,
  type: contentTypeFor(name),
}));

// 1. Upload immutable binary/Parquet/attribution artifacts under versioned prefix first
console.log(
  `📤 Uploading immutable snapshot "${artifactPrefix}" to r2://${bucket}/${rootPrefix}/...`,
);
for (const { name, type } of immutableFiles) {
  const localPath = path.join(indexDir, name);
  if (!fs.existsSync(localPath)) {
    console.error(`❌ Missing local artifact listed in manifest.json: ${localPath}`);
    process.exit(1);
  }
  const key = keyFor(`${artifactPrefix}/${name}`);
  const file = Bun.file(localPath);
  await s3.write(key, file, { type });
  console.log(`   ✓ ${key} (${file.size.toLocaleString()} B)`);
}

if (explicitBundlePath && fs.existsSync(explicitBundlePath)) {
  const bundleKey = keyFor("nz-address-search.bundle.js");
  const bundleData = fs.readFileSync(explicitBundlePath);
  await s3.write(bundleKey, bundleData, {
    type: "text/javascript; charset=utf-8",
  });
  console.log(`   ✓ ${bundleKey} (${bundleData.byteLength.toLocaleString()} B)`);
}

// 2. Pre-publication verification: confirm every immutable object exists in R2
console.log("🔍 Verifying uploaded immutable objects in R2...");
for (const { name } of immutableFiles) {
  const key = keyFor(`${artifactPrefix}/${name}`);
  const exists = await s3.exists(key);
  if (!exists) {
    console.error(`❌ Pre-publication check failed: missing ${key} in R2`);
    process.exit(1);
  }
}

// 3. Anti-rollback check: refuse to overwrite a newer live manifest from an older queued run
const manifestKey = keyFor("manifest.json");
if (await s3.exists(manifestKey)) {
  try {
    const liveRaw = await s3.file(manifestKey).text();
    const live = JSON.parse(liveRaw) as { created_at?: string };
    if (
      live.created_at &&
      manifest.created_at &&
      live.created_at > manifest.created_at
    ) {
      console.error(
        `❌ Refusing rollback: live manifest (${live.created_at}) is newer than candidate (${manifest.created_at}).`,
      );
      process.exit(1);
    }
  } catch {
    // Live manifest unreadable; allow cutover
  }
}

// 4. Publish manifest.json last for atomic cutover (all immutable files incl. Parquet are already verified)
await s3.write(manifestKey, manifestRaw, {
  type: "application/json; charset=utf-8",
});
console.log(
  `✅ Atomic cutover complete: ${manifestKey} -> ${artifactPrefix}`,
);
