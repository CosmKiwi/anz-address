import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");

function readJson(relPath: string): any {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), "utf8"));
}

const PARENT_PACKAGES = [
  "packages/core/package.json",
  "packages/svelte/package.json",
  "packages/web-component/package.json",
  "packages/packer/package.json",
];

const WRAPPER_PACKAGES = [
  "packages/wrappers/nz-address/package.json",
  "packages/wrappers/nz-address-svelte/package.json",
  "packages/wrappers/nz-address-elements/package.json",
  "packages/wrappers/nz-address-pack/package.json",
  "packages/wrappers/au-address/package.json",
  "packages/wrappers/au-address-svelte/package.json",
  "packages/wrappers/au-address-elements/package.json",
];

const ALL_PUBLISHABLE = [...PARENT_PACKAGES, ...WRAPPER_PACKAGES];

describe("workspace version & publish consistency", () => {
  test("all publishable packages share the same version and use workspace:^ for internal @cosmkiwi/anz-address* deps", () => {
    const core = readJson("packages/core/package.json");
    expect(core.name).toBe("@cosmkiwi/anz-address");

    for (const pkgPath of ALL_PUBLISHABLE) {
      const pkg = readJson(pkgPath);
      expect(pkg.version).toBe(core.version);
      for (const [dep, spec] of Object.entries(pkg.dependencies ?? {})) {
        if (dep.startsWith("@cosmkiwi/anz-address")) {
          expect(spec).toBe("workspace:^");
        }
      }
    }
  });

  test("bun.lock workspace versions are synced with all publishable package.json files", () => {
    const lockText = fs.readFileSync(path.join(ROOT, "bun.lock"), "utf8");
    for (const pkgPath of ALL_PUBLISHABLE) {
      const pkg = readJson(pkgPath);
      const pattern = new RegExp(
        `"name":\\s*"${pkg.name.replace("/", "\\/")}"[\\s\\S]{0,120}"version":\\s*"([^"]+)"`,
      );
      const match = lockText.match(pattern);
      expect(match).not.toBeNull();
      expect(match?.[1]).toBe(pkg.version);
    }
  });

  test("parent packages bundle static llms.txt in npm files", () => {
    for (const dir of ["packages/core", "packages/packer"]) {
      const pkg = readJson(`${dir}/package.json`);
      expect(pkg.files).toContain("llms.txt");
      expect(fs.existsSync(path.join(ROOT, dir, "llms.txt"))).toBe(true);
    }
  });
});
