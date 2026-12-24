import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const nodeRequire = createRequire(import.meta.url);

export function createTsLoader(customMocks = {}) {
  const cache = new Map();

  function loadFile(absPath) {
    if (cache.has(absPath)) return cache.get(absPath);
    const source = readFileSync(absPath, "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports = {};
    cache.set(absPath, exports);
    const dir = path.dirname(absPath);
    const fn = vm.runInThisContext(`(function(exports, require) {${compiled}\n})`, {
      filename: absPath,
    });
    fn(exports, (specifier) => {
      if (specifier in customMocks) return customMocks[specifier];
      if (specifier.startsWith("node:")) return nodeRequire(specifier);
      if (specifier.startsWith("@/")) {
        const target = path.join(rootDir, specifier.slice(2));
        return resolveAndLoad(target);
      }
      if (specifier.startsWith(".")) {
        const target = path.resolve(dir, specifier);
        return resolveAndLoad(target);
      }
      return nodeRequire(specifier);
    });
    return exports;
  }

  function resolveAndLoad(basePath) {
    const candidates = [
      basePath,
      basePath + ".ts",
      basePath + ".tsx",
      path.join(basePath, "index.ts"),
    ];
    for (const c of candidates) {
      try {
        readFileSync(c, "utf8");
        return loadFile(c);
      } catch {
        /* try next */
      }
    }
    throw new Error(`Cannot resolve TS module: ${basePath}`);
  }

  return { load: (relFromRoot) => resolveAndLoad(path.join(rootDir, relFromRoot)) };
}
