# Architecture & Binary Format Specification (`@cosmkiwi/nz-address`)

**Status:** Experimental / Early Preview (`0.x`, MIT Code / CC BY 4.0 Data)  
**Binary Schema:** `v4.0` (reader supports `v3.0`, `v3.1`, `v3.2`, and `v4.0`)

---

## 1. System Overview

`@cosmkiwi/nz-address` compiles authoritative national address data (~2.43M current LINZ NZ addresses; designed for AU G-NAF ~15.1M in Phase 3) into two complementary static representations hosted on object storage (Cloudflare R2 + GitHub Releases):

1. **Interactive Binary Index (`road_names.bin`, `corridors.bin`, `suburbs.bin`, `strings.bin`, `numbers.bin`, `manifest.json`):**
   - **Stage 1 (Corridor Search):** `< 0.5 ms` in-memory `O(log N)` binary search over sorted NFD-folded road names (~2.0 MB raw / ~800 KB gzipped for NZ).
   - **Stage 2 (Leaf Resolution):** Single HTTP `206 Partial Content` Range request (~400 B – 2.5 KB) into `numbers.bin` to resolve exact house/unit numbers, postcodes, geocode metadata, and WGS84 coordinates.
2. **Analytical Parquet Export (`nz-addresses.parquet`):**
   - Zstd-compressed Parquet (~45 MB for NZ), sorted by `(territorial_authority, suburb_locality, road_name, address_number)` with parsed WGS84 `lon`/`lat` `Float64` columns, served over CORS + HTTP `206` Range for direct remote `scanParquet()` from DuckDB, Python Polars, and `@cosmkiwi/bun-polars`.

Both representations are produced from the same source snapshot by `@cosmkiwi/nz-address-pack` (powered by `@cosmkiwi/bun-polars`) and promoted atomically via `manifest.json`.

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

### 2.3 Coordinate Reconstruction & Antimeridian Wrapping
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
   - **AU (Phase 3):** `lon_min = 96.0`, `lon_span = 72.0`, `lat_min = -45.0`, `lat_span = 37.0`.

### 2.4 Geocode Placement Metadata & Provenance
`geocodeMeta` uses the standardized 5-bit `GEOCODE_TYPE_AUT` code table (`1 = BAP`, `2 = FDA`, `3 = BC`, `5 = UC`, `11 = PAP`, `14 = PC`, `26 = GG`, `27 = UNK`, `28 = STL`, `29 = LOC`, etc.) recorded in `manifest.geocode_type_map`.

**Authoritative vs. Inferred Provenance:**
- **Source-authoritative metadata** (e.g. AU G-NAF `GEOCODE_TYPE_CODE` and `ADDRESS_DETAIL.POSTCODE`) is provided directly by the national addressing authority.
- **Spatially inferred metadata** (e.g. future NZ Phase 2 building/parcel containment candidates `BC`/`PC` or Phase 4 clean-room postcodes) is derived post-hoc via spatial joins and **must never be conflated with authoritative source values**. `manifest.json` and public APIs explicitly distinguish provenance (`geocode_source`: `"authoritative" | "inferred" | "none"`, `postcode_source`: `"authoritative" | "inferred" | "none"`).

---

## 3. Atomic Publication & Worker Routing

1. **Immutable Snapshot Upload (`scripts/upload_r2.ts`):**
   - Every release is assigned a unique `artifact_prefix` (e.g. `2026-12-14-LINZ-1`).
   - All immutable artifacts (`road_names.bin`, `corridors.bin`, `suburbs.bin`, `strings.bin`, `numbers.bin`, `LINZ_ATTRIBUTION.txt`, and `nz-addresses.parquet`) are uploaded under `v1/<artifact_prefix>/...`.
   - Pre-publication checks verify `s3.exists()` for **every** artifact and reject rollbacks where the live `manifest.created_at` is newer.
   - `v1/manifest.json` is written **last**, performing an atomic cutover. Previous `v1/<old_prefix>/...` objects remain intact so in-flight clients never read mismatched offsets.
2. **Single-Snapshot Worker Resolution (`packages/worker`):**
   - `getIsolateIndex()` loads `v1/manifest.json` (5-min isolate TTL) and pins one immutable `IsolateIndexState` (`artifactPrefix`, `reader`, `manifest`) per request.
   - `/data/nz-addresses.parquet` resolves through that same `state.artifactPrefix` (`v1/<artifact_prefix>/nz-addresses.parquet`) so binary and Parquet artifacts always belong to the same release snapshot. If the Parquet artifact is missing for the active release, the Worker returns `404` cleanly rather than falling back to stale data.
   - Explicit versioned paths (`/data/<artifact_prefix>/<file>`) remain directly addressable with `Cache-Control: public, max-age=31536000, immutable`.
