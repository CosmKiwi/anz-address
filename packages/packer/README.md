# `@cosmkiwi/anz-address-pack`

Bun-only ETL and `v4.0` binary + Zstd Parquet packer CLI for [`@cosmkiwi/anz-address`](https://www.npmjs.com/package/@cosmkiwi/anz-address), powered by [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (native Rust Polars 2.x via `bun:ffi` with zero row-object materialization).

Supports both **New Zealand LINZ CSV** (`layer-123113`, 2.43M rows in `~3.2s`) and **Australian Geoscape G-NAF PSV** (all 9 states/territories, 16.15M principal rows in `~27s`).

> [!IMPORTANT]
> **Runtime requirement:** `@cosmkiwi/anz-address-pack` requires **Bun `>= 1.2.0`** (`bun:ffi` native Rust Polars bindings) and does not run under Node.js (`npx`). All runtime client/UI packages (`@cosmkiwi/anz-address`, `*-svelte`, `*-elements`) remain zero-dependency ESM and work in any browser or JS runtime.

- **Live demos:** [ANZ](https://cosm.kiwi/anz-address/) · [NZ](https://cosm.kiwi/nz-address/) · [AU](https://cosm.kiwi/au-address/)
- **GitHub:** https://github.com/CosmKiwi/anz-address

## Usage

### Pack New Zealand (LINZ CSV)
```bash
bunx @cosmkiwi/anz-address-pack \
  --country nz \
  --input ./data/linz/nz-addresses.csv \
  --out ./search_index/nz \
  --data-version 2026-12-LINZ \
  --artifact-prefix 2026-12-LINZ-1 \
  --parquet-out ./search_index/nz/nz-addresses.parquet
```

### Pack Australia (G-NAF PSV Directory)
```bash
bunx @cosmkiwi/anz-address-pack \
  --country au \
  --input ./data/gnaf \
  --out ./search_index/au \
  --data-version 2026-11-GNAF \
  --artifact-prefix 2026-11-GNAF-1 \
  --parquet-out ./search_index/au/au-addresses.parquet
```

## Output Artifacts (`v4.0` Schema)

See [ARCHITECTURE.md](../../ARCHITECTURE.md) for exact byte offsets and alignment.

- `road_names.bin` (`12 B/record`) — sorted NFD-folded road names for `O(log N)` binary search (`u16` corridor counts)
- `corridors.bin` (`16 B/record`) — road + street type/suffix (`u16 typeId`) + suburb corridors with quantized centroid and `maxNum`
- `suburbs.bin` (`16 B/record`) — locality, city/state, territorial authority, and optional `u16 primaryPostcode` hint
- `strings.bin` — deduplicated UTF-8 string pool (preserving LINZ macrons & Title-Cased G-NAF display names)
- `numbers.bin` (`12 B/record`) — contiguous per-corridor records (`u16 num`, `u16 unit`, `u16 postcode`, `u8 suffix`, `u8 geocodeMeta`, `i16 dx`, `i16 dy`)
- `{nz,au}-addresses.parquet` *(optional)* — Zstd-compressed analytics-ready Parquet (`rowGroupSize: 100,000` for remote HTTP 206 Range / `hyparquet` pruning; AU includes 100% ABS `mb_2026_code`; reused directly for binary packing when `--parquet-out` is set)
- `manifest.json` — schema `4.0`, `country`, `source`, `license`, `artifact_prefix`, `street_type_map`, `geocode_type_map`, and per-file SHA-256 checksums
- `LINZ_ATTRIBUTION.txt` / `GNAF_ATTRIBUTION.txt` — mandatory source attribution & license notice

## Licensing

- **Code:** MIT License
- **NZ Data:** Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0.
- **AU Data:** Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement.
