import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);

function transpile(url) {
  const source = readFileSync(url, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
}

function loadInVm(relPath, resolver, context = {}) {
  const mod = { exports: {} };
  const ctx = { console, Buffer, Date, Math, Map, Set, Number, Array, Object, Intl, ...context };
  ctx.globalThis = ctx;
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL(relPath, import.meta.url))}\n})`, ctx)(
    mod.exports,
    resolver,
    mod,
  );
  return mod.exports;
}

const typesMod = loadInVm("../lib/records/types.ts", (name) => nodeRequire(name));
const coachNameMod = loadInVm("../lib/dynasty/coachName.ts", (name) => nodeRequire(name));

const CATEGORIES = typesMod.RECORD_CATEGORIES;
const activeKeys = typesMod.activeRecordKeys();

function makeRecord(category, index, overrides = {}) {
  return {
    leagueId: 42,
    recordKey: activeKeys.filter((k) => typesMod.RECORD_CATALOG[k].category === category)[index] ?? typesMod.activeRecordKeys()[index % typesMod.activeRecordKeys().length],
    category,
    scope: "single_game",
    comparison: "higher",
    displayLabel: "Record " + index,
    currentValue: index,
    displayValue: index + " points",
    holderKey: "holder-" + index,
    holderUserName: "Coach " + index,
    holderTeamName: "Team " + index,
    season: 2026,
    weekLabel: "Week 1",
    apiPeriodKey: "2026:1",
    achievedAt: "2026-12-25T00:00:00Z",
    ...overrides,
  };
}

// Mirrors the production counts seen on Dec 25, 2026: most categories fit on one page.
const COUNTS = {
  streaks: 0,
  h2h: 0,
  single_game: 1,
  single_season: 11,
  career: 0,
  upsets_margins: 2,
  elo: 0,
  championships_awards: 3,
  recruiting_draft: 3,
};

function productionLikeRecords() {
  const rows = [];
  for (const cat of CATEGORIES) {
    for (let i = 0; i < COUNTS[cat]; i += 1) rows.push(makeRecord(cat, i));
  }
  const upset = rows.filter((r) => r.category === "upsets_margins")[1];
  Object.assign(upset, {
    recordKey: "upset_poll_rank",
    displayLabel: "Biggest Poll-Rank Upset",
    displayValue: "15-Spot Poll Upset",
    holderTeamName: "Clemson",
    holderUserName: "Tony",
  });
  return rows;
}

function loadHarness(records, options = {}) {
  const errors = [];
  const deps = {
    "discord.js": nodeRequire("discord.js"),
    "@/bot/logger": { logError: (...args) => errors.push(args) },
    "@/bot/dynastyStatus": {
      getDynastyStatusSnapshot: async () => {
        if (options.apiDown) throw new Error("api down");
        return { response: { league_id: 42 }, links: [] };
      },
    },
    "@/bot/store/dynastyMemberLinks": {
      getDynastyMemberLinkStore: () => ({ listForLeague: async () => [] }),
    },
    "@/bot/store/recordBookStore": {
      getRecordBookStore: () => ({
        listRecords: async (leagueId, category) =>
          records.filter((r) => r.leagueId === leagueId && (!category || r.category === category)),
        listRecentEvents: async () => [],
      }),
    },
    "@/lib/dynasty/coachName": coachNameMod,
    "@/lib/records/types": typesMod,
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://example.test" + p },
  };
  const mod = loadInVm("./recordBookButtons.ts", (name) => {
    if (name in deps) return deps[name];
    throw new Error("Unexpected dependency: " + name);
  });
  return { mod, errors };
}

function makeButton(customId, ephemeralMessage = false) {
  const calls = [];
  return {
    customId,
    replied: false,
    deferred: false,
    message: { flags: { has: () => ephemeralMessage } },
    reply: async (opts) => calls.push(["reply", opts]),
    update: async (opts) => calls.push(["update", opts]),
    calls,
  };
}

function makeSelect(value) {
  const calls = [];
  return {
    customId: "record-book:select",
    values: [value],
    replied: false,
    deferred: false,
    reply: async (opts) => calls.push(["reply", opts]),
    update: async (opts) => calls.push(["update", opts]),
    calls,
  };
}

function componentJson(payload) {
  return (payload.components ?? []).map((row) => (typeof row.toJSON === "function" ? row.toJSON() : row));
}

function assertUniqueCustomIds(payload, label) {
  const ids = [];
  for (const row of componentJson(payload)) {
    for (const c of row.components ?? []) {
      if (c.custom_id) ids.push(c.custom_id);
    }
  }
  assert.equal(new Set(ids).size, ids.length, label + " has duplicate custom ids: " + ids.join(", "));
  return ids;
}

function embedText(payload) {
  return (payload.embeds ?? [])
    .map((e) => {
      const j = typeof e.toJSON === "function" ? e.toJSON() : e;
      return [j.title, j.description, ...(j.fields ?? []).map((f) => f.name + " " + f.value)].join("\n");
    })
    .join("\n");
}

test("every Record Book category button replies with unique component ids", async () => {
  const { mod, errors } = loadHarness(productionLikeRecords());
  for (const cat of CATEGORIES) {
    const interaction = makeButton("record-book:cat:" + cat);
    const handled = await mod.handleRecordBookButton(interaction);
    assert.equal(handled, true, cat);
    assert.equal(interaction.calls.length, 1, cat);
    const [method, payload] = interaction.calls[0];
    assert.equal(method, "reply", cat);
    assert.notEqual(payload.content, "Could not load the Record Book right now. Please try again shortly.", cat);
    const json = payload.embeds[0].toJSON();
    assert.equal(json.title, "Record Book: " + typesMod.RECORD_CATEGORY_LABELS[cat], cat);
    assertUniqueCustomIds(payload, "category " + cat);
  }
  assert.equal(errors.length, 0, JSON.stringify(errors.map((e) => String(e[1]))));
});

test("Upsets and Margins category button shows the Clemson 15-spot poll upset", async () => {
  const { mod } = loadHarness(productionLikeRecords());
  const interaction = makeButton("record-book:cat:upsets_margins");
  await mod.handleRecordBookButton(interaction);
  const [, payload] = interaction.calls[0];
  const text = embedText(payload);
  assert.match(text, /Biggest Poll-Rank Upset/);
  assert.match(text, /15-Spot Poll Upset/);
  assert.match(text, /Clemson/);
});

test("Open Record Book button replies with the highlights view", async () => {
  const { mod, errors } = loadHarness(productionLikeRecords());
  const interaction = makeButton("record-book:open");
  await mod.handleRecordBookButton(interaction);
  const [method, payload] = interaction.calls[0];
  assert.equal(method, "reply");
  assert.equal(payload.embeds[0].toJSON().title, "Chaos Dynasty Record Book");
  assertUniqueCustomIds(payload, "highlights");
  assert.equal(errors.length, 0);
});

test("category select menu updates with unique component ids for every category", async () => {
  const { mod, errors } = loadHarness(productionLikeRecords());
  for (const cat of CATEGORIES) {
    const interaction = makeSelect(cat);
    await mod.handleRecordBookSelectMenu(interaction);
    const [method, payload] = interaction.calls[0];
    assert.equal(method, "update", cat);
    assertUniqueCustomIds(payload, "select " + cat);
  }
  assert.equal(errors.length, 0);
});

test("pagination buttons keep unique ids on every page and navigate to the requested page", async () => {
  const records = Array.from({ length: 20 }, (_, i) => makeRecord("single_season", i));
  const { mod, errors } = loadHarness(records);
  for (const page of [0, 1, 2]) {
    for (const dir of ["prev", "next"]) {
      const interaction = makeButton("record-book:page:single_season:" + page + ":" + dir, true);
      await mod.handleRecordBookButton(interaction);
      const [method, payload] = interaction.calls[0];
      assert.equal(method, "update");
      assert.match(payload.embeds[0].toJSON().footer.text, new RegExp("^Page " + (page + 1) + " of 3"));
      assertUniqueCustomIds(payload, "page " + page);
    }
  }
  // Older buttons without the direction suffix still work.
  const legacy = makeButton("record-book:page:single_season:1", true);
  await mod.handleRecordBookButton(legacy);
  assert.match(legacy.calls[0][1].embeds[0].toJSON().footer.text, /^Page 2 of 3/);
  assert.equal(errors.length, 0);
});

test("alert action row category button targets the alert category", () => {
  const { mod } = loadHarness([]);
  for (const cat of CATEGORIES) {
    const row = mod.buildRecordAlertActionRow(cat).toJSON();
    assert.equal(row.components[1].custom_id, "record-book:cat:" + cat);
    assert.equal(row.components[1].label, "View " + typesMod.RECORD_CATEGORY_LABELS[cat]);
  }
});
