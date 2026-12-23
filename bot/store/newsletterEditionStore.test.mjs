import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import crypto from "node:crypto";

function loadStore() {
  const source = readFileSync(new URL("./newsletterEditionStore.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const req = (name) => {
    if (name === "node:crypto") return crypto;
    if (name === "@/lib/supabase/service") {
      return { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => { throw new Error("no"); } };
    }
    throw new Error(`Unexpected import: ${name}`);
  };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console, Date, Map, Set, Array, Object, Number, String, Boolean, Error, structuredClone,
  })(mod.exports, req, mod);
  return mod.exports;
}

const { InMemoryNewsletterEditionStore } = loadStore();

function samplePublish(periodId, headline = "Headline") {
  return {
    periodText: `2026 Wk ${periodId}`,
    editionKind: "weekly",
    packet: { version: 1, leagueId: 7, season: 2026, periodId, periodText: `2026 Wk ${periodId}`, editionKind: "weekly", teams: [], omitted: [], generatedAt: "2026-12-23T00:00:00Z" },
    editorial: { headline, subhead: "Subhead", sections: {}, storylineCallouts: [] },
    sections: { results: "Results text" },
    model: "grok-3-latest",
    headline,
    channelId: "chan-1",
    messageId: `msg-${periodId}`,
  };
}

test("claim lease, expiry, published block, force, release token, attempts >= 5, and archive ordering", async () => {
  let now = Date.parse("2026-12-23T00:00:00Z");
  const store = new InMemoryNewsletterEditionStore(() => now);
  const k1 = { leagueId: 7, season: 2026, periodId: 1 };

  // First claim succeeds, second while lease held fails
  const t1 = await store.claim(k1, "2026 Wk 1", "auto");
  assert.ok(t1);
  assert.equal(await store.claim(k1, "2026 Wk 1", "auto"), undefined);

  // Wrong token release does nothing
  await store.release(k1, "wrong-token", "err");
  assert.equal(await store.claim(k1, "2026 Wk 1", "auto"), undefined);

  // Expired lease can be claimed again
  now += 11 * 60 * 1000;
  const t2 = await store.claim(k1, "2026 Wk 1", "auto");
  assert.ok(t2);

  // Publish blocks non-force claim; force works
  await store.markPublished(k1, t2, samplePublish(1, "Edition 1"));
  assert.equal(await store.claim(k1, "2026 Wk 1", "auto"), undefined);

  // Forced regeneration failure keeps status = published
  const tForce = await store.claim(k1, "2026 Wk 1", "admin", true);
  assert.ok(tForce);
  await store.release(k1, tForce, "transient error");
  const afterFail = await store.get(k1);
  assert.equal(afterFail.status, "published");
  assert.equal(afterFail.headline, "Edition 1");

  // Attempts >= 5 blocks auto claim but allows force
  const kFail = { leagueId: 7, season: 2026, periodId: 99 };
  for (let i = 0; i < 5; i += 1) {
    const tok = await store.claim(kFail, "2026 Wk 99", "auto");
    assert.ok(tok);
    await store.release(kFail, tok, "fail");
  }
  assert.equal(await store.claim(kFail, "2026 Wk 99", "auto"), undefined);
  const tAdmin = await store.claim(kFail, "2026 Wk 99", "admin", true);
  assert.ok(tAdmin);
  await store.release(kFail, tAdmin, "done");

  // Latest & previous published ordering
  now += 60_000;
  const k2 = { leagueId: 7, season: 2026, periodId: 2 };
  const tok2 = await store.claim(k2, "2026 Wk 2", "auto");
  await store.markPublished(k2, tok2, samplePublish(2, "Edition 2"));

  now += 60_000;
  const k3 = { leagueId: 7, season: 2026, periodId: 3 };
  const tok3 = await store.claim(k3, "2026 Wk 3", "auto");
  await store.markPublished(k3, tok3, samplePublish(3, "Edition 3"));

  const latest = await store.getLatestPublished(7);
  assert.equal(latest?.periodId, 3);
  const prev2 = await store.getPreviousPublished(7, k3);
  assert.equal(prev2?.periodId, 2);
  const prev1 = await store.getPreviousPublished(7, k2);
  assert.equal(prev1?.periodId, 1);
  const prevNone = await store.getPreviousPublished(7, k1);
  assert.equal(prevNone, undefined);
});
