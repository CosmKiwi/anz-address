import { describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DataFrame, LazyFrame } from "@cosmkiwi/bun-polars";
import {
  NZAddressSearch,
  matchLeaves,
  resolveAddress,
} from "../../core/src/index.js";
import { geoJsonToWkb, packAddresses, packWkbColumn } from "../src/pack.js";

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

describe("packer -> core round-trip", () => {
  test("packs synthetic LINZ CSV with macrons, units, SH, and verifies SHA-256 + forward/reverse geocode", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nz-addr-pack-test-"));
    const csvPath = path.join(tmpDir, "sample.csv");
    const outDir = path.join(tmpDir, "out");

    try {
      const csv = [
        "address_id,address_number,address_number_suffix,unit,road_name,road_name_type,road_name_suffix,suburb_locality,town_city,territorial_authority,address_lifecycle,postcode,geocode_type_code,geocode_reliability,shape",
        '1,55,,,Cable,Street,,Te Aro,Wellington,Wellington City,Current,6011,3,2,"POINT (174.78167 -41.290659)"',
        '2,60,,,Cable,Street,,Te Aro,Wellington,Wellington City,Current,6011,14,2,"POINT (174.78120 -41.291200)"',
        '3,12,A,2,Māngere,Road,,Ōtāhuhu,Auckland,Auckland,Current,,,,"POINT (174.84210 -36.947200)"',
        '4,100,,,10,State Highway,,Kerikeri,Kerikeri,Far North District,Current,,,,"POINT (173.95010 -35.226800)"',
        '5,99,,,Old,Road,,Te Aro,Wellington,Wellington City,Retired,,,,"POINT (174.78000 -41.290000)"',
        '6,72,,,Victoria,Street,West,Auckland Central,Auckland,Auckland,Current,1010,3,2,"POINT (174.76220 -36.848460)"',
        '7,75,,1401,Victoria,Street,West,Auckland Central,Auckland,Auckland,Current,1010,5,2,"POINT (174.76230 -36.848500)"',
        '8,10,,,Victoria,Street,East,Auckland Central,Auckland,Auckland,Current,1010,14,2,"POINT (174.76610 -36.849200)"',
      ].join("\n");

      fs.writeFileSync(csvPath, csv, "utf8");
      const parquetPath = path.join(outDir, "nz-addresses.parquet");

      await packAddresses(csvPath, outDir, {
        dataVersion: "2026-12-TEST",
        artifactPrefix: "2026-12-TEST-1",
        parquetOut: parquetPath,
      });

      const manifest = JSON.parse(
        fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"),
      );
      expect(manifest.version).toBe("4.0");
      expect(manifest.country).toBe("NZ");
      expect(manifest.source).toBe("LINZ");
      expect(manifest.license).toBe("CC-BY-4.0");
      expect(manifest.files["nz-addresses.parquet"].format).toBe("parquet");
      expect(manifest.files["nz-addresses.parquet"].compression).toBe("zstd");
      expect(manifest.road_name_entry_bytes).toBe(12);
      expect(manifest.number_entry_bytes).toBe(12);
      expect(manifest.data_version).toBe("2026-12-TEST");
      expect(manifest.artifact_prefix).toBe("2026-12-TEST-1");
      expect(manifest.addresses_count).toBe(7); // Retired row excluded
      expect(manifest.road_names_count).toBe(4);

      // Verify SHA-256 & byte lengths in manifest.files (including nz-addresses.parquet)
      for (const fileName of [
        "road_names.bin",
        "corridors.bin",
        "suburbs.bin",
        "strings.bin",
        "numbers.bin",
        "LINZ_ATTRIBUTION.txt",
        "nz-addresses.parquet",
      ]) {
        const raw = fs.readFileSync(path.join(outDir, fileName));
        const expected = manifest.files[fileName];
        expect(expected.bytes).toBe(raw.byteLength);
        expect(expected.sha256).toBe(
          crypto.createHash("sha256").update(raw).digest("hex"),
        );
      }

      const client = new NZAddressSearch({
        buffers: {
          roadNames: toArrayBuffer(fs.readFileSync(path.join(outDir, "road_names.bin"))),
          corridors: toArrayBuffer(fs.readFileSync(path.join(outDir, "corridors.bin"))),
          suburbs: toArrayBuffer(fs.readFileSync(path.join(outDir, "suburbs.bin"))),
          strings: toArrayBuffer(fs.readFileSync(path.join(outDir, "strings.bin"))),
          numbers: toArrayBuffer(fs.readFileSync(path.join(outDir, "numbers.bin"))),
          manifest,
        },
      });

      // Forward search + unit/macron check
      const mangere = await client.search("2/12A mangere rd auckland", 5);
      expect(client.metadata).toEqual({
        schemaVersion: "4.0",
        datasetVersion: manifest.data_version,
        artifactPrefix: manifest.artifact_prefix,
        country: "NZ",
        source: "LINZ",
        license: "CC-BY-4.0",
        createdAt: manifest.created_at,
        addressCount: 7,
      });
      expect(mangere.corridors.length).toBe(1);
      expect(mangere.corridors[0].roadName).toBe("Māngere");
      expect(mangere.corridors[0].maxNum).toBe(12);
      const mLeaves = await client.loadNumbers(mangere.corridors[0]);
      const mMatch = matchLeaves(mLeaves, mangere.parsed.numberPart!);
      expect(mMatch.exact?.label).toBe("2/12A");

      // State Highway check
      const sh = await client.search("100 SH10 Kerikeri", 5);
      expect(sh.corridors.length).toBe(1);
      const shLeaves = await client.loadNumbers(sh.corridors[0]);
      const shResolved = resolveAddress(sh.corridors[0], shLeaves[0]);
      expect(shResolved.streetAddress).toBe("100 State Highway 10");

      // Road name suffix + high-rise unit (>255) + postcode + geocodeType check
      const vicWest = await client.search("72 Victoria Street West", 5);
      expect(vicWest.corridors.length).toBe(1);
      expect(vicWest.corridors[0].roadType).toBe("Street West");
      const vicWestLeaves = await client.loadNumbers(vicWest.corridors[0]);
      const vicWestMatch = matchLeaves(vicWestLeaves, vicWest.parsed.numberPart!);
      expect(vicWestMatch.exact?.label).toBe("72");
      const vicWestResolved = resolveAddress(vicWest.corridors[0], vicWestMatch.exact!);
      expect(vicWestResolved.fullAddress).toBe(
        "72 Victoria Street West, Auckland Central, Auckland 1010",
      );
      expect(vicWestResolved.postcode).toBe("1010");
      expect(vicWestResolved.geocodeType).toBe("BC");
      expect(vicWestResolved.geocodeReliability).toBe(2);

      // High-rise unit 1401 (>255) preserved via v4.0 uint16 unit field
      const highRise = vicWestLeaves.find((l) => l.unit === 1401);
      expect(highRise?.label).toBe("1401/75");
      expect(highRise?.geocodeType).toBe("UC");

      const vicAll = await client.search("Victoria Street Auckland", 5);
      expect(vicAll.corridors.length).toBe(2);
      expect(vicAll.corridors.map((c) => c.roadType).sort()).toEqual([
        "Street East",
        "Street West",
      ]);

      // Reverse geocode check (~1m quantization accuracy + postcode + geocodeType)
      const rev = await client.reverseGeocode(-41.290659, 174.78167, {
        maxResults: 2,
      });
      expect(rev.matches[0]?.address.fullAddress).toBe(
        "55 Cable Street, Te Aro, Wellington 6011",
      );
      expect(rev.matches[0]?.address.postcode).toBe("6011");
      expect(rev.matches[0]?.address.geocodeType).toBe("BC");
      expect(rev.matches[0]?.distanceMeters).toBeLessThan(3);

      // Verify Zstd Parquet export is readable via @cosmkiwi/bun-polars
      {
        using pq = LazyFrame.scanParquet(parquetPath);
        using df = pq.collect();
        expect(df.height).toBe(7);
      }

      // Synthetic Stats NZ Meshblock 2026 WKB Parquet spatial join round-trip
      const mbPath = path.join(tmpDir, "meshblock-2026.parquet");
      const wellingtonPoly = geoJsonToWkb({
        type: "Polygon",
        coordinates: [
          [
            [174.7, -41.35],
            [174.85, -41.35],
            [174.85, -41.2],
            [174.7, -41.2],
            [174.7, -41.35],
          ],
        ],
      })!;
      const aucklandMultiPoly = geoJsonToWkb({
        type: "MultiPolygon",
        coordinates: [
          [
            [
              [174.7, -37.05],
              [174.9, -37.05],
              [174.9, -36.8],
              [174.7, -36.8],
              [174.7, -37.05],
            ],
          ],
        ],
      })!;
      {
        using mbDf = DataFrame.fromColumns({
          mb_2026_code: ["2140100", "0132400"],
          sa1_2026_code: ["7020101", "7001234"],
          sa2_2026_code: ["251400", "133200"],
          sa2_name: ["Te Aro", "Auckland Central West"],
          sa3_2026_code: ["50210", "50010"],
          ta_2026_code: ["047", "076"],
          ta_name: ["Wellington City", "Auckland"],
          regc_2025_code: ["09", "02"],
          regc_name: ["Wellington Region", "Auckland Region"],
          urban_rural: ["1201", "1101"],
          urban_rural_indicator: ["Major urban area", "Major urban area"],
          landwater: ["Mainland", "Mainland"],
          geom_wkb: packWkbColumn([wellingtonPoly, aucklandMultiPoly]),
        });
        mbDf.writeParquet(mbPath, { compression: "zstd" });
      }

      const enrichedDir = path.join(tmpDir, "out-enriched");
      const enrichedPqPath = path.join(enrichedDir, "nz-addresses.parquet");
      await packAddresses(csvPath, enrichedDir, {
        dataVersion: "2026-12-LINZ-MB-TEST",
        artifactPrefix: "2026-12-LINZ-MB-TEST-1",
        parquetOut: enrichedPqPath,
        meshblockParquet: mbPath,
      });

      {
        using df = DataFrame.readParquet(enrichedPqPath);
        expect(df.height).toBe(7);
        const rows = df.toRows();
        const cable = rows.find((r) => r.road_name === "Cable");
        expect(cable?.mb_2026_code).toBe("2140100");
        expect(cable?.sa2_name).toBe("Te Aro");
        expect(cable?.regc_name).toBe("Wellington Region");

        const akl = rows.find((r) => r.suburb_locality === "Auckland Central");
        expect(akl?.mb_2026_code).toBe("0132400");
        expect(akl?.sa2_name).toBe("Auckland Central West");

        // Kerikeri (outside both synthetic boxes) stays cleanly null via LEFT JOIN
        const kerikeri = rows.find((r) => r.suburb_locality === "Kerikeri");
        expect(kerikeri?.mb_2026_code).toBeNull();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
