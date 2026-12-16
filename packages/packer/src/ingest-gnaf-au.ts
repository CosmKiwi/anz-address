import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  LazyFrame,
  type StringView,
  type TypedArrayResult,
} from "@cosmkiwi/bun-polars";
import { GEOCODE_TYPE_MAP, type CanonicalAddressColumns } from "./schema.js";

export interface GnafDirs {
  standardDir: string;
  authorityDir: string;
  releaseName: string;
}

/**
 * Recursively locates G-NAF `Standard/` and `Authority Code/` directories
 * from any root path (e.g. `./data/gnaf` or `./data/gnaf/G-NAF/G-NAF NOVEMBER 2026`).
 */
export function resolveGnafDirs(inputDir: string): GnafDirs {
  const abs = path.resolve(inputDir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new Error(`G-NAF input directory does not exist: ${abs}`);
  }

  const queue: string[] = [abs];
  let standardDir: string | null = null;
  let authorityDir: string | null = null;

  while (queue.length > 0 && (!standardDir || !authorityDir)) {
    const dir = queue.shift()!;
    const base = path.basename(dir).toLowerCase();
    if (base === "standard" && !standardDir) {
      standardDir = dir;
      continue;
    }
    if (base === "authority code" && !authorityDir) {
      authorityDir = dir;
      continue;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        queue.push(path.join(dir, entry.name));
      }
    }
  }

  if (!standardDir || !authorityDir) {
    throw new Error(
      `Could not find G-NAF "Standard" and "Authority Code" directories under: ${abs}`,
    );
  }

  const releaseName = path.basename(path.dirname(standardDir));
  return { standardDir, authorityDir, releaseName };
}

function scanPsv(fileOrGlob: string): LazyFrame {
  return LazyFrame.scanCsv(fileOrGlob, {
    separator: "|",
    allStrings: true,
  });
}

function scanGnafTable(standardDir: string, tableName: string): LazyFrame {
  const re = new RegExp(`^[A-Z]+_${tableName}_psv\\.psv$`, "i");
  const files = fs
    .readdirSync(standardDir)
    .filter((f) => re.test(f))
    .sort()
    .map((f) => path.join(standardDir, f));
  if (files.length === 0) {
    throw new Error(
      `No G-NAF PSV files found for table "${tableName}" in ${standardDir}`,
    );
  }
  if (files.length === 1) return scanPsv(files[0]);
  const frames = files.map((f) => scanPsv(f));
  try {
    return LazyFrame.concat(frames);
  } finally {
    for (const lf of frames) lf.dispose();
  }
}

function buildGeocodeTypeCaseSql(columnExpr: string): string {
  const cases = Object.entries(GEOCODE_TYPE_MAP)
    .map(([id, code]) => `WHEN '${code}' THEN ${id}`)
    .join(" ");
  return `CASE ${columnExpr} ${cases} ELSE 27 END`;
}

/**
 * Ingests Australian G-NAF PSV files (all states/territories) via Rust Polars SQL
 * into canonical pre-sorted columnar buffers ready for `writeBinaryIndex()`.
 *
 * Keeps active principal addresses (`DATE_RETIRED IS NULL` and `ALIAS_PRINCIPAL = 'P'`),
 * joins default geocodes, street localities, localities, states, and street suffix names,
 * and maps G-NAF `GEOCODE_TYPE_CODE` + reliability into `v4.0` `geocode_meta`.
 */
export function ingestGnafAu(gnafDir: string): {
  columns: CanonicalAddressColumns;
  rowCount: number;
} {
  const { standardDir, authorityDir } = resolveGnafDirs(gnafDir);

  using detail = scanGnafTable(standardDir, "ADDRESS_DETAIL");
  using geo = scanGnafTable(standardDir, "ADDRESS_DEFAULT_GEOCODE");
  using street = scanGnafTable(standardDir, "STREET_LOCALITY");
  using locality = scanGnafTable(standardDir, "LOCALITY");
  using state = scanGnafTable(standardDir, "STATE");
  using suffixAut = scanPsv(
    path.join(authorityDir, "Authority_Code_STREET_SUFFIX_AUT_psv.psv"),
  );

  const gtCase = buildGeocodeTypeCaseSql("TRIM(COALESCE(g.GEOCODE_TYPE_CODE, ''))");

  const sql = `
    WITH active_detail AS (
      SELECT
        ADDRESS_DETAIL_PID,
        STREET_LOCALITY_PID,
        LOCALITY_PID,
        COALESCE(TRY_CAST(NUMBER_FIRST AS INTEGER), 0) AS raw_num,
        COALESCE(TRY_CAST(FLAT_NUMBER AS INTEGER), 0) AS raw_flat,
        COALESCE(TRY_CAST(LEVEL_NUMBER AS INTEGER), 0) AS raw_level,
        UPPER(LEFT(TRIM(COALESCE(NUMBER_FIRST_SUFFIX, '')), 1)) AS sfx,
        COALESCE(TRY_CAST(POSTCODE AS INTEGER), 0) AS raw_postcode,
        COALESCE(TRY_CAST(CONFIDENCE AS INTEGER), 0) AS confidence
      FROM detail
      WHERE (DATE_RETIRED IS NULL OR DATE_RETIRED = '')
        AND ALIAS_PRINCIPAL = 'P'
    ),
    active_geo AS (
      SELECT
        ADDRESS_DETAIL_PID,
        GEOCODE_TYPE_CODE,
        TRY_CAST(LONGITUDE AS DOUBLE) AS lon,
        TRY_CAST(LATITUDE AS DOUBLE) AS lat
      FROM geo
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    active_street AS (
      SELECT
        STREET_LOCALITY_PID,
        TRIM(COALESCE(STREET_NAME, '')) AS road_name,
        TRIM(COALESCE(STREET_TYPE_CODE, '')) AS road_name_type,
        TRIM(COALESCE(STREET_SUFFIX_CODE, '')) AS suffix_code
      FROM street
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    active_locality AS (
      SELECT
        LOCALITY_PID,
        STATE_PID,
        TRIM(COALESCE(LOCALITY_NAME, '')) AS suburb_locality
      FROM locality
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    active_state AS (
      SELECT
        STATE_PID,
        TRIM(COALESCE(STATE_ABBREVIATION, '')) AS state_abbr
      FROM state
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    joined AS (
      SELECT
        d.ADDRESS_DETAIL_PID AS gnaf_pid,
        s.road_name,
        s.road_name_type,
        TRIM(COALESCE(sa.NAME, s.suffix_code, '')) AS road_name_suffix,
        l.suburb_locality,
        st.state_abbr AS town_city,
        '' AS territorial_authority,
        g.lon,
        g.lat,
        CAST(CASE WHEN d.raw_num >= 0 AND d.raw_num <= 65535 THEN d.raw_num ELSE 0 END AS USMALLINT) AS num,
        CAST(
          CASE
            WHEN d.raw_flat > 0 AND d.raw_flat <= 65535 THEN d.raw_flat
            WHEN d.raw_level > 0 AND d.raw_level <= 65535 THEN d.raw_level
            ELSE 0
          END AS USMALLINT
        ) AS unit,
        CAST(CASE WHEN d.raw_postcode > 0 AND d.raw_postcode <= 9999 THEN d.raw_postcode ELSE 0 END AS USMALLINT) AS postcode,
        CAST(
          (CASE
            WHEN g.GEOCODE_TYPE_CODE IN ('BAP','FDA','BC','UCM','UC','PAPS','EA','EAS','FCS','DF','PAP','FC','PCM','PC','BCM') THEN 2
            WHEN g.GEOCODE_TYPE_CODE IN ('GG','STL','CDF') THEN 4
            WHEN g.GEOCODE_TYPE_CODE = 'LOC' THEN 5
            ELSE 3
          END) * 32 + (${gtCase})
          AS UTINYINT
        ) AS geocode_meta,
        d.sfx
      FROM active_detail d
      INNER JOIN active_geo g ON d.ADDRESS_DETAIL_PID = g.ADDRESS_DETAIL_PID
      INNER JOIN active_street s ON d.STREET_LOCALITY_PID = s.STREET_LOCALITY_PID
      INNER JOIN active_locality l ON d.LOCALITY_PID = l.LOCALITY_PID
      INNER JOIN active_state st ON l.STATE_PID = st.STATE_PID
      LEFT JOIN suffix_aut sa ON s.suffix_code = sa.CODE
      WHERE s.road_name != ''
        AND g.lon IS NOT NULL
        AND g.lat IS NOT NULL
    )
    SELECT
      road_name,
      road_name_type,
      road_name_suffix,
      suburb_locality,
      town_city,
      territorial_authority,
      lon,
      lat,
      num,
      unit,
      postcode,
      geocode_meta,
      sfx
    FROM joined
    ORDER BY
      road_name,
      suburb_locality,
      town_city,
      territorial_authority,
      road_name_type,
      road_name_suffix,
      num,
      sfx,
      unit,
      lon,
      lat,
      gnaf_pid
  `;

  using filtered = LazyFrame.sql(sql, {
    detail,
    geo,
    street,
    locality,
    state,
    suffix_aut: suffixAut,
  });
  using df = filtered.collect();
  const rowCount = df.height;
  console.log(`Ingesting ${rowCount.toLocaleString()} active principal AU addresses...`);
  const cols = df.toColumnar();

  return {
    rowCount,
    columns: {
      roadName: cols.road_name as StringView,
      roadType: cols.road_name_type as StringView,
      roadSuffix: cols.road_name_suffix as StringView,
      suburb: cols.suburb_locality as StringView,
      cityOrState: cols.town_city as StringView,
      ta: cols.territorial_authority as StringView,
      sfx: cols.sfx as StringView,
      lon: (cols.lon as TypedArrayResult).data as Float64Array,
      lat: (cols.lat as TypedArrayResult).data as Float64Array,
      num: (cols.num as TypedArrayResult).data as Uint16Array,
      unit: (cols.unit as TypedArrayResult).data as Uint16Array,
      postcode: (cols.postcode as TypedArrayResult).data as Uint16Array,
      geocodeMeta: (cols.geocode_meta as TypedArrayResult).data as Uint8Array,
    },
  };
}

/**
 * Fast-path: ingests canonical AU binary-index columns directly from a freshly
 * exported `au-addresses.parquet` instead of re-joining all 6 raw G-NAF PSV tables.
 */
export function ingestGnafAuFromParquet(parquetPath: string): {
  columns: CanonicalAddressColumns;
  rowCount: number;
} {
  using pq = LazyFrame.scanParquet(parquetPath);

  const gtCase = buildGeocodeTypeCaseSql("geocode_type");

  const sql = `
    WITH base AS (
      SELECT
        gnaf_pid,
        street_name AS road_name,
        COALESCE(street_type, '') AS road_name_type,
        COALESCE(street_suffix, '') AS road_name_suffix,
        locality AS suburb_locality,
        state AS town_city,
        '' AS territorial_authority,
        lon,
        lat,
        COALESCE(number_first, 0) AS raw_num,
        COALESCE(TRY_CAST(flat_number AS INTEGER), 0) AS raw_flat,
        COALESCE(TRY_CAST(level_number AS INTEGER), 0) AS raw_level,
        COALESCE(TRY_CAST(postcode AS INTEGER), 0) AS raw_postcode,
        UPPER(LEFT(TRIM(COALESCE(number_first_suffix, '')), 1)) AS sfx,
        COALESCE(geocode_type, '') AS geocode_type
      FROM self
    )
    SELECT
      road_name,
      road_name_type,
      road_name_suffix,
      suburb_locality,
      town_city,
      territorial_authority,
      lon,
      lat,
      CAST(CASE WHEN raw_num >= 0 AND raw_num <= 65535 THEN raw_num ELSE 0 END AS USMALLINT) AS num,
      CAST(
        CASE
          WHEN raw_flat > 0 AND raw_flat <= 65535 THEN raw_flat
          WHEN raw_level > 0 AND raw_level <= 65535 THEN raw_level
          ELSE 0
        END AS USMALLINT
      ) AS unit,
      CAST(CASE WHEN raw_postcode > 0 AND raw_postcode <= 9999 THEN raw_postcode ELSE 0 END AS USMALLINT) AS postcode,
      CAST(
        (CASE
          WHEN geocode_type IN ('BAP','FDA','BC','UCM','UC','PAPS','EA','EAS','FCS','DF','PAP','FC','PCM','PC','BCM') THEN 2
          WHEN geocode_type IN ('GG','STL','CDF') THEN 4
          WHEN geocode_type = 'LOC' THEN 5
          ELSE 3
        END) * 32 + (${gtCase})
        AS UTINYINT
      ) AS geocode_meta,
      sfx
    FROM base
    ORDER BY
      road_name,
      suburb_locality,
      town_city,
      territorial_authority,
      road_name_type,
      road_name_suffix,
      num,
      sfx,
      unit,
      lon,
      lat,
      gnaf_pid
  `;

  using filtered = pq.sql(sql);
  using df = filtered.collect();
  const rowCount = df.height;
  console.log(`Ingesting ${rowCount.toLocaleString()} active principal AU addresses (from Parquet)...`);
  const cols = df.toColumnar();

  return {
    rowCount,
    columns: {
      roadName: cols.road_name as StringView,
      roadType: cols.road_name_type as StringView,
      roadSuffix: cols.road_name_suffix as StringView,
      suburb: cols.suburb_locality as StringView,
      cityOrState: cols.town_city as StringView,
      ta: cols.territorial_authority as StringView,
      sfx: cols.sfx as StringView,
      lon: (cols.lon as TypedArrayResult).data as Float64Array,
      lat: (cols.lat as TypedArrayResult).data as Float64Array,
      num: (cols.num as TypedArrayResult).data as Uint16Array,
      unit: (cols.unit as TypedArrayResult).data as Uint16Array,
      postcode: (cols.postcode as TypedArrayResult).data as Uint16Array,
      geocodeMeta: (cols.geocode_meta as TypedArrayResult).data as Uint8Array,
    },
  };
}

/**
 * Exports a clean, analytics-ready Zstd-compressed Parquet dataset (`au-addresses.parquet`)
 * of all active principal G-NAF addresses including ABS Mesh Block 2026 (`mb_2026_code`),
 * sorted by `(state, locality, street_name, number_first)` for fast remote HTTP Range pruning.
 */
export function exportGnafAuParquet(
  gnafDir: string,
  parquetPath: string,
): { file: string; bytes: number; sha256: string } {
  const { standardDir, authorityDir } = resolveGnafDirs(gnafDir);
  fs.mkdirSync(path.dirname(parquetPath), { recursive: true });

  using detail = scanGnafTable(standardDir, "ADDRESS_DETAIL");
  using geo = scanGnafTable(standardDir, "ADDRESS_DEFAULT_GEOCODE");
  using street = scanGnafTable(standardDir, "STREET_LOCALITY");
  using locality = scanGnafTable(standardDir, "LOCALITY");
  using state = scanGnafTable(standardDir, "STATE");
  using suffixAut = scanPsv(
    path.join(authorityDir, "Authority_Code_STREET_SUFFIX_AUT_psv.psv"),
  );
  using addrMb = scanGnafTable(standardDir, "ADDRESS_MESH_BLOCK_2026");
  using mb = scanGnafTable(standardDir, "MB_2026");

  const sql = `
    WITH active_detail AS (
      SELECT
        ADDRESS_DETAIL_PID,
        STREET_LOCALITY_PID,
        LOCALITY_PID,
        NULLIF(TRIM(COALESCE(BUILDING_NAME, '')), '') AS building_name,
        NULLIF(TRIM(COALESCE(LOT_NUMBER, '')), '') AS lot_number,
        NULLIF(TRIM(COALESCE(FLAT_TYPE_CODE, '')), '') AS flat_type,
        NULLIF(TRIM(COALESCE(FLAT_NUMBER, '')), '') AS flat_number,
        NULLIF(TRIM(COALESCE(LEVEL_TYPE_CODE, '')), '') AS level_type,
        NULLIF(TRIM(COALESCE(LEVEL_NUMBER, '')), '') AS level_number,
        TRY_CAST(NUMBER_FIRST AS INTEGER) AS number_first,
        NULLIF(TRIM(COALESCE(NUMBER_FIRST_SUFFIX, '')), '') AS number_first_suffix,
        TRY_CAST(NUMBER_LAST AS INTEGER) AS number_last,
        NULLIF(TRIM(COALESCE(POSTCODE, '')), '') AS postcode,
        TRY_CAST(CONFIDENCE AS INTEGER) AS confidence
      FROM detail
      WHERE (DATE_RETIRED IS NULL OR DATE_RETIRED = '')
        AND ALIAS_PRINCIPAL = 'P'
    ),
    active_geo AS (
      SELECT
        ADDRESS_DETAIL_PID,
        TRIM(COALESCE(GEOCODE_TYPE_CODE, '')) AS geocode_type,
        TRY_CAST(LONGITUDE AS DOUBLE) AS lon,
        TRY_CAST(LATITUDE AS DOUBLE) AS lat
      FROM geo
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    active_street AS (
      SELECT
        STREET_LOCALITY_PID,
        TRIM(COALESCE(STREET_NAME, '')) AS street_name,
        NULLIF(TRIM(COALESCE(STREET_TYPE_CODE, '')), '') AS street_type,
        NULLIF(TRIM(COALESCE(STREET_SUFFIX_CODE, '')), '') AS suffix_code
      FROM street
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    active_locality AS (
      SELECT
        LOCALITY_PID,
        STATE_PID,
        TRIM(COALESCE(LOCALITY_NAME, '')) AS locality
      FROM locality
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    active_state AS (
      SELECT
        STATE_PID,
        TRIM(COALESCE(STATE_ABBREVIATION, '')) AS state
      FROM state
      WHERE DATE_RETIRED IS NULL OR DATE_RETIRED = ''
    ),
    active_mb AS (
      SELECT
        am.ADDRESS_DETAIL_PID,
        MIN(m.MB_CODE_2026) AS mb_2026_code
      FROM addr_mb am
      INNER JOIN mb m ON am.MB_PID_2026 = m.MB_PID_2026
      WHERE (am.DATE_RETIRED IS NULL OR am.DATE_RETIRED = '')
        AND (m.DATE_RETIRED IS NULL OR m.DATE_RETIRED = '')
      GROUP BY am.ADDRESS_DETAIL_PID
    )
    SELECT
      d.ADDRESS_DETAIL_PID AS gnaf_pid,
      d.building_name,
      d.lot_number,
      d.flat_type,
      d.flat_number,
      d.level_type,
      d.level_number,
      d.number_first,
      d.number_first_suffix,
      d.number_last,
      s.street_name,
      s.street_type,
      COALESCE(sa.NAME, s.suffix_code) AS street_suffix,
      l.locality,
      st.state,
      d.postcode,
      g.lon,
      g.lat,
      g.geocode_type,
      d.confidence,
      amb.mb_2026_code
    FROM active_detail d
    INNER JOIN active_geo g ON d.ADDRESS_DETAIL_PID = g.ADDRESS_DETAIL_PID
    INNER JOIN active_street s ON d.STREET_LOCALITY_PID = s.STREET_LOCALITY_PID
    INNER JOIN active_locality l ON d.LOCALITY_PID = l.LOCALITY_PID
    INNER JOIN active_state st ON l.STATE_PID = st.STATE_PID
    LEFT JOIN suffix_aut sa ON s.suffix_code = sa.CODE
    LEFT JOIN active_mb amb ON d.ADDRESS_DETAIL_PID = amb.ADDRESS_DETAIL_PID
    WHERE s.street_name != ''
      AND g.lon IS NOT NULL
      AND g.lat IS NOT NULL
    ORDER BY
      st.state,
      l.locality,
      s.street_name,
      d.number_first,
      d.ADDRESS_DETAIL_PID
  `;

  using lf = LazyFrame.sql(sql, {
    detail,
    geo,
    street,
    locality,
    state,
    suffix_aut: suffixAut,
    addr_mb: addrMb,
    mb,
  });
  lf.sinkParquet(parquetPath, {
    compression: "zstd",
    compressionLevel: 3,
    rowGroupSize: 100_000,
  });

  const stat = fs.statSync(parquetPath);
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(parquetPath, "r");
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    let bytesRead: number;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }

  return {
    file: path.basename(parquetPath),
    bytes: stat.size,
    sha256: hash.digest("hex"),
  };
}
