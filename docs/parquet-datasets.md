# Open Zstd Parquet Datasets

Both national address snapshots are published as analytics-ready **Zstd Parquet** files (`rowGroupSize: 100_000`, `compressionLevel: 3`) with permissive CORS and `Accept-Ranges: bytes` so you can run remote HTTP `206` Range queries directly over HTTPS without downloading the full files.

## 3-URL Public Contract

| Dataset | Fixed Latest Alias (`max-age=300`) | Freshness & Integrity Manifest | Immutable Versioned Snapshot (`max-age=31536000, immutable`) |
| :--- | :--- | :--- | :--- |
| **NZ LINZ + Stats NZ MB2026** (`~49 MB`, 2.43M+ rows) | `https://cosm.kiwi/nz-address/data/nz-addresses.parquet` | `https://cosm.kiwi/nz-address/data/manifest.json` | `https://cosm.kiwi/nz-address/data/<artifact_prefix>/nz-addresses.parquet` |
| **AU G-NAF + ABS MB2026** (`~243 MB`, 16.15M+ rows) | `https://cosm.kiwi/au-address/data/au-addresses.parquet` | `https://cosm.kiwi/au-address/data/manifest.json` | `https://cosm.kiwi/au-address/data/<artifact_prefix>/au-addresses.parquet` |

Both Parquet exports are atomically pinned to the same `artifact_prefix` as the interactive `v4.0` binary index and preserve full unquantized IEEE-754 `Float64` WGS84 (`EPSG:4326`) `lon` and `lat` coordinates.

## Key Columns & Sort Order (Row-Group Pruning)

- **`nz-addresses.parquet`** (sorted by `territorial_authority, suburb_locality, road_name, address_number, address_number_suffix, unit, lon, lat, address_id`):
  - LINZ `layer-123113`: `address_id`, `full_address`, `unit`, `address_number`, `address_number_suffix`, `address_number_high`, `road_name`, `road_name_type`, `road_name_suffix`, `full_road_name`, `suburb_locality`, `town_city`, `territorial_authority`, `lon`, `lat`.
  - Stats NZ `layer-123519` (100% matched): `mb_2026_code`, `sa1_2026_code`, `sa2_2026_code`, `sa2_name`, `sa3_2026_code`, `ta_2026_code`, `ta_name`, `regc_2025_code`, `regc_name`, `urban_rural`, `urban_rural_indicator`, `landwater`.
- **`au-addresses.parquet`** (sorted by `state, locality, street_name, number_first, gnaf_pid`):
  - G-NAF (GDA2020 active principal): `gnaf_pid`, `building_name`, `lot_number`, `flat_type`, `flat_number`, `level_type`, `level_number`, `number_first`, `number_first_suffix`, `number_last`, `street_name`, `street_type`, `street_suffix`, `locality`, `state`, `postcode`, `lon`, `lat`, `geocode_type`, `confidence`, `mb_2026_code`.

## Query Recipes (Remote HTTP 206 Range)

### `@cosmkiwi/bun-polars` (Bun)

```ts
import { LazyFrame } from "@cosmkiwi/bun-polars";

using nz = LazyFrame.scanParquet("https://cosm.kiwi/nz-address/data/nz-addresses.parquet");
using wellington = nz
  .sql(`SELECT sa2_name, COUNT(*) AS n FROM self WHERE territorial_authority = 'Wellington City' GROUP BY sa2_name ORDER BY n DESC LIMIT 10`)
  .collect();
wellington.show();

using au = LazyFrame.scanParquet("https://cosm.kiwi/au-address/data/au-addresses.parquet");
using act = au.sql(`SELECT COUNT(*) AS n FROM self WHERE state = 'ACT'`).collect();
console.log(act.row(0));
```

### DuckDB

```sql
SELECT sa2_name, COUNT(*) AS addresses
FROM read_parquet('https://cosm.kiwi/nz-address/data/nz-addresses.parquet')
WHERE territorial_authority = 'Wellington City'
GROUP BY sa2_name
ORDER BY addresses DESC
LIMIT 10;
```

### Python Polars

```python
import polars as pl

df = (
    pl.scan_parquet("https://cosm.kiwi/au-address/data/au-addresses.parquet")
    .filter(pl.col("state") == "ACT")
    .select(["gnaf_pid", "locality", "postcode", "mb_2026_code", "lon", "lat"])
    .collect()
)
```

### Browser / Cloudflare Worker (`hyparquet` + `hyparquet-compressors`)

Because both files use **Zstd**, pass `{ compressors }` from `hyparquet-compressors` — and pass `manifest.files[...].bytes` as `byteLength` to skip an extra `HEAD` round-trip:

```ts
import { asyncBufferFromUrl, parquetScan } from "hyparquet";
import { compressors } from "hyparquet-compressors";

const manifest = await (await fetch("https://cosm.kiwi/nz-address/data/manifest.json")).json();
const file = await asyncBufferFromUrl({
  url: "https://cosm.kiwi/nz-address/data/nz-addresses.parquet",
  byteLength: manifest.files["nz-addresses.parquet"].bytes,
});

const scan = await parquetScan({
  file,
  columns: ["full_address", "mb_2026_code", "lon", "lat"],
  pruningFilter: { territorial_authority: { $eq: "Wellington City" } },
  compressors,
});
```
