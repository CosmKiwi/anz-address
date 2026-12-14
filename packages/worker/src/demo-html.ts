export function renderDemoHtml(basePath: string): string {
  const cleanBase = basePath.replace(/\/$/, "");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%232563eb'/%3E%3Cpath d='M16 6a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z' fill='%23fff'/%3E%3C/svg%3E" />
    <title>NZ Address — Local-First, Edge &amp; MCP | cosm.kiwi</title>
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
        <h1>@cosmkiwi/nz-address</h1>
        <p>
          Zero-API-key New Zealand address infrastructure — 2.43M+ LINZ addresses packed into static binary
          files (~2.0 MB street index + <code>numbers.bin</code>) and open Zstd Parquet on Cloudflare R2. Test the
          <strong>Local Client</strong>, <strong>Edge REST API</strong>, <strong>Reverse Geocoder</strong>,
          <strong>MCP Server</strong>, and <strong>Open Parquet Dataset</strong> live below.
        </p>
        <div id="live-meta" class="meta-bar">
          <span class="meta-pill">Loading live dataset metadata...</span>
        </div>
      </header>

      <div class="grid">
        <section class="card">
          <h2>Tier 1: Local Client + HTTP 206 Range</h2>
          <p class="subtitle">
            <code>&lt;nz-address-search&gt;</code> lazy-loads the ~1.9 MB index once, searches locally in &lt;0.5 ms, and Range-fetches ~600 B on select.
          </p>
          <nz-address-search
            id="local-search"
            cdn-url="${cleanBase}/data"
            placeholder="Enter a New Zealand address..."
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
                placeholder="Enter a New Zealand address..."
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
            WGS84 <code>(lat, lon)</code> &rarr; nearest LINZ address points by straight-line Haversine distance in metres.
          </p>
          <div class="row">
            <input id="rev-lat" class="text-input" type="number" step="any" value="-41.290659" aria-label="Latitude" placeholder="Latitude" />
            <input id="rev-lon" class="text-input" type="number" step="any" value="174.78167" aria-label="Longitude" placeholder="Longitude" />
            <button id="rev-go" type="button" class="btn">Lookup</button>
          </div>
          <div class="presets">
            <button type="button" class="btn-ghost" data-lat="-41.290659" data-lon="174.78167">Te Papa</button>
            <button type="button" class="btn-ghost" data-lat="-41.2784" data-lon="174.7767">Parliament</button>
            <button type="button" class="btn-ghost" data-lat="-36.84846" data-lon="174.76219">Sky Tower</button>
            <button type="button" class="btn-ghost" data-lat="-33.8688" data-lon="151.2093">Sydney (0 R2 reads)</button>
            <button type="button" class="btn-ghost" id="rev-geo">Use my location</button>
          </div>
          <div id="rev-results" class="results"></div>
          <div id="rev-telemetry" class="telemetry">Click Lookup or pick a landmark preset.</div>
        </section>

        <section class="card">
          <h2>MCP Server Tester (<code>POST ${cleanBase}/mcp</code>)</h2>
          <p class="subtitle">
            Live JSON-RPC 2.0 calls against the Worker MCP endpoint (<code>nz_address_search</code>, <code>nz_address_geocode</code>, <code>nz_address_reverse_geocode</code>).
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
          Query all 2.43M+ current LINZ NZ addresses directly over HTTPS with row-group pruning (sorted by
          <code>territorial_authority, suburb_locality, road_name, address_number</code>) — zero LINZ API key required.
        </p>
        <div id="parquet-meta" class="telemetry">Loading Parquet size, SHA-256 &amp; freshness metadata from /api/health...</div>
        <pre><code># Fixed latest Parquet URL (atomically pinned to active manifest.json)
https://cosm.kiwi${cleanBase}/data/nz-addresses.parquet

# Freshness &amp; integrity metadata (data_version, created_at, artifact_prefix, sha256, bytes)
https://cosm.kiwi${cleanBase}/data/manifest.json

# @cosmkiwi/bun-polars (remote HTTP Range scan)
using lf = LazyFrame.scanParquet("https://cosm.kiwi${cleanBase}/data/nz-addresses.parquet");
using df = lf.sql("SELECT COUNT(*) FROM self WHERE territorial_authority = 'Wellington City'").collect();

# DuckDB
SELECT COUNT(*) FROM read_parquet('https://cosm.kiwi${cleanBase}/data/nz-addresses.parquet')
WHERE territorial_authority = 'Wellington City';

# Python Polars
pl.scan_parquet("https://cosm.kiwi${cleanBase}/data/nz-addresses.parquet") \\
  .filter(pl.col("territorial_authority") == "Wellington City").collect()</code></pre>
      </section>

      <section class="card">
        <h2>Endpoints &amp; Integration</h2>
        <pre><code># Static binary R2 mirror (CORS + HTTP 206 Range + immutable versioned prefixes)
https://cosm.kiwi${cleanBase}/data/manifest.json
https://cosm.kiwi${cleanBase}/data/nz-addresses.parquet

# Edge REST API (forward &amp; reverse geocode)
curl "https://cosm.kiwi${cleanBase}/api/search?q=55+Cable+Street+Wellington"
curl "https://cosm.kiwi${cleanBase}/api/reverse?lat=-41.290659&amp;lon=174.78167"

# MCP Server (JSON-RPC 2.0: nz_address_search, nz_address_geocode, nz_address_reverse_geocode)
POST https://cosm.kiwi${cleanBase}/mcp</code></pre>
      </section>

      <footer>
        Code: MIT License &middot; Address Data: LINZ Data Service (NZ Addresses, Layer 123113), CC BY 4.0 Crown Copyright.
      </footer>
    </main>

    <script type="module" src="${cleanBase}/nz-address-search.bundle.js"></script>
    <script type="module">
      const BASE = "${cleanBase}";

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
            \`Schema: v\${m.version}\`,
            \`Dataset: \${m.data_version || "LINZ"}\`,
            \`Snapshot: \${m.artifact_prefix || "latest"}\`,
            \`Addresses: \${Number(m.addresses_count || 0).toLocaleString()}\`,
            \`Updated: \${updated}\`,
          ];
          metaBar.innerHTML = pills.map((p) => \`<span class="meta-pill">\${p}</span>\`).join("");

          const pq = m.files?.["nz-addresses.parquet"];
          if (pq) {
            const mb = (pq.bytes / 1024 / 1024).toFixed(2);
            pqMeta.textContent = \`Active Parquet: \${mb} MB (Zstd) | Dataset: \${m.data_version} | Updated: \${m.created_at} | SHA-256: \${pq.sha256.slice(0, 16)}...\`;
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
          revResults.innerHTML = '<div class="item">No NZ addresses within coverage / 5 km radius.</div>';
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
          params: { name: "nz_address_geocode", arguments: { address: "55 Cable St Wellington" } },
        },
        "geocode-fuzzy": {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "nz_address_geocode", arguments: { address: "55 Cabble St Wellington" } },
        },
        "geocode-prefix": {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "nz_address_geocode", arguments: { address: "14 Oriental Parade Wellington" } },
        },
        reverse: {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "nz_address_reverse_geocode", arguments: { lat: -41.290659, lon: 174.78167, limit: 3 } },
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
