# Architecture & Binary Format Specification (`@cosmkiwi/anz-address`)

**Status:** Pre-1.0 (`0.4.x`, MIT Code / CC BY 4.0 & Open G-NAF Data)  
**Binary Format:** `v4.0` (reader supports `v3.0`, `v3.1`, `v3.2`, and `v4.0` via explicit stride negotiation)

---

## 1. System Overview

`@cosmkiwi/anz-address` compiles authoritative national address datasets (**2.43M+ NZ LINZ + Stats NZ MB2026** and **16.15M+ AU G-NAF + ABS MB2026**, totaling **18.59M+ addresses**) into two complementary static representations hosted on object storage (Cloudflare R2 + GitHub Releases):

1. **Interactive Binary Index (`road_names.bin`, `corridors.bin`, `suburbs.bin`, `strings.bin`, `numbers.bin`, `manifest.json`):**
   - **Stage 1 (Corridor Search):** `< 0.5 ms` in-memory `O(log N)` binary search over sorted NFD-folded road names (`~2.0 MB` raw / `~800 KB` gzipped for NZ; `~11.2 MB` raw / `~4.5 MB` gzipped for AU).
   - **Stage 2 (Leaf Resolution):** Single HTTP `206 Partial Content` Range request (`~350 B – 2 KB`) into `numbers.bin` to resolve exact house/unit numbers, postcodes, geocode metadata, and WGS84 coordinates.
2. **Analytical Parquet Exports (`nz-addresses.parquet` & `au-addresses.parquet`):**
   - Zstd-compressed Parquet (`~49 MB` for NZ with 100% Stats NZ Meshblock Higher Geographies 2026; `~243 MB` for AU with 100% ABS Mesh Block 2026), written with `rowGroupSize: 100_000` and pre-sorted by `(territorial_authority/state, suburb_locality/locality, road_name/street_name, address_number/number_first)` with parsed WGS84 `lon`/`lat` `Float64` columns for direct remote HTTP `206` Range `scanParquet()` from DuckDB, Python Polars, `hyparquet`, and `@cosmkiwi/bun-polars`.

Both representations are produced from the same source snapshot by `@cosmkiwi/anz-address-pack` (powered by `@cosmkiwi/bun-polars`), validated against `DataContract` gates, and promoted atomically via `manifest.json`.

### 1.1 Independent Versioning Boundaries
| Boundary | Example | Compatibility Guarantee |
| :--- | :--- | :--- |
| **npm Package Version** | `0.4.3` | SemVer across all 11 lockstep workspace packages (`@cosmkiwi/{anz,nz,au}-address*`). |
| **Binary Format Version** | `4.0` (`manifest.version`) | Wire layout & strides (`road_name_entry_bytes`, `corridor_entry_bytes`, `number_entry_bytes`). Reader supports `v3.0–v4.0`. |
| **Parquet Schema Version** | `1.0.0` *(planned in `v0.6.0`)* | Column names, dtypes, nullability, and sort keys of `{nz,au}-addresses.parquet`. |
| **Dataset Release Version** | `2026-12-18-LINZ-7` / `2026-11-GNAF-1` | Immutable R2 snapshot prefix (`artifact_prefix`) & upstream source vintage (`data_version`). |

---

## 2. Authoritative Binary Format Specification (`v4.0` & `v3.0–v3.2`)

### 2.1 Encoding & Compatibility Rules
- **Endianness:** All multi-byte integers (`u16`, `i16`, `u32`) are **little-endian**.
- **String encoding:** UTF-8, null-terminated (`0x00`) in `strings.bin`. Official diacritics/macrons (e.g. `Māngere`, `Ōtāhuhu`) are preserved for display; `road_names.bin` is sorted strictly in UTF-16 code-unit ascending order of NFD diacritic-stripped lowercase ASCII keys (`foldText(name)`).
- **Explicit stride negotiation:** Readers **MUST** read `manifest.version`, `manifest.road_name_entry_bytes`, `manifest.corridor_entry_bytes`, and `manifest.number_entry_bytes` from `manifest.json` and validate exact buffer byte lengths (`count * stride`). Readers **MUST NEVER** infer format version from file sizes.
- **Sentinel values:** `0` represents "none / unavailable" for `unit`, `postcode`, `primaryPostcode`, `suffix`, `typeId`, `geocodeType`, and `geocodeReliability`.

### 2.2 File Layouts

#### `strings.bin` (variable length)
- Concatenated, deduplicated, null-terminated (`\0`) UTF-8 strings referenced by `u32` byte offsets.

#### `suburbs.bin` — **16 bytes/record** (`v3.0` – `v4.0`)
Sorted ascending by `id` (`1..suburbs_count`; `id = 0` is reserved as fallback).

| Offset | Type | Field | Description |
|---:|---|---|---|
| `+0` | `u16` | `id` | 1-based locality ID (`1..65535`). |
| `+2` | `u16` | `primaryPostcode` | **`v4.0`:** Optional 4-digit Stage 1 search hint (`0` = none, `1..9999` zero-padded). **Non-splitting** — never duplicates corridors. (`v3.x`: `0` padding.) |
| `+4` | `u32` | `suburbOff` | Byte offset in `strings.bin` (`suburb_locality` / `LOCALITY_NAME`). |
| `+8` | `u32` | `cityOrStateOff` | Byte offset in `strings.bin` (`town_city` in NZ; `STATE_ABBREVIATION` in AU). |
| `+12` | `u32` | `taOff` | Byte offset in `strings.bin` (`territorial_authority` in NZ; optional LGA in AU). |

#### `road_names.bin` — **12 bytes/record in `v4.0`** (`10 bytes/record` in `v3.0–v3.2`)
Sorted strictly ascending by `foldText(name)` for `O(log N)` binary search.

| Version | Offset | Type | Field | Description |
|---|---:|---|---|---|
| `v4.0` (12 B) | `+0` | `u32` | `nameOff` | Byte offset in `strings.bin`. |
| | `+4` | `u8` | `nameLen` | UTF-8 byte length of road name (`0..255`). |
| | `+5` | `u8` | `pad` | Reserved (`0`). |
| | `+6` | `u16` | `corridorCount` | Number of corridors sharing this road name (`0..65535`). |
| | `+8` | `u32` | `corridorStartIndex` | Starting record index in `corridors.bin`. |
| `v3.x` (10 B) | `+0` | `u32` | `nameOff` | Byte offset in `strings.bin`. |
| | `+4` | `u8` | `nameLen` | UTF-8 byte length of road name. |
| | `+5` | `u8` | `corridorCount` | Number of corridors (`0..255`). |
| | `+6` | `u32` | `corridorStartIndex` | Starting record index in `corridors.bin`. |

#### `corridors.bin` — **16 bytes/record** (`v3.0` – `v4.0`)

| Offset | Type | Field | Description |
|---:|---|---|---|
| `+0` | `u16` | `suburbId` | 1-based index into `suburbs.bin`. |
| `+2` | `u16` (`v4.0`) / `u8` + `u8` flags (`v3.x`) | `typeId` | Index into `manifest.street_type_map` (`0` = none; combines `road_name_type` + `road_name_suffix`, e.g. `"Street West"`). |
| `+4` | `u16` | `leafCount` | Number of addresses in this corridor (`0..65535`). |
| `+6` | `u16` | `qLon` | Quantized corridor centroid longitude over `[lon_min, lon_min + lon_span]`. |
| `+8` | `u16` | `qLat` | Quantized corridor centroid latitude over `[lat_min, lat_min + lat_span]`. |
| `+10` | `u16` | `maxNum` | Maximum house number on this corridor (`0` in `v3.0`, populated in `v3.1+` for Stage 1 pruning). |
| `+12` | `u32` | `leafStartByte` | Starting byte offset in `numbers.bin`. |

#### `numbers.bin` — **12 bytes/record in `v4.0`** (`8 bytes/record` in `v3.0–v3.2`)
Contiguous per-corridor slices sorted deterministically by `(num, suffix, unit, lon, lat)`. All `u16`/`i16` fields in `v4.0` sit on even byte offsets (2-byte aligned).

| Version | Offset | Type | Field | Description |
|---|---:|---|---|---|
| `v4.0` (12 B) | `+0` | `u16` | `num` | Street/house number (`0..65535`). |
| | `+2` | `u16` | `unit` | Unit/flat number (`0..65535`; `0` = none). |
| | `+4` | `u16` | `postcode` | Authoritative per-address 4-digit postcode (`0` = unavailable; `1..9999` zero-padded). |
| | `+6` | `u8` | `suffix` | Uppercase ASCII letter code (`65..90` for `'A'..'Z'`), or `0` = none. |
| | `+7` | `u8` | `geocodeMeta` | Bit-packed: low 5 bits (`& 0x1f`) = `geocodeType` (`0..31`), high 3 bits (`>> 5`) = `reliability` (`0..6`). |
| | `+8` | `i16` | `dx` | Longitude delta from decoded quantized centroid in units of `0.00001°` (~0.8–1.1 m). |
| | `+10` | `i16` | `dy` | Latitude delta from decoded quantized centroid in units of `0.00001°` (~1.1 m). |
| `v3.x` (8 B) | `+0` | `u16` | `num` | Street/house number (`0..65535`). |
| | `+2` | `u8` | `suffix` | Uppercase ASCII letter code or `0`. |
| | `+3` | `u8` | `unit` | Unit/flat number (`0..255`). |
| | `+4` | `i16` | `dx` | Longitude delta in units of `0.00001°`. |
| | `+6` | `i16` | `dy` | Latitude delta in units of `0.00001°`. |

### 2.3 Coordinate Reconstruction, Antimeridian Wrapping & Accuracy
1. Decode quantized corridor centroid:
   - `rawCentroidLon = lon_min + (qLon / 65535) * lon_span`
   - `centroidLon = rawCentroidLon > 180 ? rawCentroidLon - 360 : rawCentroidLon`
   - `centroidLat = lat_min + (qLat / 65535) * lat_span`
2. Pack-time `dx`/`dy` are computed relative to the **decoded quantized centroid** (eliminating quantization drift) and clamped to `[-32768, 32767]`.
3. Reconstruct leaf coordinates:
   - `rawLon = centroidLon + dx * 0.00001`
   - `lon = rawLon > 180 ? rawLon - 360 : rawLon < -180 ? rawLon + 360 : rawLon`
   - `lat = centroidLat + dy * 0.00001`
4. Country extents:
   - **NZ:** `lon_min = 166.0`, `lon_span = 18.0` (wraps Chatham Islands `-176.5°` → `+183.5°`), `lat_min = -48.0`, `lat_span = 14.0`.
   - **AU:** `lon_min = 96.0`, `lon_span = 72.0`, `lat_min = -45.0`, `lat_span = 37.0`.
5. **Reconstruction Error vs. Source Positional Accuracy:**
   - The reported `~0.40 m` median accuracy (**NZ `0.389 m`**, **AU `0.406 m`**) measures **coordinate reconstruction error** — the Haversine distance between the authoritative source coordinate (LINZ / G-NAF) and the decoded `v4.0` binary coordinate, verified differentially across all rows by `scripts/measure_coord_error.ts`.
   - It does **not** claim physical building-entrance positional accuracy beyond the underlying LINZ or G-NAF source coordinate (which varies by `geocodeType`, e.g. `BC` Building Centroid vs. `PC` Property Centroid vs. `LOC` Locality).
   - A tiny tail of ultra-long rural roads (`0.0005%` NZ / `0.0105%` AU) currently clamps against `±32767 * 0.00001°` (`~0.327°`); `v0.5.0` introduces zero-clamping spatial corridor bisection to eliminate clamping completely. Full unquantized `Float64` coordinates are always preserved in `{nz,au}-addresses.parquet`.

### 2.4 Geocode Placement Metadata & Provenance
`geocodeMeta` uses the standardized 5-bit `GEOCODE_TYPE_AUT` code table (`1 = BAP`, `2 = FDA`, `3 = BC`, `5 = UC`, `11 = PAP`, `14 = PC`, `26 = GG`, `27 = UNK`, `28 = STL`, `29 = LOC`, etc.) recorded in `manifest.geocode_type_map`.

**Authoritative vs. Inferred Provenance:**
- **Source-authoritative metadata** (e.g. AU G-NAF `GEOCODE_TYPE_CODE` and `ADDRESS_DETAIL.POSTCODE`) is provided directly by the national addressing authority.
- **Spatially inferred metadata** (e.g. future NZ Phase 2 building/parcel containment candidates `BC`/`PC` or Phase 4 clean-room postcodes) is derived post-hoc via spatial joins and **must never be conflated with authoritative source values**. `manifest.json` and public APIs explicitly distinguish provenance (`geocode_source`: `"authoritative" | "inferred" | "none"`, `postcode_source`: `"authoritative" | "inferred" | "none"`).

---

## 3. Atomic Publication & Multi-Country Worker Routing

1. **Immutable Snapshot Upload (`scripts/upload_r2.ts` / `scripts/upload_r2_wrangler.ts`):**
   - Every release is assigned a unique `artifact_prefix` (e.g. `2026-12-18-LINZ-7` under `v1/` for NZ, `2026-11-GNAF-1` under `au/v1/` for AU).
   - All immutable artifacts (`road_names.bin`, `corridors.bin`, `suburbs.bin`, `strings.bin`, `numbers.bin`, `{LINZ,GNAF}_ATTRIBUTION.txt`, and `{nz,au}-addresses.parquet`) are uploaded under `<r2_prefix>/<artifact_prefix>/...`.
   - Pre-publication checks verify object existence for **every** artifact and reject rollbacks where the live `manifest.created_at` is newer.
   - `<r2_prefix>/manifest.json` is written **last**, performing an atomic cutover. Previous `<r2_prefix>/<old_prefix>/...` objects remain intact so in-flight clients never read mismatched offsets.
2. **Single-Snapshot Multi-Country Worker Resolution (`packages/worker`):**
   - One config-driven Worker serves `/nz-address/*` (`v1/`), `/au-address/*` (`au/v1/`), and unified trans-Tasman `/anz-address/*` (parallel NZ+AU search with `bias=nz|au` and bbox-routed reverse geocoding).
   - `getIsolateIndex(prefix)` caches one `IsolateIndexState` (`artifactPrefix`, `reader`, `manifest`) per country prefix (5-min isolate TTL) and pins a single immutable snapshot per request.
   - `/data/{nz,au}-addresses.parquet` resolves through that same `state.artifactPrefix` so binary and Parquet artifacts always belong to the same release snapshot. If the Parquet artifact is missing for the active release, the Worker returns `404` cleanly rather than falling back to stale data.
   - Explicit versioned paths (`/data/<artifact_prefix>/<file>`) remain directly addressable with `Cache-Control: public, max-age=31536000, immutable`.
