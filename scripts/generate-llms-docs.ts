/**
 * Single-source LLM & Agent documentation generator for `@cosmkiwi/anz-address`.
 *
 * Generates:
 *  - `docs-site/guides/*.md` (copies of the 4 task-oriented guides in `docs/`)
 *  - `docs-site/llms.txt` (concise AX-focused index, gotchas, and canonical recipes)
 *  - `docs-site/llms-full.txt` (README + all 4 guides + public `.d.ts` declarations)
 *  - `packages/core/llms.txt` & `packages/packer/llms.txt` (static npm tarball docs — zero runtime bundle impact)
 *  - `packages/worker/src/llms-text.ts` (static string exported to Worker `/llms.txt` route)
 *
 * Usage:
 *   bun scripts/generate-llms-docs.ts
 *   RELEASE_VERSION=0.4.4 bun scripts/generate-llms-docs.ts
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const DOCS_SITE = path.join(ROOT, "docs-site");
const GUIDES_OUT = path.join(DOCS_SITE, "guides");

const GUIDE_FILES = [
  "client-and-components.md",
  "edge-api-and-mcp.md",
  "parquet-datasets.md",
  "packing-and-self-hosting.md",
] as const;

function resolveVersion(): string {
  const fromEnv = process.env.RELEASE_VERSION?.trim();
  if (fromEnv) return fromEnv.replace(/^v/, "");
  try {
    const tag = execSync('git describe --tags --match "v[0-9]*" --abbrev=0', {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
    if (/^v\d+\.\d+\.\d+/.test(tag)) return tag.replace(/^v/, "");
  } catch {
    // Fallback to packages/core/package.json when shallow clone has no semver tags
  }
  const corePkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "packages/core/package.json"), "utf8"),
  );
  return String(corePkg.version);
}

function collectDtsFiles(dir: string): { rel: string; content: string }[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".d.ts"))
    .sort();
  return entries.map((f) => ({
    rel: f,
    content: fs.readFileSync(path.join(dir, f), "utf8").trim(),
  }));
}

function buildLlmsTxt(version: string): string {
  return `# @cosmkiwi/anz-address v${version}

> Open, serverless address and geospatial infrastructure for Australia and New Zealand — 18.59M+ authoritative addresses (2.43M+ NZ LINZ + Stats NZ MB2026 and 16.15M+ AU G-NAF + ABS MB2026) served via static v4.0 binary indexes (HTTP 206 Range), Cloudflare Edge REST & MCP endpoints, and open Zstd Parquet exports.

- **Docs Site & API Reference:** https://cosmkiwi.github.io/anz-address/
- **Full Concatenated Reference:** https://cosmkiwi.github.io/anz-address/llms-full.txt
- **Live Endpoints (fair use; self-hostable on R2/S3):**
  - Combined ANZ: https://cosm.kiwi/anz-address/ (\`/api/search\`, \`/api/reverse\`, \`/mcp\`, \`/llms.txt\`)
  - New Zealand: https://cosm.kiwi/nz-address/ (\`/data/manifest.json\`, \`/data/nz-addresses.parquet\`)
  - Australia: https://cosm.kiwi/au-address/ (\`/data/manifest.json\`, \`/data/au-addresses.parquet\`)
- **Source & Architecture:** https://github.com/CosmKiwi/anz-address

---

## Choosing the Right Integration

| Goal | Recommended Surface / Package | Default \`country\` / \`mode\` |
| :--- | :--- | :--- |
| Headless JS/TS client (browser, Bun, Node) | \`@cosmkiwi/anz-address\` (\`AddressSearch\`, \`NZAddressSearch\`, \`AUAddressSearch\`) | \`"anz"\` / local |
| Svelte 5 autocomplete | \`@cosmkiwi/anz-address-svelte\` (\`<AddressComplete />\`) | \`"anz"\` / \`"local"\` |
| Plain HTML / React / Vue / Astro | \`@cosmkiwi/anz-address-elements\` (\`<anz-address-search>\`, \`<nz-address-search>\`, \`<au-address-search>\`) | \`"anz"\` / \`"local"\` |
| Single-country thin wrappers | \`@cosmkiwi/nz-address{,-svelte,-elements,-pack}\` · \`@cosmkiwi/au-address{,-svelte,-elements}\` | \`"nz"\` or \`"au"\` / \`"local"\` |
| Zero-client-download API / AI agents | Edge Worker REST (\`/api/search\`, \`/api/reverse\`) & MCP (\`POST /mcp\`) | Edge (0 KB client) |
| Bulk analytics / spatial joins | Remote Zstd Parquet (\`/data/nz-addresses.parquet\`, \`/data/au-addresses.parquet\`) | HTTP 206 Range |
| Self-hosted binary/Parquet builds | \`@cosmkiwi/anz-address-pack\` (\`bunx @cosmkiwi/anz-address-pack\`) | \`--country nz\\|au\` |

---

## Critical Gotchas

1. **All UI components default to \`mode="local"\`:** Local mode lazy-loads Stage 1 on focus (~2.0 MB NZ, ~11.2 MB AU, ~13.2 MB ANZ). Use \`mode="edge"\` (0 KB client download) for public AU or combined ANZ web forms.
2. **\`apiUrl\` vs \`dataUrl\`:** \`dataUrl\` (alias \`cdnUrl\`) points to static binary/manifest files (\`mode="local"\`). \`apiUrl\` points to the Edge Worker API base **including \`/api\`** (e.g. \`https://cosm.kiwi/anz-address/api\`, without \`/search\`); setting \`apiUrl\` automatically implies \`mode="edge"\`.
3. **Call \`await client.init()\` before searching:** \`AddressSearch\` / \`NZAddressSearch\` / \`AUAddressSearch\` require \`await client.init()\` before \`findCorridors()\`, \`searchSmart()\`, or \`reverseGeocode()\`. Pass \`{ fetch }\` in options for tests or custom storage.
4. **Always inspect \`exactMatch\` & match types:** \`exactMatch: true\` means both \`roadMatchType === "exact"\` and \`numberMatchType === "exact"\`. Never treat \`prefix\` / \`fuzzy\` / \`nearest\` hits as verified exact addresses.
5. **NZ vs AU dataset differences:** LINZ \`layer-123113\` has no NZ postcodes or PO Boxes (\`postcode\` is omitted on NZ); \`nz-addresses.parquet\` includes 100% Stats NZ Meshblock Higher Geographies 2026 (\`mb_2026_code\`, \`sa2_2026_code\`, \`sa2_name\`, etc.). AU G-NAF includes 100% postcodes, \`geocode_type\`, and ABS \`mb_2026_code\`.
6. **Remote Zstd Parquet with \`hyparquet\`:** Pass \`{ compressors }\` from \`hyparquet-compressors\` (Zstd is not built into \`hyparquet\`) and pass \`manifest.files[...].bytes\` as \`byteLength\` to skip an extra \`HEAD\` request.
7. **Self-hosting object storage requirements:** Buckets must serve \`Accept-Ranges: bytes\`, \`206 Partial Content\`, and CORS exposing \`Content-Range\`, \`Content-Length\`, \`Accept-Ranges\`. Keep \`manifest.json\` short-cached (\`max-age=300\`) and versioned prefixes immutable.
8. **Attribution & AU G-NAF EULA:** Retain LINZ Data Service (CC BY 4.0) + Stats NZ Geographic Data Service (CC BY 4.0) attribution for NZ, and Open G-NAF EULA attribution for AU (Open G-NAF must not be used to compile addresses for sending mail without secondary verification, and must comply with the Australian Privacy Principles under the *Privacy Act 1988 (Cth)*).

---

## Canonical Recipes

### 1. Headless Core Client (\`@cosmkiwi/anz-address\`)
\`\`\`ts
import { AddressSearch } from "@cosmkiwi/anz-address";

const client = new AddressSearch({ country: "anz", bias: "nz" });
await client.init();
const { results } = await client.searchSmart("55 Cable Street Wellington", 5);
const rev = await client.reverseGeocode(-33.8612, 151.209, { maxResults: 3 });
\`\`\`

### 2. Svelte 5 & Web Component
\`\`\`svelte
<AddressComplete country="anz" mode="edge" bias="nz" onSelect={(addr) => console.log(addr)} />
\`\`\`
\`\`\`html
<anz-address-search country="anz" mode="edge" bias="au"></anz-address-search>
<script type="module" src="https://cosm.kiwi/nz-address/nz-address-search.bundle.js"></script>
\`\`\`

### 3. MCP Tool Call (\`POST /mcp\`)
\`\`\`bash
curl -X POST https://cosm.kiwi/anz-address/mcp \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"anz_address_geocode","arguments":{"query":"100 George Street The Rocks"}}}'
\`\`\`

### 4. Remote Parquet SQL (\`@cosmkiwi/bun-polars\`)
\`\`\`ts
import { LazyFrame } from "@cosmkiwi/bun-polars";

using nz = LazyFrame.scanParquet("https://cosm.kiwi/nz-address/data/nz-addresses.parquet");
using df = nz.sql("SELECT sa2_name, COUNT(*) AS n FROM self WHERE territorial_authority = 'Wellington City' GROUP BY sa2_name ORDER BY n DESC LIMIT 5").collect();
df.show();
\`\`\`

---

## Guides & References

- [Client SDK, Svelte 5 & Web Components](https://cosmkiwi.github.io/anz-address/guides/client-and-components.md)
- [Edge REST API & MCP Server](https://cosmkiwi.github.io/anz-address/guides/edge-api-and-mcp.md)
- [Open Zstd Parquet Datasets](https://cosmkiwi.github.io/anz-address/guides/parquet-datasets.md)
- [Packing & Self-Hosting](https://cosmkiwi.github.io/anz-address/guides/packing-and-self-hosting.md)
- [Full Concatenated Docs & TypeScript Declarations (\`llms-full.txt\`)](https://cosmkiwi.github.io/anz-address/llms-full.txt)
- [README.md](https://raw.githubusercontent.com/CosmKiwi/anz-address/main/README.md)
- [ARCHITECTURE.md (v4.0 Binary Spec)](https://raw.githubusercontent.com/CosmKiwi/anz-address/main/ARCHITECTURE.md)
- [ROADMAP.md](https://raw.githubusercontent.com/CosmKiwi/anz-address/main/ROADMAP.md)
- [AGENTS.md](https://raw.githubusercontent.com/CosmKiwi/anz-address/main/AGENTS.md)
`;
}

function main() {
  const version = resolveVersion();
  fs.mkdirSync(GUIDES_OUT, { recursive: true });

  // 1. Copy the 4 task-oriented guides into docs-site/guides/
  const guideSections: string[] = [];
  for (const file of GUIDE_FILES) {
    const src = path.join(ROOT, "docs", file);
    const content = fs.readFileSync(src, "utf8").trim();
    fs.writeFileSync(path.join(GUIDES_OUT, file), content + "\n", "utf8");
    guideSections.push(content);
  }

  // 2. Write llms.txt to docs-site/, packages/core/, packages/packer/, and Worker static module
  const llmsTxt = buildLlmsTxt(version);
  fs.writeFileSync(path.join(DOCS_SITE, "llms.txt"), llmsTxt, "utf8");
  fs.writeFileSync(path.join(ROOT, "packages/core/llms.txt"), llmsTxt, "utf8");
  fs.writeFileSync(path.join(ROOT, "packages/packer/llms.txt"), llmsTxt, "utf8");

  const workerLlmsModule = `// Auto-generated by scripts/generate-llms-docs.ts — do not edit manually.\nexport const LLMS_TXT = ${JSON.stringify(llmsTxt)};\n`;
  fs.writeFileSync(
    path.join(ROOT, "packages/worker/src/llms-text.ts"),
    workerLlmsModule,
    "utf8",
  );

  // 3. Build docs-site/llms-full.txt (README + 4 guides + public .d.ts from core & packer)
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8").trim();
  const coreDts = collectDtsFiles(path.join(ROOT, "packages/core/dist"));
  const packerDts = collectDtsFiles(path.join(ROOT, "packages/packer/dist"));

  const dtsBlocks: string[] = [];
  if (coreDts.length > 0) {
    dtsBlocks.push("# Public TypeScript Declarations (`@cosmkiwi/anz-address`)");
    for (const f of coreDts) {
      dtsBlocks.push(`### \`packages/core/dist/${f.rel}\`\n\n\`\`\`ts\n${f.content}\n\`\`\``);
    }
  }
  if (packerDts.length > 0) {
    dtsBlocks.push("# Public TypeScript Declarations (`@cosmkiwi/anz-address-pack`)");
    for (const f of packerDts) {
      dtsBlocks.push(`### \`packages/packer/dist/${f.rel}\`\n\n\`\`\`ts\n${f.content}\n\`\`\``);
    }
  }

  const llmsFull = [
    `# @cosmkiwi/anz-address v${version} — Complete Documentation & Type Reference`,
    readme,
    ...guideSections,
    ...dtsBlocks,
  ].join("\n\n---\n\n") + "\n";

  fs.writeFileSync(path.join(DOCS_SITE, "llms-full.txt"), llmsFull, "utf8");

  console.log(
    `✅ Generated LLM docs for v${version}:\n` +
      `   - docs-site/llms.txt (${(Buffer.byteLength(llmsTxt) / 1024).toFixed(1)} KB)\n` +
      `   - docs-site/llms-full.txt (${(Buffer.byteLength(llmsFull) / 1024).toFixed(1)} KB, ${coreDts.length} core + ${packerDts.length} packer .d.ts)\n` +
      `   - packages/core/llms.txt & packages/packer/llms.txt\n` +
      `   - packages/worker/src/llms-text.ts`,
  );
}

main();
