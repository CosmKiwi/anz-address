import { buildDatasetConfigs, type DatasetConfig } from "./datasets.js";

export function renderDemoHtml(datasetOrBasePath: DatasetConfig | string): string {
  const dataset: DatasetConfig =
    typeof datasetOrBasePath === "string"
      ? {
          ...buildDatasetConfigs({}).nz,
          basePath: datasetOrBasePath.replace(/\/$/, ""),
        }
      : datasetOrBasePath;
  const cleanBase = dataset.basePath.replace(/\/$/, "");
  const d = dataset.demo;
  const isAu = dataset.country === "AU";
  const isAnz = dataset.country === "ANZ";
  const otherLink = isAnz
    ? `<a href="/nz-address/" style="color:#2563eb;text-decoration:none;font-weight:600;">NZ Only</a> &middot; <a href="/au-address/" style="color:#2563eb;text-decoration:none;font-weight:600;">AU Only</a>`
    : isAu
      ? `<a href="/nz-address/" style="color:#2563eb;text-decoration:none;font-weight:600;">NZ</a> &middot; <a href="/anz-address/" style="color:#2563eb;text-decoration:none;font-weight:600;">ANZ Combined (&rarr;)</a>`
      : `<a href="/au-address/" style="color:#2563eb;text-decoration:none;font-weight:600;">AU</a> &middot; <a href="/anz-address/" style="color:#2563eb;text-decoration:none;font-weight:600;">ANZ Combined (&rarr;)</a>`;
  const presetButtons = d.presets
    .map(
      (p) =>
        `<button type="button" class="btn-ghost" data-lat="${p.lat}" data-lon="${p.lon}">${p.label}</button>`,
    )
    .join("\n            ");
  const tier1Attrs =
    d.tier1Mode === "edge"
      ? `mode="edge"\n            api-url="${cleanBase}/api"`
      : `cdn-url="${cleanBase}/data"`;
  const parquetSortOrder = isAu
    ? "state, locality, street_name, number_first"
    : "territorial_authority, suburb_locality, road_name, address_number";
  const pqFile = dataset.parquetFile;
  const mcpPrefix = dataset.mcpToolPrefix;
  const curlSearchQuery = encodeURIComponent(d.mcpExactQuery).replace(/%20/g, "+");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%232563eb'/%3E%3Cpath d='M16 6a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z' fill='%23fff'/%3E%3C/svg%3E" />
    <title>${d.title}</title>
    <style>
      :root {
        --bg: #f8fafc;
        --card: #ffffff;
        --border: #e2e8f0;
        --fg: #0f172a;
        --muted: #475569;
        --accent: #2563eb;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--bg);
        color: var(--fg);
        font-family: system-ui, -apple-system, sans-serif;
        line-height: 1.5;
      }
      main {
        max-width: 1020px;
        margin: 2.25rem auto;
        padding: 0 1.25rem 3.5rem;
        display: flex;
        flex-direction: column;
        gap: 1.25rem;
      }
      header h1 {
        margin: 0 0 0.35rem;
        font-size: 1.85rem;
        letter-spacing: -0.025em;
      }
      header p {
        margin: 0;
        color: var(--muted);
        max-width: 78ch;
      }
      .meta-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 0.45rem;
        margin-top: 0.65rem;
        font-size: 0.78rem;
      }
      .meta-pill {
        display: inline-flex;
        align-items: center;
        gap: 0.3rem;
        padding: 0.2rem 0.55rem;
        border-radius: 999px;
        background: #eff6ff;
        border: 1px solid #bfdbfe;
        color: #1e40af;
        font-family: ui-monospace, SFMono-Regular, monospace;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
        gap: 1.25rem;
      }
      .card {
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 1.25rem;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
      }
      .card h2 {
        margin: 0 0 0.25rem;
        font-size: 1.05rem;
      }
      .subtitle {
        margin: 0 0 1rem;
        font-size: 0.85rem;
        color: var(--muted);
      }
      .text-input {
        width: 100%;
        padding: 0.52rem 0.72rem;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        font-size: 0.92rem;
        outline: none;
        background: #fff;
        color: var(--fg);
      }
      .text-input:focus {
        border-color: var(--accent);
        box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
      }
      .row {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        align-items: center;
      }
      .row > .text-input {
        flex: 1;
        min-width: 110px;
      }
      .btn {
        padding: 0.5rem 0.85rem;
        border: 1px solid var(--accent);
        background: var(--accent);
        color: #fff;
        border-radius: 8px;
        font-size: 0.86rem;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
      }
      .btn:hover { opacity: 0.92; }
      .btn-ghost {
        padding: 0.35rem 0.65rem;
        border: 1px solid #cbd5e1;
        background: #f8fafc;
        color: var(--fg);
        border-radius: 6px;
        font-size: 0.8rem;
        cursor: pointer;
      }
      .btn-ghost:hover { background: #eff6ff; border-color: #93c5fd; }
      .presets {
        display: flex;
        flex-wrap: wrap;
        gap: 0.4rem;
        margin-top: 0.6rem;
      }
      .edge-wrap {
        position: relative;
      }
      .edge-input-box {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        width: 100%;
        padding: 0.45rem 0.7rem;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        box-sizing: border-box;
        transition: border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .edge-input-box:focus-within {
        border-color: var(--accent);
        box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15);
      }
      .edge-input-box input {
        flex: 1;
        min-width: 0;
        border: none;
        outline: none;
        background: transparent;
        color: var(--fg);
        font-size: 0.95rem;
        line-height: 1.4;
      }
      .edge-clear {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: none;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font-size: 1.1rem;
        line-height: 1;
        padding: 0 0.15rem;
        opacity: 0.65;
      }
      .edge-clear:hover {
        opacity: 1;
      }
      .edge-clear[hidden] {
        display: none;
      }
      .edge-dropdown {
        position: absolute;
        z-index: 40;
        top: calc(100% + 4px);
        left: 0;
        right: 0;
        max-height: 300px;
        overflow-y: auto;
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.12);
        padding: 0.25rem;
      }
      .edge-dropdown[hidden] {
        display: none;
      }
      .edge-option {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.1rem;
        width: 100%;
        padding: 0.5rem 0.65rem;
        border: none;
        border-radius: 6px;
        background: transparent;
        text-align: left;
        cursor: pointer;
        color: var(--fg);
        font-family: inherit;
        font-size: 0.9rem;
      }
      .edge-option:hover {
        background: #f1f5f9;
      }
      .edge-option small {
        color: var(--muted);
        font-size: 0.8rem;
      }
      .results {
        margin-top: 0.65rem;
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
      }
      .item {
        padding: 0.45rem 0.65rem;
        border: 1px solid var(--border);
        border-radius: 8px;
        background: #f8fafc;
        font-size: 0.88rem;
      }
      .item small {
        display: block;
        color: var(--muted);
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 0.78rem;
      }
      .badge {
        display: inline-block;
        padding: 0.08rem 0.45rem;
        border-radius: 999px;
        font-size: 0.72rem;
        font-weight: 600;
        font-family: ui-monospace, SFMono-Regular, monospace;
        margin-left: 0.4rem;
        vertical-align: middle;
      }
      .badge-ok { background: #dcfce7; color: #166534; }
      .badge-warn { background: #fef3c7; color: #92400e; }
      .telemetry {
        margin-top: 0.85rem;
        padding: 0.6rem 0.75rem;
        border-radius: 8px;
        background: #f8fafc;
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-size: 0.78rem;
        color: #334155;
        white-space: pre-wrap;
        min-height: 2.3rem;
      }
      pre {
        margin: 0.65rem 0 0;
        padding: 0.75rem;
        background: #0f172a;
        color: #e2e8f0;
        border-radius: 8px;
        overflow-x: auto;
        font-size: 0.8rem;
        max-height: 300px;
      }
      code { font-family: ui-monospace, SFMono-Regular, monospace; }
      footer {
        font-size: 0.8rem;
        color: var(--muted);
        text-align: center;
        padding-top: 0.5rem;
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:1rem;flex-wrap:wrap;">
          <h1>${d.heading}</h1>
          <span style="font-size:0.88rem;">${otherLink}</span>
        </div>
        <p>
          ${d.tagline} Test the
          <strong>Web Component</strong>, <strong>Edge REST API</strong>, <strong>Reverse Geocoder</strong>,
          <strong>MCP Server</strong>, and <strong>Open Parquet Dataset</strong> live below.
        </p>
        <div id="live-meta" class="meta-bar">
          <span class="meta-pill">Loading live dataset metadata...</span>
        </div>
      </header>

      <div class="grid">
        <section class="card">
          <h2>${isAnz ? "Tier 1: Web Component (ANZ Edge Mode)" : "Tier 1: Local Client + HTTP 206 Range"}</h2>
          <p class="subtitle">
            ${d.tier1Subtitle}
          </p>
          <nz-address-search
            id="local-search"
            ${tier1Attrs}
            placeholder="${d.placeholder}"
          ></nz-address-search>
          <div id="local-selected" class="telemetry">Select an address to see coordinates &amp; telemetry.</div>
        </section>

        <section class="card">
          <h2>Tier 2: Cloudflare Edge Worker + R2 Range</h2>
          <p class="subtitle">
            0 KB client index download. Queries <code>GET ${cleanBase}/api/search?q=...</code> with authoritative <code>exactMatch</code> semantics.
          </p>
          <div class="edge-wrap" id="edge-wrap">
            <div class="edge-input-box">
              <input
                id="edge-input"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="${d.placeholder}"
              />
              <button id="edge-clear" type="button" class="edge-clear" aria-label="Clear address" hidden>&times;</button>
            </div>
            <div id="edge-dropdown" class="edge-dropdown" role="listbox" hidden></div>
          </div>
          <div id="edge-telemetry" class="telemetry">Type 2+ characters to query the Edge Worker.</div>
        </section>
      </div>

      <div class="grid">
        <section class="card">
          <h2>Reverse Geocoder (<code>GET ${cleanBase}/api/reverse</code>)</h2>
          <p class="subtitle">
            WGS84 <code>(lat, lon)</code> &rarr; nearest ${dataset.mcpSourceLabel} address points by straight-line Haversine distance in metres.
          </p>
          <div class="row">
            <input id="rev-lat" class="text-input" type="number" step="any" value="${d.defaultReverseLat}" aria-label="Latitude" placeholder="Latitude" />
            <input id="rev-lon" class="text-input" type="number" step="any" value="${d.defaultReverseLon}" aria-label="Longitude" placeholder="Longitude" />
            <button id="rev-go" type="button" class="btn">Lookup</button>
          </div>
          <div class="presets">
            ${presetButtons}
            <button type="button" class="btn-ghost" id="rev-geo">Use my location</button>
          </div>
          <div id="rev-results" class="results"></div>
          <div id="rev-telemetry" class="telemetry">Click Lookup or pick a landmark preset.</div>
        </section>

        <section class="card">
          <h2>MCP Server Tester (<code>POST ${cleanBase}/mcp</code>)</h2>
          <p class="subtitle">
            Live JSON-RPC 2.0 calls against the Worker MCP endpoint (<code>${mcpPrefix}_search</code>, <code>${mcpPrefix}_geocode</code>, <code>${mcpPrefix}_reverse_geocode</code>).
          </p>
          <div class="presets" style="margin-top:0; margin-bottom:0.65rem;">
            <button type="button" class="btn-ghost" data-mcp="list">tools/list</button>
            <button type="button" class="btn-ghost" data-mcp="geocode-exact">geocode (exact)</button>
            <button type="button" class="btn-ghost" data-mcp="geocode-fuzzy">geocode (typo)</button>
            <button type="button" class="btn-ghost" data-mcp="geocode-prefix">geocode (prefix)</button>
            <button type="button" class="btn-ghost" data-mcp="reverse">reverse_geocode</button>
          </div>
          <div id="mcp-telemetry" class="telemetry">Pick an MCP call above to inspect the live JSON-RPC response.</div>
          <pre id="mcp-output"><code>// JSON-RPC response will appear here</code></pre>
        </section>
      </div>

      <section class="card">
        <h2>Open Zstd Parquet Dataset (Remote HTTP 206 Range)</h2>
        <p class="subtitle">
          Query all ${dataset.mcpSourceLabel} ${dataset.country} addresses directly over HTTPS with row-group pruning (sorted by
          <code>${parquetSortOrder}</code>) — zero API key required.
        </p>
        <div id="parquet-meta" class="telemetry">Loading Parquet size, SHA-256 &amp; freshness metadata from /api/health...</div>
        <pre><code>${
          isAnz
            ? `# Fixed latest Parquet URLs (NZ LINZ + AU G-NAF)
https://cosm.kiwi/nz-address/data/nz-addresses.parquet
https://cosm.kiwi/au-address/data/au-addresses.parquet

# Freshness &amp; integrity metadata
https://cosm.kiwi/nz-address/data/manifest.json
https://cosm.kiwi/au-address/data/manifest.json

# @cosmkiwi/bun-polars (remote HTTP Range scan across NZ &amp; AU)
using nz = LazyFrame.scanParquet("https://cosm.kiwi/nz-address/data/nz-addresses.parquet");
using au = LazyFrame.scanParquet("https://cosm.kiwi/au-address/data/au-addresses.parquet");`
            : `# Fixed latest Parquet URL (atomically pinned to active manifest.json)
https://cosm.kiwi${cleanBase}/data/${pqFile}

# Freshness &amp; integrity metadata (data_version, created_at, artifact_prefix, sha256, bytes)
https://cosm.kiwi${cleanBase}/data/manifest.json

# @cosmkiwi/bun-polars (remote HTTP Range scan)
using lf = LazyFrame.scanParquet("https://cosm.kiwi${cleanBase}/data/${pqFile}");
using df = lf.sql("SELECT COUNT(*) FROM self WHERE ${d.parquetSampleWhere}").collect();

# DuckDB
SELECT COUNT(*) FROM read_parquet('https://cosm.kiwi${cleanBase}/data/${pqFile}')
WHERE ${d.parquetSampleWhere};

# Python Polars
pl.scan_parquet("https://cosm.kiwi${cleanBase}/data/${pqFile}") \\
  .filter(${isAu ? `pl.col("state") == "NSW"` : `pl.col("territorial_authority") == "Wellington City"`}).collect()`
        }</code></pre>
      </section>

      <section class="card">
        <h2>Endpoints &amp; Integration</h2>
        <pre><code># Static binary R2 mirror (CORS + HTTP 206 Range + immutable versioned prefixes)
https://cosm.kiwi${cleanBase}/data/manifest.json
https://cosm.kiwi${cleanBase}/data/${pqFile}

# Edge REST API (forward &amp; reverse geocode)
curl "https://cosm.kiwi${cleanBase}/api/search?q=${curlSearchQuery}"
curl "https://cosm.kiwi${cleanBase}/api/reverse?lat=${d.defaultReverseLat}&amp;lon=${d.defaultReverseLon}"

# MCP Server (JSON-RPC 2.0: ${mcpPrefix}_search, ${mcpPrefix}_geocode, ${mcpPrefix}_reverse_geocode)
POST https://cosm.kiwi${cleanBase}/mcp</code></pre>
      </section>

      <footer>
        ${d.footerAttribution}
      </footer>
    </main>

    <script type="module" src="${cleanBase}/nz-address-search.bundle.js"></script>
    <script type="module">
      const BASE = "${cleanBase}";
      const PARQUET_FILE = "${pqFile}";
      const COUNTRY_LABEL = "${dataset.country}";

      // --- Live Version & Parquet Freshness Metadata ---
      (async () => {
        const metaBar = document.getElementById("live-meta");
        const pqMeta = document.getElementById("parquet-meta");
        try {
          const res = await fetch(\`\${BASE}/api/health\`);
          const data = await res.json();
          const m = data.manifest;
          if (!res.ok || !m) throw new Error("Unavailable");
          const updated = m.created_at ? m.created_at.slice(0, 10) : "unknown";
          const pills = [
            \`Country: \${m.country || COUNTRY_LABEL}\`,
            \`Schema: v\${m.version}\`,
            \`Dataset: \${m.data_version || "${dataset.mcpSourceLabel}"}\`,
            \`Snapshot: \${m.artifact_prefix || "latest"}\`,
            \`Addresses: \${Number(m.addresses_count || 0).toLocaleString()}\`,
            \`Updated: \${updated}\`,
          ];
          metaBar.innerHTML = pills.map((p) => \`<span class="meta-pill">\${p}</span>\`).join("");

          const pq = m.files?.[PARQUET_FILE];
          if (pq) {
            const mb = (pq.bytes / 1024 / 1024).toFixed(2);
            pqMeta.textContent = \`Active Parquet: \${mb} MB (Zstd) | Dataset: \${m.data_version} | Updated: \${m.created_at} | SHA-256: \${pq.sha256.slice(0, 16)}...\`;
          } else if (data.datasets?.nz && data.datasets?.au) {
            const nzMb = ((data.datasets.nz.files?.["nz-addresses.parquet"]?.bytes || 0) / 1024 / 1024).toFixed(2);
            const auMb = ((data.datasets.au.files?.["au-addresses.parquet"]?.bytes || 0) / 1024 / 1024).toFixed(2);
            pqMeta.textContent = \`NZ Parquet: \${nzMb} MB (\${data.datasets.nz.data_version}) | AU Parquet: \${auMb} MB (\${data.datasets.au.data_version})\`;
          } else {
            pqMeta.textContent = \`Dataset: \${m.data_version} (Parquet not bundled in this snapshot)\`;
          }
        } catch {
          metaBar.innerHTML = '<span class="meta-pill">Metadata unavailable</span>';
          pqMeta.textContent = "Check /data/manifest.json for live freshness metadata.";
        }
      })();

      // --- Tier 1: Local Client ---
      const localEl = document.getElementById("local-search");
      const localOut = document.getElementById("local-selected");
      let lastStage1 = "";
      let lastRange = "";

      localEl.addEventListener("telemetry", (e) => {
        const t = e.detail;
        if (t.stage === "range-fetch") {
          lastRange = t.fromCache
            ? "Range: cache hit (0 B)"
            : \`Range: \${t.byteLength} B in \${t.durationMs.toFixed(2)} ms\`;
        } else if (t.stage === "corridor-search") {
          lastStage1 = \`Stage1: \${t.durationMs.toFixed(2)} ms (\${t.resultCount} corridors)\`;
          localOut.textContent = \`\${lastStage1} | \${lastRange || "no Range yet"}\`;
        }
      });

      localEl.addEventListener("select", (e) => {
        const a = e.detail;
        const stats = [lastStage1, lastRange].filter(Boolean).join(" | ");
        localOut.textContent = \`Selected: \${a.fullAddress}\\nCoords: \${a.lat}, \${a.lon}\${stats ? \`\\n\${stats}\` : ""}\`;
      });

      // --- Tier 2: Edge Worker Search (Dropdown Autocomplete) ---
      const edgeWrap = document.getElementById("edge-wrap");
      const edgeInput = document.getElementById("edge-input");
      const edgeClear = document.getElementById("edge-clear");
      const edgeDropdown = document.getElementById("edge-dropdown");
      const edgeTelemetry = document.getElementById("edge-telemetry");
      let edgeSeq = 0;

      function syncEdgeClear() {
        edgeClear.hidden = !edgeInput.value;
      }

      edgeClear.addEventListener("click", () => {
        if (edgeTimer) clearTimeout(edgeTimer);
        edgeInput.value = "";
        syncEdgeClear();
        edgeDropdown.innerHTML = "";
        closeEdgeDropdown();
        edgeTelemetry.textContent = "Type 2+ characters to query the Edge Worker.";
        edgeInput.focus();
      });

      function formatStreet(c) {
        return c.roadType === "State Highway"
          ? \`State Highway \${c.roadName}\`
          : (c.roadType ? \`\${c.roadName} \${c.roadType}\` : c.roadName);
      }

      function formatLocality(c) {
        if (c.suburb && c.cityOrTa && c.suburb.toLowerCase() !== c.cityOrTa.toLowerCase()) {
          return \`\${c.suburb}, \${c.cityOrTa}\`;
        }
        return c.suburb || c.cityOrTa || "";
      }

      function closeEdgeDropdown() {
        edgeDropdown.hidden = true;
      }

      edgeWrap.addEventListener("focusout", (e) => {
        if (!e.relatedTarget || !edgeWrap.contains(e.relatedTarget)) {
          closeEdgeDropdown();
        }
      });

      async function runEdgeSearch(q) {
        const seq = ++edgeSeq;
        if (q.length < 2) {
          edgeDropdown.innerHTML = "";
          closeEdgeDropdown();
          edgeTelemetry.textContent = "Type 2+ characters to query the Edge Worker.";
          return;
        }

        const t0 = performance.now();
        const res = await fetch(\`\${BASE}/api/search?q=\${encodeURIComponent(q)}&limit=8\`);
        const data = await res.json();
        if (seq !== edgeSeq) return;

        const rtt = (performance.now() - t0).toFixed(1);
        const t = data.telemetry;
        const telemetrySummary = \`RTT: \${rtt} ms | Stage1: \${t.stage1Ms} ms | Stage2: \${t.stage2Ms} ms (\${t.r2RangeBytes} B R2) | exactMatch=\${data.exactMatch} (road=\${data.roadMatchType}, num=\${data.numberMatchType})\`;
        edgeTelemetry.textContent = telemetrySummary;

        // For numbered queries, show ONLY Range-verified LINZ addresses (no phantom corridors).
        // For street-first queries (no numberPart), show matching corridors.
        const options = [];
        let dropdownHeader = "";

        if (data.parsed?.numberPart) {
          if (data.addresses?.length) {
            if (data.isNearestFallback) {
              const street = formatStreet(data.addresses[0].corridor);
              dropdownHeader = \`No exact match for \${data.parsed.numberPart.raw} — nearest on \${street}\`;
            }
            for (const a of data.addresses) {
              options.push({
                kind: "address",
                address: a,
                primary: a.streetAddress,
                secondary: formatLocality(a.corridor),
              });
            }
          } else if (data.parsed.roadQuery.length < 2) {
            edgeDropdown.innerHTML = '<div class="edge-option"><small>Keep typing the street name...</small></div>';
            edgeDropdown.hidden = false;
            return;
          }
        } else if (data.corridors?.length) {
          for (const c of data.corridors) {
            options.push({
              kind: "corridor",
              corridor: c,
              primary: formatStreet(c),
              secondary: \`\${formatLocality(c)} · \${c.leafCount} addresses\`,
            });
          }
        }

        edgeDropdown.innerHTML = "";
        if (options.length === 0) {
          edgeDropdown.innerHTML = '<div class="edge-option"><small>No matching NZ addresses found.</small></div>';
          edgeDropdown.hidden = false;
          return;
        }

        if (dropdownHeader) {
          const hdr = document.createElement("div");
          hdr.style.cssText = "padding:0.4rem 0.65rem 0.25rem;font-size:0.75rem;font-weight:600;text-transform:uppercase;letter-spacing:0.03em;color:#64748b;";
          hdr.textContent = dropdownHeader;
          edgeDropdown.appendChild(hdr);
        }

        options.forEach((opt) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "edge-option";
          btn.setAttribute("role", "option");
          btn.innerHTML = \`<span><strong>\${opt.primary}</strong></span><small>\${opt.secondary}</small>\`;
          btn.addEventListener("mousedown", async (e) => {
            e.preventDefault();
            if (opt.kind === "address") {
              edgeInput.value = opt.address.fullAddress;
              syncEdgeClear();
              closeEdgeDropdown();
              edgeTelemetry.textContent = \`Selected: \${opt.address.fullAddress}\\nCoords: \${opt.address.lat}, \${opt.address.lon}\\nFrom query "\${q}": \${telemetrySummary}\`;
            } else {
              const refined = \`\${formatStreet(opt.corridor)}, \${formatLocality(opt.corridor)}\`.trim();
              edgeInput.value = refined;
              syncEdgeClear();
              await runEdgeSearch(refined);
            }
          });
          edgeDropdown.appendChild(btn);
        });
        edgeDropdown.hidden = false;
      }

      let edgeTimer = null;
      edgeInput.addEventListener("input", () => {
        syncEdgeClear();
        if (edgeTimer) clearTimeout(edgeTimer);
        const q = edgeInput.value.trim();
        edgeTimer = setTimeout(() => runEdgeSearch(q), 80);
      });
      edgeInput.addEventListener("focus", () => {
        if (edgeDropdown.children.length > 0) edgeDropdown.hidden = false;
      });
      edgeInput.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closeEdgeDropdown();
      });

      // --- Reverse Geocode Tester ---
      const revLat = document.getElementById("rev-lat");
      const revLon = document.getElementById("rev-lon");
      const revGo = document.getElementById("rev-go");
      const revResults = document.getElementById("rev-results");
      const revTelemetry = document.getElementById("rev-telemetry");

      async function runReverse() {
        const lat = revLat.value.trim();
        const lon = revLon.value.trim();
        const t0 = performance.now();
        const res = await fetch(\`\${BASE}/api/reverse?lat=\${encodeURIComponent(lat)}&lon=\${encodeURIComponent(lon)}&limit=5\`);
        const data = await res.json();
        const rtt = (performance.now() - t0).toFixed(1);

        if (!res.ok) {
          revTelemetry.textContent = \`HTTP \${res.status}: \${data.error}\`;
          revResults.innerHTML = "";
          return;
        }

        const t = data.telemetry;
        revTelemetry.textContent = \`RTT: \${rtt} ms | Stage1: \${t.stage1Ms} ms | Stage2: \${t.stage2Ms} ms (\${t.r2RangeBytes} B R2, \${t.corridorsProbed} corridors)\${data.outOfCoverage ? " | outOfCoverage=true" : ""}\`;

        if (data.matches?.length) {
          revResults.innerHTML = data.matches
            .map((m) => \`<div class="item"><strong>\${m.address.fullAddress}</strong><span class="badge badge-ok">\${m.distanceMeters} m</span><small>\${m.address.lat}, \${m.address.lon}</small></div>\`)
            .join("");
        } else {
          revResults.innerHTML = \`<div class="item">No \${COUNTRY_LABEL} addresses within coverage / 5 km radius.</div>\`;
        }
      }

      revGo.addEventListener("click", runReverse);
      document.querySelectorAll("[data-lat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          revLat.value = btn.getAttribute("data-lat");
          revLon.value = btn.getAttribute("data-lon");
          runReverse();
        });
      });
      const revGeoBtn = document.getElementById("rev-geo");
      revGeoBtn.addEventListener("click", () => {
        if (!navigator.geolocation) {
          revTelemetry.textContent = "Geolocation not supported in this browser.";
          return;
        }
        revGeoBtn.disabled = true;
        revTelemetry.textContent = "Requesting browser location...";
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            revGeoBtn.disabled = false;
            revLat.value = pos.coords.latitude.toFixed(6);
            revLon.value = pos.coords.longitude.toFixed(6);
            runReverse();
          },
          (err) => {
            revGeoBtn.disabled = false;
            revTelemetry.textContent = \`Geolocation error: \${err.message || "unavailable"}\`;
          },
          { enableHighAccuracy: true, timeout: 15000 },
        );
      });

      // --- MCP Tester ---
      const mcpTelemetry = document.getElementById("mcp-telemetry");
      const mcpOutput = document.getElementById("mcp-output");

      const MCP_PRESETS = {
        list: { jsonrpc: "2.0", id: 1, method: "tools/list" },
        "geocode-exact": {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "${mcpPrefix}_geocode", arguments: { address: "${d.mcpExactQuery}" } },
        },
        "geocode-fuzzy": {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "${mcpPrefix}_geocode", arguments: { address: "${d.mcpTypoQuery}" } },
        },
        "geocode-prefix": {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "${mcpPrefix}_geocode", arguments: { address: "${d.mcpPrefixQuery}" } },
        },
        reverse: {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "${mcpPrefix}_reverse_geocode", arguments: { lat: ${d.defaultReverseLat}, lon: ${d.defaultReverseLon}, limit: 3 } },
        },
      };

      document.querySelectorAll("[data-mcp]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const key = btn.getAttribute("data-mcp");
          const payload = MCP_PRESETS[key];
          const t0 = performance.now();
          const res = await fetch(\`\${BASE}/mcp\`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          const rtt = (performance.now() - t0).toFixed(1);
          const sc = data.result?.structuredContent;
          const summary = sc && "exactMatch" in sc
            ? \` | exactMatch=\${sc.exactMatch} (road=\${sc.roadMatchType}, num=\${sc.numberMatchType})\`
            : "";
          mcpTelemetry.textContent = \`POST \${BASE}/mcp (\${payload.method}\${payload.params?.name ? " → " + payload.params.name : ""}) | HTTP \${res.status} in \${rtt} ms\${summary}\`;
          mcpOutput.textContent = JSON.stringify(data, null, 2);
        });
      });
    </script>
  </body>
</html>`;
}
