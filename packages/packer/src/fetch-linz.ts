import fs from "node:fs";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";

async function fetchLatestLinzAddresses(outputCsvPath: string) {
  const apiKey = process.env.LINZ_API_KEY;
  if (!apiKey) {
    console.error("❌ Error: LINZ_API_KEY environment variable is missing.");
    process.exit(1);
  }

  const LAYER_ID = "layer-123113";
  const url = `https://data.linz.govt.nz/services;key=${apiKey}/wfs/${LAYER_ID}?service=WFS&version=2.0.0&request=GetFeature&typeNames=${LAYER_ID}&outputFormat=csv&srsName=EPSG:4326`;

  console.log(
    `📥 Initiating streaming download for ${LAYER_ID} NZ Addresses...`,
  );
  console.time("⏱️  Download time");

  const res = await fetch(url);
  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(
      `Failed to download: HTTP ${res.status} ${res.statusText}\n${errorText}`,
    );
  }

  const dest = fs.createWriteStream(outputCsvPath);
  // @ts-ignore
  await finished(Readable.fromWeb(res.body!).pipe(dest));

  console.timeEnd("⏱️  Download time");
  const stats = fs.statSync(outputCsvPath);
  console.log(
    `✅ Successfully saved ${(stats.size / 1024 / 1024).toFixed(2)} MB to ${outputCsvPath}`,
  );
}

const targetPath = process.argv[2] || "./data/linz/nz-addresses.csv";
fetchLatestLinzAddresses(targetPath).catch(console.error);
