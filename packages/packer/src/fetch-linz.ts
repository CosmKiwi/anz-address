import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";

const MAX_ATTEMPTS = 4;
const MIN_EXPECTED_BYTES = 400 * 1024 * 1024; // ~711 MB expected; guard against truncated streams
const ATTEMPT_TIMEOUT_MS = 10 * 60 * 1000;

async function fetchLatestLinzAddresses(outputCsvPath: string) {
  const apiKey = process.env.LINZ_API_KEY?.trim();
  if (!apiKey) {
    console.error("❌ Error: LINZ_API_KEY environment variable is missing.");
    process.exit(1);
  }

  const LAYER_ID = "layer-123113";
  const url = `https://data.linz.govt.nz/services;key=${apiKey}/wfs/${LAYER_ID}?service=WFS&version=2.0.0&request=GetFeature&typeNames=${LAYER_ID}&outputFormat=csv&srsName=EPSG:4326`;

  fs.mkdirSync(path.dirname(path.resolve(outputCsvPath)), { recursive: true });
  const tmpPath = `${outputCsvPath}.part`;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    console.log(
      `📥 Initiating streaming download for ${LAYER_ID} NZ Addresses (attempt ${attempt}/${MAX_ATTEMPTS})...`,
    );
    const t0 = performance.now();
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });

      const res = await fetch(url, {
        headers: { "User-Agent": "cosmkiwi-anz-address-packer/0.4" },
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
      if (!res.ok) {
        const errorText = (await res.text()).slice(0, 300);
        throw new Error(`HTTP ${res.status} ${res.statusText}: ${errorText}`);
      }
      if (!res.body) {
        throw new Error("Empty response body from LINZ WFS");
      }

      const dest = fs.createWriteStream(tmpPath);
      // @ts-ignore Readable.fromWeb accepts Fetch ReadableStream
      await finished(Readable.fromWeb(res.body).pipe(dest));

      const stats = fs.statSync(tmpPath);
      if (stats.size < MIN_EXPECTED_BYTES) {
        throw new Error(
          `Downloaded file looks truncated (${(stats.size / 1024 / 1024).toFixed(2)} MB < ${(MIN_EXPECTED_BYTES / 1024 / 1024).toFixed(0)} MB)`,
        );
      }

      fs.renameSync(tmpPath, outputCsvPath);
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      console.log(
        `✅ Successfully saved ${(stats.size / 1024 / 1024).toFixed(2)} MB to ${outputCsvPath} in ${secs}s`,
      );
      return;
    } catch (err) {
      lastErr = err;
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`⚠️  Attempt ${attempt}/${MAX_ATTEMPTS} failed: ${msg}`);
      if (attempt < MAX_ATTEMPTS) {
        const delayMs = 15_000 * attempt;
        console.log(`   Retrying in ${delayMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  throw lastErr;
}

const targetPath = process.argv[2] || "./data/linz/nz-addresses.csv";
fetchLatestLinzAddresses(targetPath).catch((err) => {
  console.error("❌ LINZ download failed after all retries:", err);
  process.exit(1);
});
