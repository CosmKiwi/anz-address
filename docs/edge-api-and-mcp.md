# Edge REST API & MCP Server

One config-driven Cloudflare Worker (`packages/worker`) serves all three live routes over Cloudflare R2 with atomic snapshot pinning and `0 KB` client index downloads:

- **Combined Trans-Tasman:** `https://cosm.kiwi/anz-address/`
- **New Zealand:** `https://cosm.kiwi/nz-address/`
- **Australia:** `https://cosm.kiwi/au-address/`

## REST Endpoints

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/search?q=...&limit=5&bias=nz\|au` | `GET` | Forward street & house-number search + geocoding (`bias` applies on `/anz-address`) |
| `/api/reverse?lat=...&lon=...&limit=3` | `GET` | Haversine reverse geocoding (`outOfCoverage: true` with 0 R2 reads outside bounds) |
| `/api/health` | `GET` | Active dataset version, snapshot `artifactPrefix`, address count, and isolate warm state |
| `/mcp` | `POST` | JSON-RPC 2.0 Model Context Protocol endpoint |
| `/llms.txt` | `GET` | Concise agent integration guide (`text/markdown`) |
| `/data/manifest.json` | `GET` | Short-cached (`max-age=300`) snapshot metadata & SHA-256 checksums |
| `/data/{nz,au}-addresses.parquet` | `GET` / `HEAD` | Atomic latest Parquet alias with CORS + HTTP `206` Range support |

### Forward Search & Match Semantics

```bash
curl "https://cosm.kiwi/anz-address/api/search?q=100+George+Street+The+Rocks&bias=au"
```

Every `/api/search` response reports explicit match quality so callers and AI agents never mistake a fuzzy suggestion for an authoritative exact hit:

- **`exactMatch` (`boolean`):** `true` only when both `roadMatchType === "exact"` and `numberMatchType === "exact"`.
- **`roadMatchType`:** `"exact" | "normalized" | "prefix" | "fuzzy"`.
- **`numberMatchType`:** `"exact" | "prefix" | "nearest" | "none"`.
- **`geocodeType` / `geocodeReliability`:** G-NAF `GEOCODE_TYPE_CODE` (`PC`, `BC`, `FCS`, `UC`, `LOC`, etc.) on AU; `null` on NZ until inferred placement lands in `v0.5.0`.

### Reverse Geocoding

```bash
curl "https://cosm.kiwi/anz-address/api/reverse?lat=-41.290659&lon=174.781671&limit=3"
```

On `/anz-address/api/reverse`, coordinates are automatically routed to the NZ or AU index by country bounding box. Offshore coordinates outside both boxes return `matches: []`, `outOfCoverage: true` with `0` R2 reads.

## Model Context Protocol (`POST /mcp`)

Each country route exposes three JSON-RPC 2.0 tools prefixed by country (`anz_address_*`, `nz_address_*`, `au_address_*`):

- `{prefix}_search` — Search street/address candidates with match classification.
- `{prefix}_geocode` — Resolve a single address string to WGS84 coordinates, postcode (AU), and match quality.
- `{prefix}_reverse_geocode` — Find nearest authoritative addresses to a `(lat, lon)` coordinate.

```bash
curl -X POST https://cosm.kiwi/anz-address/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "anz_address_geocode",
      "arguments": { "query": "55 Cable Street Wellington" }
    }
  }'
```

## Fair Use, Privacy & Self-Hosting

- The public `cosm.kiwi/{anz,nz,au}-address/` endpoints are provided free on a **best-effort, fair-use basis** with no commercial SLA.
- For production, high-volume, or privacy-sensitive workloads, deploy `packages/worker` to your own Cloudflare account backed by your own R2 bucket (see [Packing & Self-Hosting](./packing-and-self-hosting.md)).
- Australian G-NAF responses remain subject to the **Open G-NAF EULA** (no mail-sending compilation without secondary verification; comply with the Australian Privacy Principles under the *Privacy Act 1988 (Cth)*).
