# @cosmkiwi/nz-address-pack

ETL and binary serialization CLI for [`@cosmkiwi/nz-address`](https://www.npmjs.com/package/@cosmkiwi/nz-address), powered by [`@cosmkiwi/bun-polars`](https://github.com/CosmKiwi/bun-polars) (native Rust Polars 2.x via `bun:ffi` with zero row-object materialization). Transforms the LINZ NZ Addresses CSV (`layer-123113`, ~2.43M rows) into five fixed-stride binary files (~1.9 MB street index + 18.5 MB `numbers.bin`), `manifest.json` (with per-file SHA-256 checksums), and `LINZ_ATTRIBUTION.txt`.

> [!IMPORTANT]
> **Runtime requirement (Breaking Change):** Starting with the `@cosmkiwi/bun-polars` integration, `@cosmkiwi/nz-address-pack` requires **Bun `>= 1.2.0`** (`bun:ffi` native Rust Polars bindings) and no longer supports Node.js (`npx`). The client/runtime packages (`@cosmkiwi/nz-address`, `@cosmkiwi/nz-address-svelte`, `@cosmkiwi/nz-address-elements`) remain zero-dependency ESM and work in any browser or JS runtime.

* **Live demo:** https://cosm.kiwi/nz-address/
* **GitHub:** https://github.com/CosmKiwi/nz-address

## Install & Usage

```bash
bunx @cosmkiwi/nz-address-pack \
  --input ./data/linz/nz-addresses.csv \
  --out ./search_index \
  --data-version 2026-12-06-LINZ \
  --artifact-prefix 2026-12-06-LINZ-1
```

Requires **Bun >= 1.2.0** (uses `@cosmkiwi/bun-polars` native `bun:ffi` bindings).

## Output Artifacts

* `road_names.bin` (10 B/record) — sorted NFD-folded road names for `O(log N)` binary search
* `corridors.bin` (16 B/record) — road + street type + suburb corridors with quantized centroid and `maxNum`
* `suburbs.bin` (16 B/record) — locality, city, and territorial authority table
* `strings.bin` — deduplicated UTF-8 string pool preserving official LINZ macrons
* `numbers.bin` (8 B/record) — contiguous per-corridor house/unit records with `int16` ~1 m coordinate deltas
* `manifest.json` — schema `3.2`, counts, street-type map (including `road_name_suffix`), optional `artifact_prefix`, and per-file SHA-256 hashes
* `LINZ_ATTRIBUTION.txt` — CC BY 4.0 attribution notice

## Licensing

* **Code:** MIT License
* **LINZ Data:** CC BY 4.0 (Crown Copyright, Land Information New Zealand)
