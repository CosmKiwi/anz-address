import { isValidWgs84 } from "@cosmkiwi/nz-address";
import { buildDatasetConfigs, resolveDatasetForPath } from "./datasets.js";
import { renderDemoHtml } from "./demo-html.js";
import type { Env } from "./env.js";
import { decodeIconPng } from "./icons.js";
import { LLMS_TXT } from "./llms-text.js";
import { handleMcpRequest } from "./mcp.js";
import {
  edgeReverseGeocode,
  edgeReverseGeocodeAnz,
  edgeSearch,
  edgeSearchAnz,
  getIsolateIndex,
} from "./r2-engine.js";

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
    : fileName === "manifest.json" || fileName.endsWith(".parquet")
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
    const configs = buildDatasetConfigs(env);
    const { dataset, subPath, needsTrailingSlashRedirect } =
      resolveDatasetForPath(url.pathname, env);
    const { basePath, r2Prefix: prefix } = dataset;
    const isAnz = dataset.country === "ANZ";

    if (needsTrailingSlashRedirect) {
      return Response.redirect(`${url.origin}${basePath}/`, 301);
    }

    // 1. Reference & live benchmark page
    if (subPath === "/" || subPath === "/index.html") {
      return new Response(renderDemoHtml(dataset), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        },
      });
    }

    // 1b. Country-specific PNG icon (favicon + header logo)
    if (subPath === "/icon.png") {
      return withCors(
        new Response(decodeIconPng(dataset.country).buffer as ArrayBuffer, {
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "public, max-age=86400",
          },
        }),
      );
    }

    // 1c. Machine-readable LLM docs (/llms.txt & /llms-full.txt)
    if (subPath === "/llms.txt") {
      return withCors(
        new Response(LLMS_TXT, {
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        }),
      );
    }
    if (subPath === "/llms-full.txt") {
      return withCors(
        new Response(null, {
          status: 302,
          headers: {
            Location: "https://cosmkiwi.github.io/anz-address/llms-full.txt",
          },
        }),
      );
    }

    // 2. Standalone Web Component browser bundle (shared across country routes)
    if (subPath === "/nz-address-search.bundle.js") {
      const key = dataset.bundlePrefix
        ? `${dataset.bundlePrefix}/nz-address-search.bundle.js`
        : "nz-address-search.bundle.js";
      return serveR2File(request, env, key, "nz-address-search.bundle.js");
    }

    // 3. Static binary index mirror with HTTP 206 Range support
    // Supports both flat (/data/:file) and immutable versioned (/data/:version/:file) paths.
    if (subPath.startsWith("/data/")) {
      const rest = subPath.slice("/data/".length);
      const parts = rest.split("/").filter(Boolean);
      if (parts.length === 1 && dataset.allowedDataFiles.has(parts[0])) {
        const fileName = parts[0];
        // Resolve the latest Parquet alias atomically through the active manifest snapshot
        // so binary and Parquet artifacts always belong to the exact same release (404 if missing).
        if (fileName === dataset.parquetFile) {
          try {
            const { state } = await getIsolateIndex(env.ADDRESS_BUCKET, prefix);
            const r2Key = state.artifactPrefix
              ? `${state.artifactPrefix}/${fileName}`
              : fileName;
            return serveR2File(request, env, r2Key, fileName, false);
          } catch (err) {
            console.error(
              `[${dataset.country}] /data/${fileName} error:`,
              err,
            );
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
        dataset.allowedDataFiles.has(parts[1])
      ) {
        const [versionSegment, fileName] = parts;
        const r2Key = prefix
          ? `${prefix}/${versionSegment}/${fileName}`
          : `${versionSegment}/${fileName}`;
        return serveR2File(request, env, r2Key, fileName, true);
      }
      return withCors(new Response("Not found", { status: 404 }));
    }

    // 4. Edge REST API: GET /api/search?q=...&limit=8(&bias=nz|au on /anz-address)
    if (subPath === "/api/search" && request.method === "GET") {
      const q = (url.searchParams.get("q") || "").trim();
      const limit = Math.min(
        25,
        Math.max(1, Number.parseInt(url.searchParams.get("limit") || "8", 10)),
      );
      const rawBias = (url.searchParams.get("bias") || "").toUpperCase();
      const bias = rawBias === "NZ" || rawBias === "AU" ? rawBias : undefined;
      if (!q) {
        return withCors(
          Response.json({ error: "Missing query parameter: q" }, { status: 400 }),
        );
      }
      try {
        const result = isAnz
          ? await edgeSearchAnz(
              env.ADDRESS_BUCKET,
              configs.nz.r2Prefix,
              configs.au.r2Prefix,
              q,
              limit,
              bias,
            )
          : await edgeSearch(env.ADDRESS_BUCKET, prefix, q, limit);
        return withCors(Response.json(result));
      } catch (err) {
        console.error(`[${dataset.country}] /api/search error:`, err);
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
        const result = isAnz
          ? await edgeReverseGeocodeAnz(
              env.ADDRESS_BUCKET,
              { prefix: configs.nz.r2Prefix, bbox: configs.nz.bbox },
              { prefix: configs.au.r2Prefix, bbox: configs.au.bbox },
              lat,
              lon,
              limit,
            )
          : await edgeReverseGeocode(
              env.ADDRESS_BUCKET,
              prefix,
              lat,
              lon,
              limit,
              5,
              5000,
              undefined,
              dataset.bbox,
            );
        return withCors(Response.json(result));
      } catch (err) {
        console.error(`[${dataset.country}] /api/reverse error:`, err);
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
        if (isAnz) {
          const [nz, au] = await Promise.all([
            getIsolateIndex(env.ADDRESS_BUCKET, configs.nz.r2Prefix),
            getIsolateIndex(env.ADDRESS_BUCKET, configs.au.r2Prefix),
          ]);
          const nzCount = Number(nz.state.manifest.addresses_count || 0);
          const auCount = Number(au.state.manifest.addresses_count || 0);
          return withCors(
            Response.json({
              ok: true,
              country: "ANZ",
              coldStart: nz.coldStart || au.coldStart,
              initMs: Number(Math.max(nz.initMs, au.initMs).toFixed(2)),
              manifest: {
                version: nz.state.manifest.version,
                country: "ANZ",
                data_version: `${nz.state.manifest.data_version} + ${au.state.manifest.data_version}`,
                artifact_prefix: `${nz.state.manifest.artifact_prefix} / ${au.state.manifest.artifact_prefix}`,
                addresses_count: nzCount + auCount,
                created_at:
                  String(nz.state.manifest.created_at || "") >=
                  String(au.state.manifest.created_at || "")
                    ? nz.state.manifest.created_at
                    : au.state.manifest.created_at,
              },
              datasets: {
                nz: nz.state.manifest,
                au: au.state.manifest,
              },
            }),
          );
        }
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
        console.error(`[${dataset.country}] /api/health error:`, err);
        return withCors(
          Response.json(
            { ok: false, error: "Index unavailable" },
            { status: 500 },
          ),
        );
      }
    }

    // 7. MCP Streamable HTTP JSON-RPC endpoint
    if (subPath === "/mcp" && request.method === "POST") {
      const res = await handleMcpRequest(
        request,
        env.ADDRESS_BUCKET,
        dataset,
        configs,
      );
      return withCors(res);
    }

    return withCors(new Response("Not found", { status: 404 }));
  },
};
