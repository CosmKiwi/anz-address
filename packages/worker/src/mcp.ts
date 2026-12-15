import { isValidWgs84 } from "@cosmkiwi/nz-address";
import { buildDatasetConfigs, type DatasetConfig } from "./datasets.js";
import type { R2Bucket } from "./env.js";
import {
  edgeReverseGeocode,
  edgeReverseGeocodeAnz,
  edgeSearch,
  edgeSearchAnz,
} from "./r2-engine.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function buildMcpTools(dataset: DatasetConfig) {
  const p = dataset.mcpToolPrefix;
  const country = dataset.mcpCountryLabel;
  const source = dataset.mcpSourceLabel;
  const biasProp =
    dataset.country === "ANZ"
      ? {
          bias: {
            type: "string",
            enum: ["NZ", "AU"],
            description:
              "Optional country tie-breaker bias when both NZ and AU match equally.",
          },
        }
      : {};
  return [
    {
      name: `${p}_search`,
      description: `Search ${country} street corridors and addresses (${source}) using static binary indexes and R2 byte-range reads.`,
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: `Partial or full ${country} address or street name.`,
          },
          limit: {
            type: "number",
            description:
              "Maximum number of results to return (default 8, max 25).",
          },
          ...biasProp,
        },
        required: ["query"],
      },
    },
    {
      name: `${p}_geocode`,
      description: `Geocode a ${country} street address to ${source} WGS84 coordinates. Check exactMatch (true only when both road and requested house/unit number matched verbatim) before auto-accepting; prefix, nearest, and fuzzy matches are suggestions.`,
      inputSchema: {
        type: "object",
        properties: {
          address: {
            type: "string",
            description: `Full or partial ${country} street address including house or unit number.`,
          },
          ...biasProp,
        },
        required: ["address"],
      },
    },
    {
      name: `${p}_reverse_geocode`,
      description: `Reverse geocode a WGS84 (lat, lon) coordinate to the nearest ${country} ${source} street address(es) with distance in metres.`,
      inputSchema: {
        type: "object",
        properties: {
          lat: {
            type: "number",
            description: `WGS84 latitude (e.g. ${dataset.mcpExampleLat}).`,
          },
          lon: {
            type: "number",
            description: `WGS84 longitude (e.g. ${dataset.mcpExampleLon}).`,
          },
          limit: {
            type: "number",
            description:
              "Maximum number of nearest addresses to return (default 5, max 25).",
          },
        },
        required: ["lat", "lon"],
      },
    },
  ];
}

function jsonRpcResult(
  id: string | number | null | undefined,
  result: unknown,
) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function jsonRpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

const MAX_MCP_BODY_BYTES = 16_384;

export async function handleMcpRequest(
  request: Request,
  bucket: R2Bucket,
  datasetOrPrefix: DatasetConfig | string,
  allDatasets?: Record<"nz" | "au" | "anz", DatasetConfig>,
): Promise<Response> {
  const configs = allDatasets ?? buildDatasetConfigs({});
  const dataset: DatasetConfig =
    typeof datasetOrPrefix === "string"
      ? { ...configs.nz, r2Prefix: datasetOrPrefix }
      : datasetOrPrefix;
  const prefix = dataset.r2Prefix;
  const toolPrefix = dataset.mcpToolPrefix;
  const isAnz = dataset.country === "ANZ";

  const contentLength = Number.parseInt(
    request.headers.get("content-length") || "",
    10,
  );
  if (Number.isFinite(contentLength) && contentLength > MAX_MCP_BODY_BYTES) {
    return Response.json(
      jsonRpcError(null, -32600, "Request body exceeds 16 KB limit"),
      { status: 413 },
    );
  }

  let body: JsonRpcRequest;
  try {
    const rawText = await request.text();
    if (rawText.length > MAX_MCP_BODY_BYTES) {
      return Response.json(
        jsonRpcError(null, -32600, "Request body exceeds 16 KB limit"),
        { status: 413 },
      );
    }
    body = JSON.parse(rawText) as JsonRpcRequest;
  } catch {
    return Response.json(jsonRpcError(null, -32700, "Parse error"), {
      status: 400,
    });
  }

  const { id, method, params } = body;

  if (method === "initialize") {
    return Response.json(
      jsonRpcResult(id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: {
          name: dataset.mcpServerName,
          version: "0.3.1",
        },
      }),
    );
  }

  if (method === "notifications/initialized") {
    return new Response(null, { status: 202 });
  }

  if (method === "tools/list") {
    return Response.json(
      jsonRpcResult(id, { tools: buildMcpTools(dataset) }),
    );
  }

  if (method === "tools/call") {
    const toolName = String(params?.name || "");
    const args = (params?.arguments || {}) as Record<string, unknown>;

    if (toolName === `${toolPrefix}_search`) {
      const query = String(args.query || "").trim();
      const limit = Math.min(25, Math.max(1, Number(args.limit) || 8));
      const rawBias = typeof args.bias === "string" ? args.bias.toUpperCase() : "";
      const bias = rawBias === "NZ" || rawBias === "AU" ? rawBias : undefined;
      if (!query) {
        return Response.json(
          jsonRpcError(id, -32602, "Missing required argument: query"),
          { status: 400 },
        );
      }

      const res = isAnz
        ? await edgeSearchAnz(
            bucket,
            configs.nz.r2Prefix,
            configs.au.r2Prefix,
            query,
            limit,
            bias,
          )
        : await edgeSearch(bucket, prefix, query, limit);
      return Response.json(
        jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          structuredContent: res,
        }),
      );
    }

    if (toolName === `${toolPrefix}_geocode`) {
      const address = String(args.address || "").trim();
      const rawBias = typeof args.bias === "string" ? args.bias.toUpperCase() : "";
      const bias = rawBias === "NZ" || rawBias === "AU" ? rawBias : undefined;
      if (!address) {
        return Response.json(
          jsonRpcError(id, -32602, "Missing required argument: address"),
          { status: 400 },
        );
      }

      const res = isAnz
        ? await edgeSearchAnz(
            bucket,
            configs.nz.r2Prefix,
            configs.au.r2Prefix,
            address,
            5,
            bias,
          )
        : await edgeSearch(bucket, prefix, address, 5);
      const best = res.addresses[0] ?? null;
      const payload = {
        found: best !== null,
        exactMatch: res.exactMatch,
        roadMatchType: res.roadMatchType,
        numberMatchType: res.numberMatchType,
        match: best,
        alternatives: res.addresses.slice(1),
        isNearestFallback: res.isNearestFallback,
        telemetry: res.telemetry,
      };

      return Response.json(
        jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          structuredContent: payload,
        }),
      );
    }

    if (toolName === `${toolPrefix}_reverse_geocode`) {
      if (!isValidWgs84(args.lat, args.lon)) {
        return Response.json(
          jsonRpcError(
            id,
            -32602,
            "Invalid or missing WGS84 numeric arguments: lat (-90..90), lon (-180..180)",
          ),
          { status: 400 },
        );
      }
      const lat = args.lat as number;
      const lon = args.lon as number;
      const limit = Math.min(25, Math.max(1, Number(args.limit) || 5));

      const res = isAnz
        ? await edgeReverseGeocodeAnz(
            bucket,
            { prefix: configs.nz.r2Prefix, bbox: configs.nz.bbox },
            { prefix: configs.au.r2Prefix, bbox: configs.au.bbox },
            lat,
            lon,
            limit,
          )
        : await edgeReverseGeocode(
            bucket,
            prefix,
            lat,
            lon,
            limit,
            5,
            5000,
            undefined,
            dataset.bbox,
          );
      return Response.json(
        jsonRpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
          structuredContent: res,
        }),
      );
    }

    return Response.json(
      jsonRpcError(id, -32601, `Unknown tool: ${toolName}`),
      { status: 404 },
    );
  }

  return Response.json(
    jsonRpcError(id, -32601, `Method not found: ${String(method)}`),
    { status: 404 },
  );
}
