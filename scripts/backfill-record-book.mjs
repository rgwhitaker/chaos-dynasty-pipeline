#!/usr/bin/env node
/**
 * Fill the five newer Record Book categories from the whole dynasty, silently.
 * Default is a dry run. Pass apply to write the holders.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function loadBackfillModules() {
  const nodeRequire = createRequire(join(root, "package.json"));
  const ts = nodeRequire("typescript");
  const cache = new Map();
  const find = (from, spec) => {
    const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
    if (!base) return null;
    for (const p of [base, base + ".ts", base + ".tsx", join(base, "index.ts")]) {
      if (existsSync(p) && /\.tsx?$/.test(p)) return p;
    }
    return null;
  };
  const load = (path) => {
    const abs = resolve(path);
    if (cache.has(abs)) return cache.get(abs).exports;
    const compiled = ts.transpileModule(readFileSync(abs, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      fileName: abs,
    }).outputText;
    const mod = { exports: {} };
    cache.set(abs, mod);
    const req = (spec) => {
      const target = find(abs, spec);
      return target ? load(target) : nodeRequire(spec);
    };
    new Function("exports", "require", "module", "__filename", "__dirname", compiled)(
      mod.exports, req, mod, abs, dirname(abs),
    );
    return mod.exports;
  };
  return {
    backfill: load(join(root, "lib/records/backfill.ts")),
    store: load(join(root, "bot/store/recordBookStore.ts")),
  };
}

async function main() {
  const args = process.argv.slice(2);
  for (const arg of args) {
    if (arg !== "apply" && arg !== "dry-run") throw new Error("Unknown argument: " + arg + ". Use dry-run or apply.");
  }
  const write = args.includes("apply") && !args.includes("dry-run");
  const apiKey = process.env.DYNASTY_API_KEY?.trim();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!apiKey) throw new Error("Missing DYNASTY_API_KEY.");
  if (!url || !key) throw new Error("Missing Supabase URL or service role key.");

  const { DynastyClient } = await import("cfb27-dynasty");
  const { createClient } = await import("@supabase/supabase-js");
  const api = new DynastyClient({ apiKey, timeoutMs: 15000, maxRetries: 1, etagCache: false });
  const client = createClient(url, key, { auth: { persistSession: false } });
  const modules = loadBackfillModules();
  const store = new modules.store.SupabaseRecordBookStore(client);
  const dynastyId = process.env.LEAGUE_DYNASTY_ID?.trim() || "default";

  await modules.backfill.backfillNewRecords({
    api,
    store,
    write,
    listDynastySeasons: async () => {
      const { data, error } = await client
        .from("dynasty_seasons")
        .select("season_year")
        .eq("dynasty_id", dynastyId);
      if (error) throw new Error("Failed to read dynasty seasons: " + error.message);
      return (data ?? []).map((row) => Number(row.season_year));
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
