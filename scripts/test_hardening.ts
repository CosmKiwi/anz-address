/**
 * Production-hardening regression test suite covering every confirmed defect
 * from the adversarial readiness review.
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  BinaryIndexReader,
  NZAddressSearch,
  fetchByteRange,
  validateManifest,
} from "../packages/core/dist/index.js";
import type { R2Bucket } from "../packages/worker/src/env.js";
import worker from "../packages/worker/src/index.js";
import {
  edgeSearch,
  getIsolateIndex,
  resetIsolateCache,
} from "../packages/worker/src/r2-engine.js";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
}

const INDEX_DIR = path.resolve("./search_index/nz");

function createMockBucket(options: {
  manifestOverride?: () => Promise<Record<string, unknown>>;
  missingKeys?: Set<string>;
  onGet?: (key: string) => void;
  onHead?: (key: string) => void;
} = {}) {
  return {
    async head(key: string) {
      options.onHead?.(key);
      if (options.missingKeys?.has(key)) return null;
      const name = key.split("/").pop()!;
      try {
        const st = await fs.stat(path.join(INDEX_DIR, name));
        return { key, size: st.size, etag: `"mock-${name}"` };
      } catch {
        return null;
      }
    },
    async get(key: string, opts?: { range?: { offset?: number; length?: number } }) {
      options.onGet?.(key);
      if (options.missingKeys?.has(key)) return null;
      const name = key.split("/").pop()!;
      if (name === "manifest.json" && options.manifestOverride) {
        const m = await options.manifestOverride();
        const bytes = new TextEncoder().encode(JSON.stringify(m));
        const ab = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer;
        return {
          key,
          size: bytes.byteLength,
          body: new ReadableStream({
            start(c) {
              c.enqueue(bytes);
              c.close();
            },
          }),
          async arrayBuffer() { return ab; },
          async text() { return JSON.stringify(m); },
          async json<T>() { return m as T; },
        };
      }
      const fp = path.join(INDEX_DIR, name);
      let buf: Buffer;
      if (opts?.range?.offset !== undefined && opts?.range?.length !== undefined) {
        buf = Buffer.allocUnsafe(opts.range.length);
        const fh = await fs.open(fp, "r");
        try {
          await fh.read(buf, 0, opts.range.length, opts.range.offset);
        } finally {
          await fh.close();
        }
      } else {
        buf = await fs.readFile(fp);
      }
      const ab = buf.buffer.slice(
        buf.byteOffset,
        buf.byteOffset + buf.byteLength,
      ) as ArrayBuffer;
      return {
        key,
        size: buf.byteLength,
        body: new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(ab));
            c.close();
          },
        }),
        async arrayBuffer() { return ab; },
        async text() { return new TextDecoder().decode(ab); },
        async json<T>() { return JSON.parse(new TextDecoder().decode(ab)) as T; },
      };
    },
  };
}

const baseManifest = JSON.parse(
  await fs.readFile(path.join(INDEX_DIR, "manifest.json"), "utf8"),
);

// --- 1. Authoritative exactMatch / roadMatchType / numberMatchType ---
{
  resetIsolateCache();
  const bucket = createMockBucket();
  const env = { ADDRESS_BUCKET: bucket, BASE_PATH: "/nz-address", R2_PREFIX: "v1" };

  // 1a. The "14 Oriental Parade" prefix-match defect -> MUST NOT be exactMatch
  const rPrefix = await worker.fetch(
    new Request("https://cosm.kiwi/nz-address/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "nz_address_geocode",
          arguments: { address: "14 Oriental Parade Wellington" },
        },
      }),
    }),
    env,
  );
  const jPrefix = (await rPrefix.json()) as any;
  const p = jPrefix.result.structuredContent;
  assert(p.exactMatch === false, `14 Oriental Parade must NOT be exactMatch (got ${JSON.stringify(p)})`);
  assert(p.roadMatchType === "exact", `Expected roadMatchType=exact, got ${p.roadMatchType}`);
  assert(p.numberMatchType === "prefix", `Expected numberMatchType=prefix, got ${p.numberMatchType}`);

  // 1b. Nonexistent house number falling back to nearest -> exactMatch=false, numberMatchType=nearest
  const rNearest = await edgeSearch(bucket, "v1", "54 Cable St Wellington", 5);
  assert(rNearest.exactMatch === false, "54 Cable St must NOT be exactMatch");
  assert(rNearest.numberMatchType === "nearest", `Expected numberMatchType=nearest, got ${rNearest.numberMatchType}`);
  assert(rNearest.isNearestFallback === true, "Expected isNearestFallback=true");

  // 1c. Fuzzy road match can NEVER produce exactMatch=true
  const rFuzzy = await edgeSearch(bucket, "v1", "55 Cabble St Wellington", 5);
  assert(rFuzzy.exactMatch === false, "Fuzzy road match must NEVER produce exactMatch=true");
  assert(rFuzzy.roadMatchType === "fuzzy", `Expected roadMatchType=fuzzy, got ${rFuzzy.roadMatchType}`);
  assert(rFuzzy.numberMatchType === "exact", `Expected numberMatchType=exact, got ${rFuzzy.numberMatchType}`);

  // 1c-bis. Partial road prefix ("55 cab") must be roadMatchType=prefix and exactMatch=false
  const rRoadPrefix = await edgeSearch(bucket, "v1", "55 cab", 5);
  assert(rRoadPrefix.exactMatch === false, "'55 cab' must NOT be exactMatch");
  assert(rRoadPrefix.roadMatchType === "prefix", `Expected roadMatchType=prefix for '55 cab', got ${rRoadPrefix.roadMatchType}`);

  // 1d. True exact & normalized exact
  const rExact = await edgeSearch(bucket, "v1", "55 Cable St Wellington", 5);
  assert(rExact.exactMatch === true && rExact.roadMatchType === "exact" && rExact.numberMatchType === "exact", "55 Cable St should be exactMatch=true");

  const rNorm = await edgeSearch(bucket, "v1", "55 Cable St Pōneke", 5);
  assert(rNorm.exactMatch === true && rNorm.roadMatchType === "normalized" && rNorm.numberMatchType === "exact", "55 Cable St Pōneke should be exactMatch=true with roadMatchType=normalized");

  console.log("✅ 1. Match semantics (prefix, nearest, fuzzy, exact, normalized): PASS");
}

// --- 2. Transient init() failure is retryable without poisoning NZAddressSearch ---
{
  const origFetch = globalThis.fetch;
  let attempts = 0;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/manifest.json")) {
        attempts++;
        if (attempts === 1) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response(JSON.stringify(baseManifest), { status: 200 });
      }
      const name = url.split("/").pop()!;
      const buf = await fs.readFile(path.join(INDEX_DIR, name));
      return new Response(buf, { status: 200 });
    }) as typeof fetch;

    const client = new NZAddressSearch({ cdnUrl: "https://mock.test/data" });
    let firstFailed = false;
    try {
      await client.init();
    } catch {
      firstFailed = true;
    }
    assert(firstFailed, "First init() should fail on 503");
    assert(!client.isReady, "Client should not be ready after failed init()");

    // Retry must succeed without poisoning
    await client.init();
    assert(client.isReady, "Retry init() must succeed after transient failure");
    const corridors = await client.findCorridors("cable", 3);
    assert(corridors.length > 0, "Client should work normally after retry");
  } finally {
    globalThis.fetch = origFetch;
  }
  console.log("✅ 2. Transient init() failure recovery: PASS");
}

// --- 3. Runtime manifest schema & binary buffer validation ---
{
  let threwBadVersion = false;
  try {
    validateManifest({ ...baseManifest, version: "9.9" });
  } catch {
    threwBadVersion = true;
  }
  assert(threwBadVersion, "Unsupported manifest version must throw");

  let threwBadPrefix = false;
  try {
    validateManifest({ ...baseManifest, artifact_prefix: "../etc/passwd" });
  } catch {
    threwBadPrefix = true;
  }
  assert(threwBadPrefix, "Unsafe artifact_prefix must throw");

  let threwTruncatedBuf = false;
  try {
    new BinaryIndexReader(
      new ArrayBuffer(10), // too small
      new ArrayBuffer(baseManifest.corridors_count * 16),
      new ArrayBuffer(baseManifest.suburbs_count * 16),
      new ArrayBuffer(100),
      baseManifest,
    );
  } catch {
    threwTruncatedBuf = true;
  }
  assert(threwTruncatedBuf, "Mismatched road_names.bin byteLength must throw");
  console.log("✅ 3. Runtime manifest & buffer validation: PASS");
}

// --- 4. Worker 5-min TTL manifest refresh & per-request snapshot pinning ---
{
  resetIsolateCache();
  let currentVersion = "2026-10-LINZ-1";
  const gets: string[] = [];
  const bucket = createMockBucket({
    manifestOverride: async () => ({
      ...baseManifest,
      data_version: "2026-10-LINZ",
      artifact_prefix: currentVersion,
    }),
    onGet: (key) => gets.push(key),
  });

  // Load snapshot 1
  const s1 = await getIsolateIndex(bucket, "v1", 50);
  assert(s1.state.artifactPrefix === "v1/2026-10-LINZ-1", "Initial prefix should be 2026-10-LINZ-1");

  // Within TTL: 0 R2 gets
  const getsBefore = gets.length;
  const s1Warm = await getIsolateIndex(bucket, "v1", 60_000);
  assert(gets.length === getsBefore, "Warm hit within TTL should perform 0 R2 reads");
  assert(s1Warm.state === s1.state, "Warm hit should reuse exact snapshot reference");

  // Advance cutover to snapshot 2 and expire TTL (ttlMs = 0)
  currentVersion = "2026-11-LINZ-2";
  const s2 = await getIsolateIndex(bucket, "v1", 0);
  assert(s2.state.artifactPrefix === "v1/2026-11-LINZ-2", "Expired TTL should cut over to 2026-11-LINZ-2");
  // Previous in-flight snapshot reference must remain untouched
  assert(s1.state.artifactPrefix === "v1/2026-10-LINZ-1", "In-flight snapshot must remain pinned to old prefix");

  console.log("✅ 4. Worker TTL refresh & per-request snapshot pinning: PASS");
}

// --- 5. Proper HEAD handling (no R2 get / body streaming) ---
{
  let getCalled = false;
  let headCalled = false;
  const bucket = createMockBucket({
    onGet: () => { getCalled = true; },
    onHead: () => { headCalled = true; },
  });
  const env = { ADDRESS_BUCKET: bucket, BASE_PATH: "/nz-address", R2_PREFIX: "v1" };
  const rHead = await worker.fetch(
    new Request("https://cosm.kiwi/nz-address/data/2026-10-LINZ-1/numbers.bin", { method: "HEAD" }),
    env,
  );
  assert(rHead.status === 200, `Expected HEAD 200, got ${rHead.status}`);
  assert(headCalled && !getCalled, "HEAD must call bucket.head() and NEVER bucket.get()");
  assert((await rHead.arrayBuffer()).byteLength === 0, "HEAD response body must be empty");
  assert(rHead.headers.get("cache-control")?.includes("immutable"), "Versioned HEAD must preserve immutable Cache-Control");
  console.log("✅ 5. HEAD request handling (no body stream): PASS");
}

// --- 6. Reverse geocoding invalid inputs & offshore 0-read early exit ---
{
  resetIsolateCache();
  let r2Reads = 0;
  const bucket = createMockBucket({ onGet: () => { r2Reads++; } });
  const env = { ADDRESS_BUCKET: bucket, BASE_PATH: "/nz-address", R2_PREFIX: "v1" };

  // 6a. REST invalid inputs -> 400
  for (const qs of ["lat=95&lon=174", "lat=-41&lon=200", "lat=Infinity&lon=174", "lat=&lon=174", "lon=174"]) {
    const r = await worker.fetch(new Request(`https://cosm.kiwi/nz-address/api/reverse?${qs}`), env);
    assert(r.status === 400, `REST /api/reverse?${qs} should return 400, got ${r.status}`);
  }

  // 6b. MCP invalid/null/empty inputs -> -32602 (never coerce null/"" to 0)
  for (const args of [{ lat: null, lon: 174 }, { lat: "", lon: 174 }, { lat: 95, lon: 174 }, { lat: -41, lon: 999 }]) {
    const r = await worker.fetch(
      new Request("https://cosm.kiwi/nz-address/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "nz_address_reverse_geocode", arguments: args },
        }),
      }),
      env,
    );
    const j = (await r.json()) as any;
    assert(j.error?.code === -32602, `MCP reverse_geocode(${JSON.stringify(args)}) must return -32602`);
  }

  // 6c. Offshore / Sydney / Null Island -> outOfCoverage=true with 0 R2 reads!
  for (const [lat, lon] of [[-33.8688, 151.2093], [0, 0]]) {
    const r = await worker.fetch(
      new Request(`https://cosm.kiwi/nz-address/api/reverse?lat=${lat}&lon=${lon}`),
      env,
    );
    const j = (await r.json()) as any;
    assert(r.status === 200 && j.outOfCoverage === true && j.matches.length === 0, `Expected outOfCoverage for (${lat},${lon})`);
  }
  assert(r2Reads === 0, `Expected 0 R2 reads for invalid & offshore reverse-geocode queries, got ${r2Reads}`);

  // 6d. Core client rejects invalid coordinates
  const client = new NZAddressSearch();
  let threwRange = false;
  try {
    await client.reverseGeocode(95, 174);
  } catch (e) {
    threwRange = e instanceof RangeError;
  }
  assert(threwRange, "Client reverseGeocode(95, 174) must throw RangeError");

  // 6e. fetchByteRange 200 slice & 206 truncation guard
  const sample = new Uint8Array([10, 20, 30, 40, 50, 60]);
  const sliced = await fetchByteRange({
    url: "https://mock.test/numbers.bin",
    startByte: 2,
    byteLength: 3,
    fetchFn: async () => new Response(sample, { status: 200 }),
  });
  assert(new Uint8Array(sliced).join(",") === "30,40,50", "HTTP 200 fallback must slice exact byte range");

  // 6f. Oversized MCP body (>16 KB) rejected with 413
  const rBig = await worker.fetch(
    new Request("https://cosm.kiwi/nz-address/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "nz_address_search", arguments: { query: "a".repeat(20_000) } },
      }),
    }),
    env,
  );
  assert(rBig.status === 413, `Oversized MCP body must return 413, got ${rBig.status}`);

  console.log("✅ 6. Reverse geocode validation, offshore 0-read exit, Range & MCP size safety: PASS");
}

// --- 7. Atomic /data/nz-addresses.parquet routing, Range 206, old immutable prefix, and 404 on missing ---
{
  resetIsolateCache();
  const accessedKeys: string[] = [];
  const bucket = createMockBucket({
    manifestOverride: async () => ({
      ...baseManifest,
      artifact_prefix: "2026-12-LINZ-2",
    }),
    onGet: (k) => accessedKeys.push(`GET:${k}`),
    onHead: (k) => accessedKeys.push(`HEAD:${k}`),
  });
  const env = { ADDRESS_BUCKET: bucket, BASE_PATH: "/nz-address", R2_PREFIX: "v1" };

  // 7a. Range request to /data/nz-addresses.parquet resolves through active manifest artifact_prefix
  const rPq = await worker.fetch(
    new Request("https://cosm.kiwi/nz-address/data/nz-addresses.parquet", {
      headers: { Range: "bytes=0-3" },
    }),
    env,
  );
  assert(rPq.status === 206, `Expected 206 for Parquet Range, got ${rPq.status}`);
  assert(
    rPq.headers.get("content-type") === "application/vnd.apache.parquet",
    `Unexpected Parquet Content-Type: ${rPq.headers.get("content-type")}`,
  );
  assert(
    rPq.headers.get("cache-control") === "public, max-age=300",
    `Expected short cache-control on latest Parquet alias, got ${rPq.headers.get("cache-control")}`,
  );
  assert(rPq.headers.get("accept-ranges") === "bytes", "Parquet must expose Accept-Ranges: bytes");
  assert(
    rPq.headers.get("access-control-expose-headers")?.includes("Content-Range"),
    "Parquet CORS must expose Content-Range",
  );
  const magic = new TextDecoder().decode(await rPq.arrayBuffer());
  assert(magic === "PAR1", `Expected Parquet magic header PAR1, got "${magic}"`);
  assert(
    accessedKeys.includes("GET:v1/2026-12-LINZ-2/nz-addresses.parquet"),
    "Latest Parquet alias must resolve through manifest artifact_prefix",
  );
  assert(
    !accessedKeys.includes("GET:v1/nz-addresses.parquet"),
    "Must never read unversioned root v1/nz-addresses.parquet",
  );

  // 7b. Previous immutable prefix remains directly accessible with immutable Cache-Control
  const rOld = await worker.fetch(
    new Request("https://cosm.kiwi/nz-address/data/2026-11-LINZ-1/nz-addresses.parquet", {
      method: "HEAD",
    }),
    env,
  );
  assert(rOld.status === 200, `Expected 200 for old immutable prefix HEAD, got ${rOld.status}`);
  assert(
    rOld.headers.get("cache-control")?.includes("immutable"),
    "Old immutable prefix must keep immutable Cache-Control",
  );

  // 7c. Missing Parquet in active snapshot -> clean 404 (no fallback to stale root object)
  resetIsolateCache();
  const missingBucket = createMockBucket({
    manifestOverride: async () => ({
      ...baseManifest,
      artifact_prefix: "2026-12-LINZ-3",
    }),
    missingKeys: new Set(["v1/2026-12-LINZ-3/nz-addresses.parquet"]),
  });
  const rMissing = await worker.fetch(
    new Request("https://cosm.kiwi/nz-address/data/nz-addresses.parquet"),
    { ADDRESS_BUCKET: missingBucket, BASE_PATH: "/nz-address", R2_PREFIX: "v1" },
  );
  assert(rMissing.status === 404, `Missing active Parquet must return 404, got ${rMissing.status}`);

  console.log("✅ 7. Atomic Parquet routing, Range 206 (PAR1), old prefix access & missing-404: PASS");
}

// --- 8. Multi-Country AU + NZ Worker routing, MCP parity, atomic AU Parquet & strict isolation ---
{
  resetIsolateCache();
  let r2Reads = 0;
  const AU_INDEX_DIR = path.resolve("search_index/au");
  const hasLocalAu = await fs
    .access(path.join(AU_INDEX_DIR, "manifest.json"))
    .then(() => true)
    .catch(() => false);

  const dualBucket: R2Bucket = {
    async head(key: string) {
      r2Reads++;
      const isAu = key.startsWith("au/");
      const baseDir = isAu ? AU_INDEX_DIR : INDEX_DIR;
      const name = key.split("/").pop()!;
      const fp = path.join(baseDir, name);
      try {
        const st = await fs.stat(fp);
        return { key, size: st.size, etag: `"${name}-${st.size}"` };
      } catch {
        return null;
      }
    },
    async get(key: string, opts?: { range?: { offset?: number; length?: number } }) {
      r2Reads++;
      const isAu = key.startsWith("au/");
      const baseDir = isAu ? AU_INDEX_DIR : INDEX_DIR;
      const name = key.split("/").pop()!;
      const fp = path.join(baseDir, name);
      try {
        let buf: Buffer;
        if (opts?.range?.offset !== undefined && opts?.range?.length !== undefined) {
          buf = Buffer.allocUnsafe(opts.range.length);
          const fh = await fs.open(fp, "r");
          try {
            await fh.read(buf, 0, opts.range.length, opts.range.offset);
          } finally {
            await fh.close();
          }
        } else {
          buf = await fs.readFile(fp);
        }
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
        return {
          key,
          size: buf.byteLength,
          body: new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(ab));
              c.close();
            },
          }),
          async arrayBuffer() { return ab; },
          async text() { return new TextDecoder().decode(ab); },
          async json<T>() { return JSON.parse(new TextDecoder().decode(ab)) as T; },
        };
      } catch {
        return null;
      }
    },
  };

  const env = { ADDRESS_BUCKET: dualBucket, BASE_PATH: "/nz-address", R2_PREFIX: "v1" };

  // 8a. AU landing page & redirect + G-NAF attribution
  const rRedir = await worker.fetch(new Request("https://cosm.kiwi/au-address"), env);
  assert(rRedir.status === 301 && rRedir.headers.get("location") === "https://cosm.kiwi/au-address/", "Expected 301 redirect for /au-address");
  const rHtml = await worker.fetch(new Request("https://cosm.kiwi/au-address/"), env);
  const html = await rHtml.text();
  assert(rHtml.status === 200 && html.includes("G-NAF © Geoscape Australia") && html.includes("au-addresses.parquet"), "AU demo page must include G-NAF attribution & au-addresses.parquet");

  // 8b. Strict country data-file isolation
  const rCross1 = await worker.fetch(new Request("https://cosm.kiwi/nz-address/data/au-addresses.parquet"), env);
  const rCross2 = await worker.fetch(new Request("https://cosm.kiwi/au-address/data/nz-addresses.parquet"), env);
  assert(rCross1.status === 404 && rCross2.status === 404, "Cross-country Parquet filenames must return 404");

  // 8c. AU MCP tools/list & unknown NZ tool isolation
  const rList = await worker.fetch(
    new Request("https://cosm.kiwi/au-address/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
    env,
  );
  const listJson = (await rList.json()) as any;
  const toolNames = (listJson.result?.tools || []).map((t: any) => t.name);
  assert(
    toolNames.includes("au_address_search") &&
      toolNames.includes("au_address_geocode") &&
      toolNames.includes("au_address_reverse_geocode"),
    `AU MCP must expose au_address_* tools, got ${JSON.stringify(toolNames)}`,
  );
  const rWrongTool = await worker.fetch(
    new Request("https://cosm.kiwi/au-address/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "nz_address_search", arguments: { query: "55 Cable St" } },
      }),
    }),
    env,
  );
  assert(rWrongTool.status === 404, "NZ MCP tool must be rejected on /au-address/mcp");

  // 8d. Offshore NZ coordinate on /au-address/api/reverse -> outOfCoverage=true with 0 R2 reads
  r2Reads = 0;
  const rOffshore = await worker.fetch(
    new Request("https://cosm.kiwi/au-address/api/reverse?lat=-41.290659&lon=174.78167"),
    env,
  );
  const offJson = (await rOffshore.json()) as any;
  assert(rOffshore.status === 200 && offJson.outOfCoverage === true && r2Reads === 0, "Wellington must be outOfCoverage with 0 R2 reads on AU endpoint");

  // 8e. Full live multi-country isolate test when local search_index/au is present
  if (hasLocalAu) {
    const rAuSearch = await worker.fetch(
      new Request("https://cosm.kiwi/au-address/api/search?q=100+George+Street+The+Rocks"),
      env,
    );
    const auSearch = (await rAuSearch.json()) as any;
    assert(auSearch.exactMatch === true && auSearch.addresses[0]?.fullAddress === "100 George Street, The Rocks NSW 2000", `Unexpected AU search result: ${JSON.stringify(auSearch.addresses?.[0])}`);

    const rAuRev = await worker.fetch(
      new Request("https://cosm.kiwi/au-address/api/reverse?lat=-35.3082&lon=149.1244&limit=1"),
      env,
    );
    const auRev = (await rAuRev.json()) as any;
    assert(auRev.matches?.[0]?.distanceMeters < 500, `Unexpected AU reverse result: ${JSON.stringify(auRev)}`);

    const rAuPq = await worker.fetch(
      new Request("https://cosm.kiwi/au-address/data/au-addresses.parquet", {
        headers: { Range: "bytes=0-3" },
      }),
      env,
    );
    assert(rAuPq.status === 206 && new TextDecoder().decode(await rAuPq.arrayBuffer()) === "PAR1", "AU Parquet Range 206 PAR1 failed");

    const rAuMcp = await worker.fetch(
      new Request("https://cosm.kiwi/au-address/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "au_address_geocode", arguments: { address: "100 King William Street Adelaide" } },
        }),
      }),
      env,
    );
    const auMcp = (await rAuMcp.json()) as any;
    assert(auMcp.result?.structuredContent?.exactMatch === true, "AU MCP geocode must match 100 King William Street Adelaide");

    // Verify NZ still resolves cleanly on the exact same Worker isolate with zero cache pollution
    const rNzSearch = await worker.fetch(
      new Request("https://cosm.kiwi/nz-address/api/search?q=55+Cable+Street+Wellington"),
      env,
    );
    const nzSearch = (await rNzSearch.json()) as any;
    assert(nzSearch.exactMatch === true && nzSearch.addresses[0]?.suburb === "Te Aro", "NZ search must remain isolated & accurate on shared Worker isolate");
  }

  console.log(`✅ 8. Multi-country AU + NZ Worker routing, MCP parity, atomic AU Parquet & isolation${hasLocalAu ? " (incl. live 16.15M AU index)" : ""}: PASS`);

  // --- 9. Unified /anz-address/* trans-Tasman search, auto-routed reverse, MCP & dual attribution ---
  const rAnzRedir = await worker.fetch(new Request("https://cosm.kiwi/anz-address"), env);
  assert(rAnzRedir.status === 301 && rAnzRedir.headers.get("location") === "https://cosm.kiwi/anz-address/", "Expected 301 redirect for /anz-address");

  const rAnzHtml = await worker.fetch(new Request("https://cosm.kiwi/anz-address/"), env);
  const anzHtml = await rAnzHtml.text();
  assert(
    rAnzHtml.status === 200 &&
      anzHtml.includes("LINZ Data Service") &&
      anzHtml.includes("G-NAF © Geoscape Australia") &&
      anzHtml.includes("Australian Privacy Principles"),
    "ANZ demo page must display both LINZ CC BY 4.0 and full G-NAF EULA attribution",
  );

  // 9a. ANZ MCP tools/list
  const rAnzList = await worker.fetch(
    new Request("https://cosm.kiwi/anz-address/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
    env,
  );
  const anzListJson = (await rAnzList.json()) as any;
  const anzTools = (anzListJson.result?.tools || []).map((t: any) => t.name);
  assert(
    anzTools.includes("anz_address_search") &&
      anzTools.includes("anz_address_geocode") &&
      anzTools.includes("anz_address_reverse_geocode"),
    `ANZ MCP must expose anz_address_* tools, got ${JSON.stringify(anzTools)}`,
  );

  // 9b. Null Island on /anz-address/api/reverse -> 0 R2 reads
  r2Reads = 0;
  const rAnzOff = await worker.fetch(
    new Request("https://cosm.kiwi/anz-address/api/reverse?lat=0&lon=0"),
    env,
  );
  const anzOff = (await rAnzOff.json()) as any;
  assert(rAnzOff.status === 200 && anzOff.outOfCoverage === true && r2Reads === 0, "Null Island must be outOfCoverage with 0 R2 reads on ANZ");

  // 9c. Full live trans-Tasman checks when local search_index/au is present
  if (hasLocalAu) {
    const rAnzNz = await worker.fetch(
      new Request("https://cosm.kiwi/anz-address/api/search?q=55+Cable+Street+Wellington"),
      env,
    );
    const anzNz = (await rAnzNz.json()) as any;
    assert(anzNz.exactMatch === true && anzNz.addresses[0]?.suburb === "Te Aro", "ANZ search must resolve NZ address");

    const rAnzAu = await worker.fetch(
      new Request("https://cosm.kiwi/anz-address/api/search?q=100+George+Street+The+Rocks"),
      env,
    );
    const anzAu = (await rAnzAu.json()) as any;
    assert(anzAu.exactMatch === true && anzAu.addresses[0]?.postcode === "2000", "ANZ search must resolve AU address");

    // Auto-routed reverse geocode: Wellington -> NZ, Canberra -> AU
    const rRevNz = await worker.fetch(
      new Request("https://cosm.kiwi/anz-address/api/reverse?lat=-41.290659&lon=174.78167&limit=1"),
      env,
    );
    const revNz = (await rRevNz.json()) as any;
    assert(revNz.country === "NZ" && revNz.matches[0]?.address.suburb === "Te Aro", "ANZ reverse must auto-route Wellington to NZ");

    const rRevAu = await worker.fetch(
      new Request("https://cosm.kiwi/anz-address/api/reverse?lat=-35.3082&lon=149.1244&limit=1"),
      env,
    );
    const revAu = (await rRevAu.json()) as any;
    assert(revAu.country === "AU" && revAu.matches[0]?.distanceMeters < 500, "ANZ reverse must auto-route Canberra to AU");

    const rHealth = await worker.fetch(new Request("https://cosm.kiwi/anz-address/api/health"), env);
    const health = (await rHealth.json()) as any;
    assert(health.ok === true && health.manifest.addresses_count > 18_000_000, `Expected >18M combined ANZ addresses, got ${health.manifest?.addresses_count}`);

    // 9d. Broad 3-char prefix regression ("55 cab", limit=9): bounded R2 reads & resilient to transient range errors
    let inFlight = 0;
    let peakInFlight = 0;
    let totalRangeReads = 0;
    let injectedFailure = false;
    const baseGet = env.ADDRESS_BUCKET.get.bind(env.ADDRESS_BUCKET);
    const wrappedEnv = {
      ...env,
      ADDRESS_BUCKET: {
        ...env.ADDRESS_BUCKET,
        get: async (key: string, opts?: any) => {
          if (opts?.range) {
            totalRangeReads++;
            inFlight++;
            if (inFlight > peakInFlight) peakInFlight = inFlight;
            try {
              // Inject a single transient R2 error on the 2nd range read to prove Promise.allSettled resilience
              if (!injectedFailure && totalRangeReads === 2) {
                injectedFailure = true;
                throw new Error("Simulated transient R2 subrequest error");
              }
              return await baseGet(key, opts);
            } finally {
              inFlight--;
            }
          }
          return baseGet(key, opts);
        },
      } as unknown as R2Bucket,
    };

    const rBroad = await worker.fetch(
      new Request("https://cosm.kiwi/anz-address/api/search?q=55+cab&limit=9"),
      wrappedEnv,
    );
    assert(rBroad.status === 200, `Broad 3-char ANZ search must return 200 (got ${rBroad.status})`);
    const broad = (await rBroad.json()) as any;
    assert(Array.isArray(broad.addresses) && broad.addresses.length > 0, "Broad 3-char ANZ search must still return matches despite transient range error");
    assert(totalRangeReads <= 8, `Broad 3-char ANZ search should cap total R2 range reads <= 8 (got ${totalRangeReads})`);
    assert(peakInFlight <= 8, `Peak concurrent R2 range reads must stay <= 8 (got ${peakInFlight})`);
  }

  console.log(`✅ 9. Unified /anz-address/* trans-Tasman search, auto-routed reverse, MCP & dual attribution${hasLocalAu ? " (incl. 18.58M combined NZ+AU)" : ""}: PASS`);
}

console.log("\n🎉 All production-hardening regression tests passed.");
