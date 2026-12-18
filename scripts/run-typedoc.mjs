/**
 * Runs TypeDoc using the workspace's TypeScript 6.x compiler API
 * (`packages/svelte/node_modules/typescript`) so root `typescript@^7.0.2` (tsgo)
 * can remain untouched while TypeDoc 0.28 builds `docs-site/`.
 */
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TS6_PATH = path.join(
  ROOT,
  "packages/svelte/node_modules/typescript/lib/typescript.js",
);
if (!fs.existsSync(TS6_PATH)) {
  console.error(
    `❌ TypeDoc compatibility shim could not find TypeScript 6.x at ${TS6_PATH}.\n` +
      "   TypeDoc 0.28 requires TypeScript 5.x–6.0.x (root uses TypeScript 7.x).",
  );
  process.exit(1);
}
const TS6_URL = pathToFileURL(TS6_PATH).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "typescript") {
      return { url: TS6_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const td = await import("typedoc");
const app = await td.Application.bootstrapWithPlugins({
  options: path.join(ROOT, "typedoc.json"),
});

const project = await app.convert();
if (!project) {
  console.error("❌ TypeDoc failed to convert project.");
  process.exit(1);
}

await app.generateDocs(project, path.join(ROOT, "docs-site"));
console.log("✅ Generated TypeDoc API site -> docs-site/");
