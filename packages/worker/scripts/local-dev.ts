/**
 * Local preview server for packages/worker (cosm.kiwi/nz-address) backed by ./search_index/nz/.
 * Run: bun run --filter @cosmkiwi/nz-address-worker dev:local
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Env, R2Bucket, R2Range } from "../src/env.js";
import worker from "../src/index.js";

const ROOT = path.resolve(import.meta.dir, "../../..");
const INDEX_DIR = path.join(ROOT, "search_index/nz");
const BUNDLE_PATH = path.join(
  ROOT,
  "packages/web-component/dist/nz-address-search.bundle.js",
);

function resolveLocalPath(key: string): string {
  const fileName = key.split("/").pop() || "";
  if (fileName === "nz-address-search.bundle.js") return BUNDLE_PATH;
  return path.join(INDEX_DIR, fileName);
}

const localR2Bucket: R2Bucket = {
  async head(key: string) {
    try {
      const st = await fs.stat(resolveLocalPath(key));
      return { key, size: st.size, etag: `"local-${st.mtimeMs}"` };
    } catch {
      return null;
    }
  },
  async get(key: string, options?: { range?: R2Range }) {
    const fp = resolveLocalPath(key);
    try {
      await fs.stat(fp);
    } catch {
      return null;
    }

    let buf: Buffer;
    if (
      options?.range?.offset !== undefined &&
      options?.range?.length !== undefined
    ) {
      buf = Buffer.allocUnsafe(options.range.length);
      const fh = await fs.open(fp, "r");
      try {
        await fh.read(buf, 0, options.range.length, options.range.offset);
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
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(ab));
          controller.close();
        },
      }),
      async arrayBuffer() {
        return ab;
      },
      async text() {
        return new TextDecoder().decode(ab);
      },
      async json<T = unknown>() {
        return JSON.parse(new TextDecoder().decode(ab)) as T;
      },
    };
  },
};

const env: Env = {
  ADDRESS_BUCKET: localR2Bucket,
  BASE_PATH: "/nz-address",
  R2_PREFIX: "v1",
};

const port = Number(process.env.PORT || 8787);

const server = Bun.serve({
  port,
  async fetch(request) {
    const res = await worker.fetch(request, env);
    const headers = new Headers(res.headers);
    headers.set("Cache-Control", "no-store");
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  },
});

console.log(
  `NZ Address Worker local preview running at http://localhost:${server.port}/nz-address/`,
);
