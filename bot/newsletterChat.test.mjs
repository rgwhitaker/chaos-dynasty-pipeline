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
    console, Date, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, structuredClone,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected import: ${name}`);
  }, mod);
  return mod.exports;
}

test("parseNewsletterRequest matches listed phrases, detects previous, and yields recruiting-only text", () => {
  const mod = loadTs("./newsletterChat.ts", {
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => undefined },
    "@/bot/logger": { logError: () => {} },
    "@/bot/memory": { approvedMemoryChannels: () => [] },
    "@/bot/newsletter": { buildNewsletterFrontPagePayload: async () => ({}) },
    "@/bot/store/newsletterEditionStore": { getNewsletterEditionStore: () => ({}) },
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://example.test" + (p === "/" ? "" : p) },
  });

  assert.equal(JSON.stringify(mod.parseNewsletterRequest("show me the daily drive")), JSON.stringify({ previous: false }));
  assert.equal(JSON.stringify(mod.parseNewsletterRequest("weekly recap")), JSON.stringify({ previous: false }));
  assert.equal(JSON.stringify(mod.parseNewsletterRequest("last week's paper")), JSON.stringify({ previous: true }));
  assert.equal(JSON.stringify(mod.parseNewsletterRequest("previous edition please")), JSON.stringify({ previous: true }));
  assert.equal(mod.parseNewsletterRequest("recruiting commits this week"), undefined);
  assert.equal(mod.parseNewsletterRequest("recruiting paper"), undefined);
  assert.equal(JSON.stringify(mod.parseNewsletterRequest("daily drive recruiting section")), JSON.stringify({ previous: false }));
});

test("handleNewsletterRequest enforces approved channel, serves stored edition without calling Grok", async () => {
  const { InMemoryNewsletterEditionStore } = loadTs("./store/newsletterEditionStore.ts", {
    "node:crypto": crypto,
    "@/lib/supabase/service": { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => { throw new Error("no"); } },
  });
  const store = new InMemoryNewsletterEditionStore();
  const k1 = { leagueId: 7, season: 2026, periodId: 1 };
  const t1 = await store.claim(k1, "2026 Wk 1", "auto");
  await store.markPublished(k1, t1, {
    periodText: "2026 Wk 1",
    editionKind: "weekly",
    packet: { version: 1, leagueId: 7, season: 2026, periodId: 1, periodText: "2026 Wk 1", editionKind: "weekly", teams: [], omitted: [], generatedAt: "2026-12-23T00:00:00Z" },
    editorial: { headline: "Stored Edition", subhead: "Sub", sections: {}, storylineCallouts: [] },
    sections: { results: "Stored results" },
    model: "grok-3-latest",
    headline: "Stored Edition",
    channelId: "c1",
    messageId: "m1",
  });

  let approved = [];
  const mod = loadTs("./newsletterChat.ts", {
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => ({ response: { league_id: 7 } }) },
    "@/bot/logger": { logError: () => {} },
    "@/bot/memory": { approvedMemoryChannels: () => approved },
    "@/bot/newsletter": {
      buildNewsletterFrontPagePayload: async ({ editorial }) => ({
        embeds: [{ title: editorial.headline }],
        files: [],
        components: [],
      }),
    },
    "@/bot/store/newsletterEditionStore": { getNewsletterEditionStore: () => store },
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://example.test" + (p === "/" ? "" : p) },
  });

  const replies = [];
  const msg = {
    channelId: "chan-1",
    reply: async (payload) => { replies.push(payload); },
  };

  // Unapproved channel rejected
  assert.equal(await mod.handleNewsletterRequest(msg, "daily drive", 7), true);
  assert.equal(replies[0].content, "I can only share The Daily Drive in an approved memory channel.");
  assert.equal(JSON.stringify(replies[0].allowedMentions), JSON.stringify({ parse: [], repliedUser: false }));

  // Approved channel returns stored edition
  approved = ["chan-1"];
  assert.equal(await mod.handleNewsletterRequest(msg, "daily drive", 7), true);
  assert.match(replies[1].content, /Stored Edition/);
  assert.match(replies[1].content, /https:\/\/example\.test\/newsletter\/2026\/1/);
  assert.equal(replies[1].embeds, undefined);
  assert.equal(JSON.stringify(replies[1].allowedMentions), JSON.stringify({ parse: [], repliedUser: false }));
});
