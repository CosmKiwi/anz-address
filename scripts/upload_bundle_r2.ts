/**
 * Uploads the standalone Web Component browser bundle (`nz-address-search.bundle.js`)
 * to Cloudflare R2 during software releases (decoupled from the weekly LINZ data sync).
 *
 * Required env vars: R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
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

const bundlePath = path.resolve(
  process.argv[2] ||
    "./packages/web-component/dist/nz-address-search.bundle.js",
);

if (!fs.existsSync(bundlePath)) {
  console.error(`❌ Bundle not found: ${bundlePath}`);
  process.exit(1);
}

const s3 = new S3Client({
  endpoint,
  accessKeyId,
  secretAccessKey,
  bucket,
  region: "auto",
});

const key = rootPrefix
  ? `${rootPrefix}/nz-address-search.bundle.js`
  : "nz-address-search.bundle.js";
const data = fs.readFileSync(bundlePath);

await s3.write(key, data, { type: "text/javascript; charset=utf-8" });
console.log(`✅ Uploaded ${key} (${data.byteLength.toLocaleString()} B) to r2://${bucket}/`);
