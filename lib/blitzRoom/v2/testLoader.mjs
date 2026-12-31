import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const nodeRequire = createRequire(import.meta.url);

export function createTsLoader(overrides = {}) {
  const cache = new Map();

  function resolveTsFile(fromFile, spec) {
    if (spec.startsWith("@/")) {
      const base = join(REPO_ROOT, spec.slice(2));
      for (const cand of [base, base + ".ts", base + ".tsx", join(base, "index.ts")]) {
        if (existsSync(cand) && statSync(cand).isFile()) return cand;
      }
    }
    if (spec.startsWith(".")) {
      const base = resolve(dirname(fromFile), spec);
      for (const cand of [base, base + ".ts", base + ".tsx", join(base, "index.ts")]) {
        if (existsSync(cand) && statSync(cand).isFile()) return cand;
      }
    }
    return null;
  }

  function load(absPath) {
    const resolved = resolve(absPath);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const source = readFileSync(resolved, "utf8");
    const rewritten = source.replace(/import\.meta\.url/g, JSON.stringify(pathToFileURL(resolved).href));
    const compiled = ts.transpileModule(rewritten, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: resolved,
    }).outputText;

    const mod = { exports: {} };
    cache.set(resolved, mod);

    const localRequire = (spec) => {
      if (Object.prototype.hasOwnProperty.call(overrides, spec)) {
        return overrides[spec];
      }
      const target = resolveTsFile(resolved, spec);
      if (target) {
        return load(target);
      }
      return nodeRequire(spec);
    };

    const fn = new Function("exports", "require", "module", "__filename", "__dirname", compiled);
    fn(mod.exports, localRequire, mod, resolved, dirname(resolved));
    return mod.exports;
  }

  return { load, REPO_ROOT };
}
