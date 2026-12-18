# AGENTS.md — Contributor & Coding-Agent Guide (`@cosmkiwi/anz-address`)

This file is the authoritative entry point for coding agents and contributors working in `CosmKiwi/anz-address`.

## Repository Map

- `packages/core` (`@cosmkiwi/anz-address`): Zero-dependency ESM `v3.0–v4.0` binary reader, HTTP `206` Range client (`AddressSearch`, `NZAddressSearch`, `AUAddressSearch`), query parser, and Haversine reverse geocoder.
- `packages/svelte` (`@cosmkiwi/anz-address-svelte`): Zero-dependency Svelte 5 `<AddressComplete />` component (`mode="local" | "edge"`, `country="anz" | "nz" | "au"`).
- `packages/web-component` (`@cosmkiwi/anz-address-elements`): Shadow DOM Web Components (`<anz-address-search>`, `<nz-address-search>`, `<au-address-search>`) + standalone browser bundle.
- `packages/packer` (`@cosmkiwi/anz-address-pack`): `@cosmkiwi/bun-polars`-powered ETL CLI for NZ LINZ + Stats NZ Meshblock 2026 (`ingest-linz-nz.ts`, `fetch-linz.ts`, `fetch-meshblock-nz.ts`, `wkb.ts`) and AU G-NAF (`ingest-gnaf-au.ts`, `fetch-gnaf.ts`), emitting `v4.0` binary indexes + Zstd Parquet (`rowGroupSize: 100_000`).
- `packages/worker` (`@cosmkiwi/nz-address-worker`): Config-driven multi-country Cloudflare Worker serving `/nz-address/*`, `/au-address/*`, `/anz-address/*` (REST, JSON-RPC 2.0 MCP, static R2 Range mirror, `/llms.txt`, and live demos).
- `packages/wrappers/*`: 7 thin (~15-line) country wrappers (`@cosmkiwi/nz-address{,-svelte,-elements,-pack}` and `@cosmkiwi/au-address{,-svelte,-elements}`) pinning `country="nz"` or `country="au"` and `mode="local"`.
- `scripts/`: Version bump (`bump_version.ts`), docs/LLM generator (`generate-llms-docs.ts`), validation gates (`validate_nz_index.ts`, `validate_au_index.ts`, `measure_coord_error.ts`), R2 uploaders (`upload_r2.ts`, `upload_r2_wrangler.ts`, `upload_bundle_r2.ts`), hardening suite (`test_hardening.ts`), and workspace consistency checks (`workspace_consistency.test.ts`).
- `docs/`: Task-oriented user guides (`client-and-components.md`, `edge-api-and-mcp.md`, `parquet-datasets.md`, `packing-and-self-hosting.md`, and internal `anz-package-design.md`).

## Core Architectural Invariants (Do Not Break)

1. **Zero runtime dependencies in client packages:** `packages/core`, `packages/svelte`, `packages/web-component`, and all `packages/wrappers/*` must have zero third-party runtime dependencies. Wrapper packages must stay thin (~15 lines) with zero duplicated logic.
2. **Default `mode="local"` everywhere:** All client & UI components default to `mode="local"` (lazy-loads on focus, zero backend required). Country wrappers pin `country="nz"` or `country="au"`.
3. **Binary format backwards compatibility (`v3.0–v4.0`):** Readers must negotiate strides explicitly from `manifest.json` (never infer from file sizes) and pass `packages/core/test/compat.test.ts`. Preserve antimeridian longitude normalization (`lon < 0 ? lon + 360 : lon` for NZ Chatham Islands).
4. **Atomic R2 publication contract:** Upload all immutable artifacts under `<prefix>/<artifact_prefix>/...` (`max-age=31536000, immutable`), verify every object exists, and write `<prefix>/manifest.json` (`max-age=300`) **last**. Worker requests pin one `IsolateIndexState` per request.
5. **DataContract validation & mandatory attribution:** Maintain `df.validate()` gates in `validate_nz_index.ts` and `validate_au_index.ts`, and preserve verbatim **LINZ Data Service (CC BY 4.0)**, **Stats NZ Geographic Data Service (CC BY 4.0)**, and **Open G-NAF EULA** (including the mail-sending restriction & Australian Privacy Principles) notices. Never commit personal or private residential addresses in tests, fixtures, or docs — use public landmarks only.
6. **Keep `llms.txt` out of runtime JS bundles:** Ship `llms.txt` only as a static npm tarball file (`packages/core/llms.txt`, `packages/packer/llms.txt`), GitHub Pages artifact (`docs-site/llms.txt`), and Worker `/llms.txt` route — never inflate client/browser bundles with runtime help payloads.
7. **Lockstep workspace versions:** All 11 publishable packages share the exact same version and use `"workspace:^"` for internal `@cosmkiwi/anz-address*` dependencies (enforced by `scripts/workspace_consistency.test.ts`).

## Verification Commands

```bash
bun run build          # Build all 11 publishable packages + SvelteKit example
bun run typecheck      # Typecheck all workspaces + svelte-check
./node_modules/.bin/tsc --noEmit  # Root scripts & tests typecheck
bun test               # Unit, binary compat, packer synthetic, and workspace consistency tests
bun run docs:ts        # Generate TypeDoc API site -> docs-site/
bun run docs:llms      # Generate docs-site/llms.txt, llms-full.txt, packages/*/llms.txt, worker llms-text.ts
bun run validate:index # Validate local search_index/nz + Stats NZ MB2026 DataContract
bun run validate:au    # Validate local search_index/au + G-NAF MB2026 DataContract
bun run test:hardening # Full production-hardening regression suite (9 suites)
```

## Documentation Entry Points

- **Guides:** `docs/client-and-components.md`, `docs/edge-api-and-mcp.md`, `docs/parquet-datasets.md`, `docs/packing-and-self-hosting.md`
- **Architecture & Milestones:** `ARCHITECTURE.md`, `ROADMAP.md`
- **API Reference & LLM Docs:** `https://cosmkiwi.github.io/anz-address/`, `https://cosmkiwi.github.io/anz-address/llms.txt`, `https://cosmkiwi.github.io/anz-address/llms-full.txt`, `https://cosm.kiwi/anz-address/llms.txt`, `packages/core/llms.txt`, `packages/packer/llms.txt`
