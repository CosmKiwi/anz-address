import { isValidWgs84 } from "@cosmkiwi/nz-address";
import { renderDemoHtml } from "./demo-html.js";
import type { Env } from "./env.js";
import { handleMcpRequest } from "./mcp.js";
import { edgeReverseGeocode, edgeSearch, getIsolateIndex } from "./r2-engine.js";

const ALLOWED_DATA_FILES = new Set([
  "road_names.bin",
  "corridors.bin",
  "suburbs.bin",
  "strings.bin",
  "numbers.bin",
  "manifest.json",
  "LINZ_ATTRIBUTION.txt",
  "nz-addresses.parquet",
]);

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range",
  "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function contentTypeFor(fileName: string): string {
  if (fileName.endsWith(".json")) return "application/json; charset=utf-8";
  if (fileName.endsWith(".txt")) return "text/plain; charset=utf-8";
  if (fileName.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (fileName.endsWith(".parquet")) return "application/vnd.apache.parquet";
  return "application/octet-stream";
}

async function serveR2File(
  request: Request,
  env: Env,
  r2Key: string,
  fileName: string,
  immutable = false,
): Promise<Response> {
  const contentType = contentTypeFor(fileName);
  const cacheControl = immutable
    ? "public, max-age=31536000, immutable"
    : fileName === "manifest.json" || fileName === "nz-addresses.parquet"
      ? "public, max-age=300"
      : "public, max-age=86400";

  // Proper HEAD handling without streaming R2 object bodies
  if (request.method === "HEAD") {
    const head = await env.ADDRESS_BUCKET.head(r2Key);
    if (!head) {
      return withCors(new Response(null, { status: 404 }));
    }
    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Content-Length": String(head.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": cacheControl,
    };
    if (head.etag) headers["ETag"] = head.etag;
    return withCors(new Response(null, { status: 200, headers }));
  }

  const rangeHeader = request.headers.get("range");

  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return withCors(new Response("Invalid Range header", { status: 416 }));
    }

    const head = await env.ADDRESS_BUCKET.head(r2Key);
    if (!head) {
      return withCors(new Response("Not found", { status: 404 }));
    }

    const start = Number.parseInt(match[1], 10);
    const end = match[2]
      ? Math.min(Number.parseInt(match[2], 10), head.size - 1)
      : head.size - 1;

    if (start >= head.size || start > end) {
      return withCors(
        new Response("Range Not Satisfiable", {
          status: 416,
          headers: { "Content-Range": `bytes */${head.size}` },
        }),
      );
    }

    const length = end - start + 1;
    const obj = await env.ADDRESS_BUCKET.get(r2Key, {
      range: { offset: start, length },
    });
    if (!obj) {
      return withCors(new Response("Not found", { status: 404 }));
    }

    return withCors(
      new Response(obj.body, {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Range": `bytes ${start}-${end}/${head.size}`,
          "Content-Length": String(length),
          "Accept-Ranges": "bytes",
          "Cache-Control": cacheControl,
        },
      }),
    );
  }

  const obj = await env.ADDRESS_BUCKET.get(r2Key);
  if (!obj) {
    return withCors(new Response("Not found", { status: 404 }));
  }

  return withCors(
    new Response(obj.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(obj.size),
        "Accept-Ranges": "bytes",
        "Cache-Control": cacheControl,
      },
    }),
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const basePath = (env.BASE_PATH ?? "/nz-address").replace(/\/$/, "");
    const prefix = (env.R2_PREFIX ?? "v1").replace(/^\/|\/$/g, "");

    // Normalize subpath under BASE_PATH (e.g. /nz-address/*)
    let subPath = url.pathname;
    if (basePath && subPath === basePath) {
      return Response.redirect(`${url.origin}${basePath}/`, 301);
    }
    if (basePath && subPath.startsWith(`${basePath}/`)) {
      subPath = subPath.slice(basePath.length);
    }

    // 1. Reference & live benchmark page
    if (subPath === "/" || subPath === "/index.html") {
      return new Response(renderDemoHtml(basePath), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        },
      });
    }

    // 2. Standalone Web Component browser bundle (stored in R2 under prefix)
    if (subPath === "/nz-address-search.bundle.js") {
      const key = prefix
        ? `${prefix}/nz-address-search.bundle.js`
        : "nz-address-search.bundle.js";
      return serveR2File(request, env, key, "nz-address-search.bundle.js");
    }

    // 3. Static binary index mirror with HTTP 206 Range support
    // Supports both flat (/data/:file) and immutable versioned (/data/:version/:file) paths.
    if (subPath.startsWith("/data/")) {
      const rest = subPath.slice("/data/".length);
      const parts = rest.split("/").filter(Boolean);
      if (parts.length === 1 && ALLOWED_DATA_FILES.has(parts[0])) {
        const fileName = parts[0];
        // Resolve the latest Parquet alias atomically through the active manifest snapshot
        // so binary and Parquet artifacts always belong to the exact same release (404 if missing).
        if (fileName === "nz-addresses.parquet") {
          try {
            const { state } = await getIsolateIndex(env.ADDRESS_BUCKET, prefix);
            const r2Key = state.artifactPrefix
              ? `${state.artifactPrefix}/${fileName}`
              : fileName;
            return serveR2File(request, env, r2Key, fileName, false);
          } catch (err) {
            console.error("[nz-address] /data/nz-addresses.parquet error:", err);
            return withCors(
              Response.json({ error: "Index unavailable" }, { status: 500 }),
            );
          }
        }
        const r2Key = prefix ? `${prefix}/${fileName}` : fileName;
        return serveR2File(request, env, r2Key, fileName, false);
      }
      if (
        parts.length === 2 &&
        /^[a-zA-Z0-9._-]+$/.test(parts[0]) &&
        ALLOWED_DATA_FILES.has(parts[1])
      ) {
        const [versionSegment, fileName] = parts;
        const r2Key = prefix
          ? `${prefix}/${versionSegment}/${fileName}`
          : `${versionSegment}/${fileName}`;
        return serveR2File(request, env, r2Key, fileName, true);
      }
      return withCors(new Response("Not found", { status: 404 }));
    }

    // 4. Edge REST API: GET /api/search?q=...&limit=8
    if (subPath === "/api/search" && request.method === "GET") {
      const q = (url.searchParams.get("q") || "").trim();
      const limit = Math.min(
        25,
        Math.max(1, Number.parseInt(url.searchParams.get("limit") || "8", 10)),
      );
      if (!q) {
        return withCors(
          Response.json({ error: "Missing query parameter: q" }, { status: 400 }),
        );
      }
      try {
        const result = await edgeSearch(env.ADDRESS_BUCKET, prefix, q, limit);
        return withCors(Response.json(result));
      } catch (err) {
        console.error("[nz-address] /api/search error:", err);
        return withCors(
          Response.json({ error: "Internal search error" }, { status: 500 }),
        );
      }
    }

    // 5. Edge Reverse Geocode API: GET /api/reverse?lat=...&lon=...&limit=5
    if (subPath === "/api/reverse" && request.method === "GET") {
      const latRaw = url.searchParams.get("lat");
      const lonRaw = url.searchParams.get("lon");
      const lat = latRaw !== null && latRaw.trim() !== "" ? Number(latRaw) : NaN;
      const lon = lonRaw !== null && lonRaw.trim() !== "" ? Number(lonRaw) : NaN;
      const limit = Math.min(
        25,
        Math.max(1, Number.parseInt(url.searchParams.get("limit") || "5", 10)),
      );
      if (!isValidWgs84(lat, lon)) {
        return withCors(
          Response.json(
            {
              error:
                "Missing or invalid WGS84 numeric query parameters: lat (-90..90), lon (-180..180)",
            },
            { status: 400 },
          ),
        );
      }
      try {
        const result = await edgeReverseGeocode(
          env.ADDRESS_BUCKET,
          prefix,
          lat,
          lon,
          limit,
        );
        return withCors(Response.json(result));
      } catch (err) {
        console.error("[nz-address] /api/reverse error:", err);
        return withCors(
          Response.json(
            { error: "Internal reverse geocode error" },
            { status: 500 },
          ),
        );
      }
    }

    // 6. Health / dataset version endpoint
    if (subPath === "/api/health" && request.method === "GET") {
      try {
        const { state, coldStart, initMs } = await getIsolateIndex(
          env.ADDRESS_BUCKET,
          prefix,
        );
        return withCors(
          Response.json({
            ok: true,
            coldStart,
            initMs: Number(initMs.toFixed(2)),
            manifest: state.manifest,
          }),
        );
      } catch (err) {
        console.error("[nz-address] /api/health error:", err);
        return withCors(
          Response.json(
            { ok: false, error: "Index unavailable" },
            { status: 500 },
          ),
        );
      }
    }

    // 6. MCP Streamable HTTP JSON-RPC endpoint
    if (subPath === "/mcp" && request.method === "POST") {
      const res = await handleMcpRequest(request, env.ADDRESS_BUCKET, prefix);
      return withCors(res);
    }

    return withCors(new Response("Not found", { status: 404 }));
  },
};
