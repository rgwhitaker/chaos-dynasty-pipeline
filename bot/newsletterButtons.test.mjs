import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import crypto from "node:crypto";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console, Date, Map, Set, Array, Object, Number, String, Boolean, Error, structuredClone,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected import: ${name}`);
  }, mod);
  return mod.exports;
}

function makeInteraction(customId) {
  const calls = { deferred: null, edited: null };
  return {
    customId,
    deferReply: async (opts) => { calls.deferred = opts; },
    editReply: async (payload) => { calls.edited = payload; },
    calls,
  };
}

test("handles newsletter: prefix, ignores others, replies ephemerally, handles omitted/missing/prev walkback", async () => {
  const { InMemoryNewsletterEditionStore } = loadTs("./store/newsletterEditionStore.ts", {
    "node:crypto": crypto,
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => { throw new Error("no"); } },
  });
  let now = Date.parse("2026-12-23T00:00:00Z");
  const store = new InMemoryNewsletterEditionStore(() => now);

  const k1 = { leagueId: 7, season: 2026, periodId: 1 };
  const t1 = await store.claim(k1, "2026 Wk 1", "auto");
  await store.markPublished(k1, t1, {
    periodText: "2026 Wk 1",
    editionKind: "weekly",
    packet: { version: 1, leagueId: 7, season: 2026, periodId: 1, periodText: "2026 Wk 1", editionKind: "weekly", teams: [], omitted: [{ section: "elo", reason: "Elo backfill incomplete" }], generatedAt: "2026-12-23T00:00:00Z" },
    editorial: { headline: "Edition 1", subhead: "Sub 1", sections: {}, storylineCallouts: [] },
    sections: { results: "Week 1 results" },
    model: "fallback",
    headline: "Edition 1",
    channelId: "c1",
    messageId: "m1",
  });

  now += 60_000;
  const k2 = { leagueId: 7, season: 2026, periodId: 2 };
  const t2 = await store.claim(k2, "2026 Wk 2", "auto");
  await store.markPublished(k2, t2, {
    periodText: "2026 Wk 2",
    editionKind: "weekly",
    packet: { version: 1, leagueId: 7, season: 2026, periodId: 2, periodText: "2026 Wk 2", editionKind: "weekly", teams: [], omitted: [{ section: "recruiting", reason: "no recruiting data yet" }], generatedAt: "2026-12-23T00:01:00Z" },
    editorial: { headline: "Edition 2", subhead: "Sub 2", sections: {}, storylineCallouts: [] },
    sections: { results: "Week 2 results" },
    model: "fallback",
    headline: "Edition 2",
    channelId: "c1",
    messageId: "m2",
  });

  const { handleNewsletterButton } = loadTs("./newsletterButtons.ts", {
    "@/bot/logger": { logError: () => {} },
    "@/bot/newsletter": {
      buildNewsletterFrontPagePayload: async ({ editorial }) => ({
        embeds: [{ title: editorial.headline }],
        files: [],
        components: [],
      }),
    },
    "@/bot/store/newsletterEditionStore": { getNewsletterEditionStore: () => store },
  });

  // Non-matching prefix returns false
  assert.equal(await handleNewsletterButton(makeInteraction("recruiting:refresh:7")), false);

  // Valid section replies ephemerally and deferred
  const iRecap = makeInteraction("newsletter:recap:7:2026:2");
  assert.equal(await handleNewsletterButton(iRecap), true);
  assert.equal(iRecap.calls.deferred.ephemeral, true);
  assert.equal(iRecap.calls.edited.content, "Week 2 results");
  assert.equal(iRecap.calls.edited.allowedMentions.parse.length, 0);

  // Omitted section gives friendly message with reason
  const iRecruiting = makeInteraction("newsletter:recruiting:7:2026:2");
  await handleNewsletterButton(iRecruiting);
  assert.match(iRecruiting.calls.edited.content, /isn't in this edition \(no recruiting data yet\)/);

  // Missing edition gives friendly message
  const iMissing = makeInteraction("newsletter:recap:7:2026:99");
  await handleNewsletterButton(iMissing);
  assert.equal(iMissing.calls.edited.content, "That edition isn't available anymore.");

  // Previous walks back from 2 -> 1, and from 1 -> "first edition"
  const iPrev2 = makeInteraction("newsletter:prev:7:2026:2");
  await handleNewsletterButton(iPrev2);
  assert.equal(iPrev2.calls.edited.embeds[0].title, "Edition 1");

  const iPrev1 = makeInteraction("newsletter:prev:7:2026:1");
  await handleNewsletterButton(iPrev1);
  assert.equal(iPrev1.calls.edited.content, "This is the first Daily Drive edition.");
});
