#!/usr/bin/env bun
/**
 * Automated quarterly fetcher for Australian Geoscape G-NAF (GDA2020 PSV)
 * from data.gov.au's public CKAN API (no API key required).
 *
 * Usage:
 *   bun run packages/packer/src/fetch-gnaf.ts [targetDir=./data/gnaf] [--clean-zip]
 *
 * Extracts only the 8 required PSV table patterns (~4 GB instead of ~14 GB)
 * so it fits comfortably on standard CI runners.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const GNAF_CKAN_DATASET_ID = "19432f89-dc3a-4ef3-b943-5326ef1dbecc";
const CKAN_URL = `https://data.gov.au/data/api/3/action/package_show?id=${GNAF_CKAN_DATASET_ID}`;

const MONTH_MAP: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

interface CkanResource {
  name?: string;
  url?: string;
  format?: string;
  last_modified?: string;
}

function parseDataVersion(resourceName: string, url: string): string {
  const combined = `${resourceName} ${path.basename(url)}`.toLowerCase();
  const m =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s_-]*(20\d{2}|\d{2})\b/.exec(
      combined,
    );
  if (m) {
    const mm = MONTH_MAP[m[1]];
    const yyyy = m[2].length === 2 ? `20${m[2]}` : m[2];
    return `${yyyy}-${mm}-GNAF`;
  }
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}-GNAF`;
}

async function fetchJsonWithRetry<T>(url: string, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "cosmkiwi-nz-address-packer/1.0" },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      console.warn(
        `⚠️  Attempt ${i}/${attempts} failed for ${url}: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (i < attempts) {
        await Bun.sleep(i * 3000);
      }
    }
  }
  throw lastErr;
}

async function downloadFileWithRetry(
  url: string,
  destPath: string,
  attempts = 3,
): Promise<void> {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      console.log(`📥 Downloading G-NAF archive (attempt ${i}/${attempts})...`);
      const res = await fetch(url, {
        redirect: "follow",
        headers: { "User-Agent": "cosmkiwi-nz-address-packer/1.0" },
      });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const totalBytes = Number(res.headers.get("content-length") || 0);
      const writer = Bun.file(destPath).writer();
      let downloaded = 0;
      let nextLog = 100 * 1024 * 1024;

      for await (const chunk of res.body) {
        writer.write(chunk);
        downloaded += chunk.byteLength;
        if (downloaded >= nextLog) {
          const mb = (downloaded / 1024 / 1024).toFixed(0);
          const pct =
            totalBytes > 0
              ? ` (${((downloaded / totalBytes) * 100).toFixed(1)}%)`
              : "";
          console.log(`   ... ${mb} MB${pct}`);
          nextLog += 100 * 1024 * 1024;
        }
      }
      await writer.end();
      console.log(
        `✅ Downloaded ${(downloaded / 1024 / 1024).toFixed(1)} MB -> ${destPath}`,
      );
      return;
    } catch (err) {
      lastErr = err;
      console.warn(
        `⚠️  Download attempt ${i}/${attempts} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      if (i < attempts) {
        await Bun.sleep(i * 5000);
      }
    }
  }
  throw lastErr;
}

function extractRequiredPsvs(zipPath: string, outDir: string): void {
  const patterns = [
    "*/*_ADDRESS_DETAIL_psv.psv",
    "*/*_ADDRESS_DEFAULT_GEOCODE_psv.psv",
    "*/*_STREET_LOCALITY_psv.psv",
    "*/*_LOCALITY_psv.psv",
    "*/*_STATE_psv.psv",
    "*/*_ADDRESS_MESH_BLOCK_2026_psv.psv",
    "*/*_MB_2026_psv.psv",
    "*/*Authority_Code_STREET_SUFFIX_AUT_psv.psv",
  ];

  console.log(`📦 Extracting only required G-NAF PSV tables into ${outDir}...`);
  if (process.platform === "win32") {
    const res = spawnSync("tar", ["-xf", zipPath, "-C", outDir], {
      stdio: "inherit",
    });
    if (res.status !== 0) {
      throw new Error(`tar extraction failed with exit code ${res.status}`);
    }
    return;
  }

  // On Linux/macOS (including GitHub Actions), unzip with glob filters extracts
  // only the ~4 GB of needed PSVs instead of the full ~14 GB archive.
  const res = spawnSync("unzip", ["-o", "-q", zipPath, ...patterns, "-d", outDir], {
    stdio: "inherit",
  });
  if (res.status !== 0) {
    throw new Error(`unzip extraction failed with exit code ${res.status}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cleanZip = args.includes("--clean-zip");
  const posArgs = args.filter((a) => !a.startsWith("--"));
  const targetDir = path.resolve(posArgs[0] || "./data/gnaf");

  fs.mkdirSync(targetDir, { recursive: true });

  console.log(`🔍 Querying data.gov.au CKAN metadata (${GNAF_CKAN_DATASET_ID})...`);
  const payload = await fetchJsonWithRetry<{
    success: boolean;
    result?: { resources?: CkanResource[] };
  }>(CKAN_URL);

  const resources = payload.result?.resources ?? [];
  const gda2020 = resources.find(
    (r) =>
      r.url &&
      /gda2020/i.test(`${r.name ?? ""} ${r.url}`) &&
      /\.zip(\?|$)/i.test(r.url),
  );

  if (!gda2020?.url) {
    throw new Error(
      `Could not find GDA2020 ZIP resource in data.gov.au dataset ${GNAF_CKAN_DATASET_ID}`,
    );
  }

  const dataVersion = parseDataVersion(gda2020.name ?? "", gda2020.url);
  console.log(`✅ Found latest G-NAF GDA2020 resource: ${gda2020.name}`);
  console.log(`   URL: ${gda2020.url}`);
  console.log(`   Derived data_version: ${dataVersion}`);

  const zipPath = path.join(targetDir, path.basename(new URL(gda2020.url).pathname));
  await downloadFileWithRetry(gda2020.url, zipPath);
  extractRequiredPsvs(zipPath, targetDir);

  if (cleanZip && fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
    console.log(`🧹 Removed temporary archive ${zipPath}`);
  }

  // Export derived version to GitHub Actions if running in CI
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `gnaf_data_version=${dataVersion}\n`,
      "utf8",
    );
  }
}

main().catch((err) => {
  console.error("❌ G-NAF fetch failed:", err);
  process.exit(1);
});
