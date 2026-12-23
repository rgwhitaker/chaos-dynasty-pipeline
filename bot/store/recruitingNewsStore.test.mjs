import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadStore() {
  const source = readFileSync(new URL("./recruitingNewsStore.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const mod = { exports };
  const deps = {
    "@/lib/supabase/service": {
      hasSupabaseServiceCredentials: () => false,
      getSupabaseServiceClient: () => { throw new Error("unexpected supabase call"); },
    },
  };
  vm.runInThisContext(`(function(exports, require, module) {${compiled}\n})`)(
    exports,
    (name) => {
      if (name in deps) return deps[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
    mod,
  );
  return mod.exports;
}

test("InMemoryRecruitingNewsStore returns defaults, round-trips state, and caps seen keys at 5,000", async () => {
  const { InMemoryRecruitingNewsStore, MAX_SEEN_RECRUITING_EVENT_KEYS } = loadStore();
  assert.equal(MAX_SEEN_RECRUITING_EVENT_KEYS, 5000);

  const store = new InMemoryRecruitingNewsStore();
  const initial = await store.load(77, 2027);
  assert.equal(initial.baselined, false);
  assert.deepEqual(initial.seenEventKeys, []);
  assert.deepEqual(initial.previousRanks, {});

  const manyKeys = Array.from({ length: 5250 }, (_, i) => `2027:1:${i}:commit:1`);
  await store.save({
    leagueId: 77,
    season: 2027,
    baselined: true,
    seenEventKeys: manyKeys,
    lastAnnouncedDataVersion: 99,
    lastAnnouncedPeriodId: 4,
    previousRanks: { "1": 8, "2": 14 },
  });

  const loaded = await store.load(77, 2027);
  assert.equal(loaded.baselined, true);
  assert.equal(loaded.lastAnnouncedDataVersion, 99);
  assert.equal(loaded.lastAnnouncedPeriodId, 4);
  assert.deepEqual(loaded.previousRanks, { "1": 8, "2": 14 });
  assert.equal(loaded.seenEventKeys.length, 5000);
  // Keeps most recent 5,000 entries
  assert.equal(loaded.seenEventKeys[0], "2027:1:250:commit:1");
  assert.equal(loaded.seenEventKeys[4999], "2027:1:5249:commit:1");
});
