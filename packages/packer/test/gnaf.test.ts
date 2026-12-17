import { describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LazyFrame } from "@cosmkiwi/bun-polars";
import {
  NZAddressSearch,
  matchLeaves,
  resolveAddress,
} from "../../core/src/index.js";
import { packAddresses } from "../src/pack.js";

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(
    buf.byteOffset,
    buf.byteOffset + buf.byteLength,
  ) as ArrayBuffer;
}

function writePsv(filePath: string, rows: string[]) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, rows.join("\n") + "\n", "utf8");
}

describe("AU G-NAF packer -> core round-trip", () => {
  test("packs synthetic G-NAF PSVs across states with postcodes, geocode types, suffixes, high-rise units, and MB2026 Parquet", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "au-gnaf-pack-test-"));
    const gnafRoot = path.join(tmpDir, "G-NAF", "G-NAF NOVEMBER 2026");
    const stdDir = path.join(gnafRoot, "Standard");
    const autDir = path.join(gnafRoot, "Authority Code");
    const outDir = path.join(tmpDir, "out");
    const parquetPath = path.join(outDir, "au-addresses.parquet");

    try {
      // Authority Code: Street Suffix
      writePsv(path.join(autDir, "Authority_Code_STREET_SUFFIX_AUT_psv.psv"), [
        "CODE|NAME|DESCRIPTION",
        "W|WEST|WEST",
        "E|EAST|EAST",
        "N|NORTH|NORTH",
      ]);

      // NSW + WA States
      writePsv(path.join(stdDir, "NSW_STATE_psv.psv"), [
        "STATE_PID|DATE_CREATED|DATE_RETIRED|STATE_NAME|STATE_ABBREVIATION",
        "1|2021-01-01||NEW SOUTH WALES|NSW",
      ]);
      writePsv(path.join(stdDir, "WA_STATE_psv.psv"), [
        "STATE_PID|DATE_CREATED|DATE_RETIRED|STATE_NAME|STATE_ABBREVIATION",
        "5|2021-01-01||WESTERN AUSTRALIA|WA",
      ]);

      // Localities
      writePsv(path.join(stdDir, "NSW_LOCALITY_psv.psv"), [
        "LOCALITY_PID|DATE_CREATED|DATE_RETIRED|LOCALITY_NAME|PRIMARY_POSTCODE|LOCALITY_CLASS_CODE|STATE_PID|GNAF_LOCALITY_PID|GNAF_RELIABILITY_CODE",
        "loc_rocks|2021-01-01||THE ROCKS|2000|G|1|loc_rocks|5",
        "loc_syd|2021-01-01||SYDNEY|2000|G|1|loc_syd|5",
      ]);
      writePsv(path.join(stdDir, "WA_LOCALITY_psv.psv"), [
        "LOCALITY_PID|DATE_CREATED|DATE_RETIRED|LOCALITY_NAME|PRIMARY_POSTCODE|LOCALITY_CLASS_CODE|STATE_PID|GNAF_LOCALITY_PID|GNAF_RELIABILITY_CODE",
        "loc_perth|2021-01-01||PERTH|6000|G|5|loc_perth|5",
      ]);

      // Street Localities (includes street suffix W -> WEST)
      writePsv(path.join(stdDir, "NSW_STREET_LOCALITY_psv.psv"), [
        "STREET_LOCALITY_PID|DATE_CREATED|DATE_RETIRED|STREET_CLASS_CODE|STREET_NAME|STREET_TYPE_CODE|STREET_SUFFIX_CODE|LOCALITY_PID|GNAF_STREET_PID|GNAF_STREET_CONFIDENCE|GNAF_RELIABILITY_CODE",
        "NSW_ST1|2021-01-01||C|GEORGE|STREET||loc_rocks|1|2|4",
        "NSW_ST2|2021-01-01||C|GEORGE|STREET|W|loc_syd|2|2|4",
      ]);
      writePsv(path.join(stdDir, "WA_STREET_LOCALITY_psv.psv"), [
        "STREET_LOCALITY_PID|DATE_CREATED|DATE_RETIRED|STREET_CLASS_CODE|STREET_NAME|STREET_TYPE_CODE|STREET_SUFFIX_CODE|LOCALITY_PID|GNAF_STREET_PID|GNAF_STREET_CONFIDENCE|GNAF_RELIABILITY_CODE",
        "WA_ST1|2021-01-01||C|ST GEORGES|TERRACE||loc_perth|3|2|4",
      ]);

      // Address Detail (includes principal, alias [filtered], retired [filtered], high-rise unit > 255, ranged)
      const detailCols = [
        "ADDRESS_DETAIL_PID","DATE_CREATED","DATE_LAST_MODIFIED","DATE_RETIRED",
        "BUILDING_NAME","LOT_NUMBER_PREFIX","LOT_NUMBER","LOT_NUMBER_SUFFIX",
        "FLAT_TYPE_CODE","FLAT_NUMBER_PREFIX","FLAT_NUMBER","FLAT_NUMBER_SUFFIX",
        "LEVEL_TYPE_CODE","LEVEL_NUMBER_PREFIX","LEVEL_NUMBER","LEVEL_NUMBER_SUFFIX",
        "NUMBER_FIRST_PREFIX","NUMBER_FIRST","NUMBER_FIRST_SUFFIX",
        "NUMBER_LAST_PREFIX","NUMBER_LAST","NUMBER_LAST_SUFFIX",
        "STREET_LOCALITY_PID","LOCATION_DESCRIPTION","LOCALITY_PID",
        "ALIAS_PRINCIPAL","POSTCODE","PRIVATE_STREET","LEGAL_PARCEL_ID",
        "CONFIDENCE","ADDRESS_SITE_PID","LEVEL_GEOCODED_CODE",
        "PROPERTY_PID","GNAF_PROPERTY_PID","PRIMARY_SECONDARY",
      ];
      const makeDetail = (fields: Record<string, string>) =>
        detailCols.map((c) => fields[c] ?? "").join("|");
      writePsv(path.join(stdDir, "NSW_ADDRESS_DETAIL_psv.psv"), [
        detailCols.join("|"),
        makeDetail({
          ADDRESS_DETAIL_PID: "GANSW1",
          DATE_CREATED: "2021-01-01",
          NUMBER_FIRST: "100",
          STREET_LOCALITY_PID: "NSW_ST1",
          LOCALITY_PID: "loc_rocks",
          ALIAS_PRINCIPAL: "P",
          POSTCODE: "2000",
          CONFIDENCE: "2",
        }),
        makeDetail({
          ADDRESS_DETAIL_PID: "GANSW2",
          DATE_CREATED: "2021-01-01",
          FLAT_TYPE_CODE: "U",
          FLAT_NUMBER: "1205",
          NUMBER_FIRST: "180",
          NUMBER_LAST: "200",
          STREET_LOCALITY_PID: "NSW_ST2",
          LOCALITY_PID: "loc_syd",
          ALIAS_PRINCIPAL: "P",
          POSTCODE: "2000",
          CONFIDENCE: "2",
        }),
        // Alias row -> must be excluded from active principal index
        makeDetail({
          ADDRESS_DETAIL_PID: "GANSW_ALIAS",
          DATE_CREATED: "2021-01-01",
          NUMBER_FIRST: "102",
          STREET_LOCALITY_PID: "NSW_ST1",
          LOCALITY_PID: "loc_rocks",
          ALIAS_PRINCIPAL: "A",
          POSTCODE: "2000",
        }),
        // Retired row -> must be excluded
        makeDetail({
          ADDRESS_DETAIL_PID: "GANSW_RET",
          DATE_CREATED: "2021-01-01",
          DATE_RETIRED: "2025-01-01",
          NUMBER_FIRST: "104",
          STREET_LOCALITY_PID: "NSW_ST1",
          LOCALITY_PID: "loc_rocks",
          ALIAS_PRINCIPAL: "P",
          POSTCODE: "2000",
        }),
      ]);
      writePsv(path.join(stdDir, "WA_ADDRESS_DETAIL_psv.psv"), [
        detailCols.join("|"),
        makeDetail({
          ADDRESS_DETAIL_PID: "GAWA1",
          DATE_CREATED: "2021-01-01",
          NUMBER_FIRST: "100",
          STREET_LOCALITY_PID: "WA_ST1",
          LOCALITY_PID: "loc_perth",
          ALIAS_PRINCIPAL: "P",
          POSTCODE: "6000",
          CONFIDENCE: "2",
        }),
      ]);

      // Default Geocodes (PC, BCM, FCS)
      writePsv(path.join(stdDir, "NSW_ADDRESS_DEFAULT_GEOCODE_psv.psv"), [
        "ADDRESS_DEFAULT_GEOCODE_PID|DATE_CREATED|DATE_RETIRED|ADDRESS_DETAIL_PID|GEOCODE_TYPE_CODE|LONGITUDE|LATITUDE",
        "1|2021-01-01||GANSW1|PC|151.209123|-33.859456",
        "2|2021-01-01||GANSW2|BCM|151.207500|-33.864200",
        "3|2021-01-01||GANSW_ALIAS|PC|151.209123|-33.859456",
        "4|2021-01-01||GANSW_RET|PC|151.209123|-33.859456",
      ]);
      writePsv(path.join(stdDir, "WA_ADDRESS_DEFAULT_GEOCODE_psv.psv"), [
        "ADDRESS_DEFAULT_GEOCODE_PID|DATE_CREATED|DATE_RETIRED|ADDRESS_DETAIL_PID|GEOCODE_TYPE_CODE|LONGITUDE|LATITUDE",
        "5|2021-01-01||GAWA1|FCS|115.857812|-31.954476",
      ]);

      // ABS Mesh Block 2026
      writePsv(path.join(stdDir, "NSW_MB_2026_psv.psv"), [
        "MB_PID_2026|DATE_CREATED|DATE_RETIRED|MB_CODE_2026",
        "MB261001|2026-08-01||10000001000",
      ]);
      writePsv(path.join(stdDir, "NSW_ADDRESS_MESH_BLOCK_2026_psv.psv"), [
        "ADDRESS_MESH_BLOCK_PID_2026|DATE_CREATED|DATE_RETIRED|ADDRESS_DETAIL_PID|MB_MATCH_CODE|MB_PID_2026",
        "AMB1|2026-08-01||GANSW1|1|MB261001",
        "AMB2|2026-08-01||GANSW2|1|MB261001",
      ]);
      writePsv(path.join(stdDir, "WA_MB_2026_psv.psv"), [
        "MB_PID_2026|DATE_CREATED|DATE_RETIRED|MB_CODE_2026",
        "MB265001|2026-08-01||50000001000",
      ]);
      writePsv(path.join(stdDir, "WA_ADDRESS_MESH_BLOCK_2026_psv.psv"), [
        "ADDRESS_MESH_BLOCK_PID_2026|DATE_CREATED|DATE_RETIRED|ADDRESS_DETAIL_PID|MB_MATCH_CODE|MB_PID_2026",
        "AMB3|2026-08-01||GAWA1|1|MB265001",
      ]);

      await packAddresses(tmpDir, outDir, {
        country: "AU",
        dataVersion: "2026-11-GNAF-TEST",
        artifactPrefix: "2026-11-GNAF-TEST-1",
        parquetOut: parquetPath,
      });

      const manifest = JSON.parse(
        fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"),
      );
      expect(manifest.version).toBe("4.0");
      expect(manifest.country).toBe("AU");
      expect(manifest.source).toBe("G-NAF");
      expect(manifest.license).toBe("CC-BY-4.0-GNAF-EULA");
      expect(manifest.locality_format).toBe("suburb_state_postcode");
      expect(manifest.addresses_count).toBe(3);
      expect(manifest.files["GNAF_ATTRIBUTION.txt"]).toBeDefined();
      expect(manifest.files["au-addresses.parquet"].format).toBe("parquet");
      expect(manifest.files["au-addresses.parquet"].compression).toBe("zstd");

      // Verify SHA-256 integrity
      for (const fileName of [
        "road_names.bin",
        "corridors.bin",
        "suburbs.bin",
        "strings.bin",
        "numbers.bin",
        "GNAF_ATTRIBUTION.txt",
        "au-addresses.parquet",
      ]) {
        const raw = fs.readFileSync(path.join(outDir, fileName));
        expect(manifest.files[fileName].bytes).toBe(raw.byteLength);
        expect(manifest.files[fileName].sha256).toBe(
          crypto.createHash("sha256").update(raw).digest("hex"),
        );
      }

      const client = new NZAddressSearch({
        buffers: {
          roadNames: toArrayBuffer(
            fs.readFileSync(path.join(outDir, "road_names.bin")),
          ),
          corridors: toArrayBuffer(
            fs.readFileSync(path.join(outDir, "corridors.bin")),
          ),
          suburbs: toArrayBuffer(
            fs.readFileSync(path.join(outDir, "suburbs.bin")),
          ),
          strings: toArrayBuffer(
            fs.readFileSync(path.join(outDir, "strings.bin")),
          ),
          numbers: toArrayBuffer(
            fs.readFileSync(path.join(outDir, "numbers.bin")),
          ),
          manifest,
        },
      });

      // Forward search: Title-cased AU street + suburb + uppercase state + postcode + geocodeType
      const rocks = await client.search("100 George Street The Rocks", 5);
      expect(client.metadata?.country).toBe("AU");
      expect(client.metadata?.source).toBe("G-NAF");
      expect(rocks.corridors.length).toBe(1);
      const rocksLeaves = await client.loadNumbers(rocks.corridors[0]);
      const rocksMatch = matchLeaves(rocksLeaves, rocks.parsed.numberPart!);
      const rocksResolved = resolveAddress(rocks.corridors[0], rocksMatch.exact!);
      expect(rocksResolved.fullAddress).toBe(
        "100 George Street, The Rocks NSW 2000",
      );
      expect(rocksResolved.postcode).toBe("2000");
      expect(rocksResolved.geocodeType).toBe("PC");

      // High-rise unit (>255) + Street Suffix W -> West + BCM geocodeType
      const syd = await client.search("1205/180 George Street West Sydney", 5);
      expect(syd.corridors.length).toBe(1);
      expect(syd.corridors[0].roadType).toBe("Street West");
      const sydLeaves = await client.loadNumbers(syd.corridors[0]);
      const sydMatch = matchLeaves(sydLeaves, syd.parsed.numberPart!);
      const sydResolved = resolveAddress(syd.corridors[0], sydMatch.exact!);
      expect(sydResolved.fullAddress).toBe(
        "1205/180 George Street West, Sydney NSW 2000",
      );
      expect(sydResolved.geocodeType).toBe("BCM");

      // Reverse geocode in Perth WA + offshore NZ check (0 reads)
      const perthRev = await client.reverseGeocode(-31.954476, 115.857812, {
        maxResults: 1,
      });
      expect(perthRev.outOfCoverage).toBeFalsy();
      expect(perthRev.matches[0]?.address.fullAddress).toBe(
        "100 St Georges Terrace, Perth WA 6000",
      );
      expect(perthRev.matches[0]?.address.geocodeType).toBe("FCS");
      expect(perthRev.matches[0]?.distanceMeters).toBeLessThan(2);

      // Auckland is outside AU bounds -> 0-read outOfCoverage
      const nzOut = await client.reverseGeocode(-36.8485, 174.7633);
      expect(nzOut.outOfCoverage).toBe(true);
      expect(nzOut.telemetry.corridorsProbed).toBe(0);

      // Parquet check: 3 principal rows + mb_2026_code + number_last preserved
      {
        using pq = LazyFrame.scanParquet(parquetPath);
        using df = pq.collect();
        expect(df.height).toBe(3);
        const rows = df.toRows();
        const gansw2 = rows.find((r) => r.gnaf_pid === "GANSW2");
        expect(gansw2?.number_last).toBe(200);
        expect(gansw2?.mb_2026_code).toBe("10000001000");
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
