import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);
const dynastySdk = nodeRequire("cfb27-dynasty");
const { NotFoundError } = dynastySdk;

function transpile(url) {
  const source = readFileSync(url, "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
}

function loadNewsMod() {
  const namesMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("../lib/recruiting/names.ts", import.meta.url))}\n})`, { console, Array, Object, Map, Set, Math, Number, Date })(
    namesMod.exports, () => { throw new Error("unexpected"); }, namesMod,
  );
  const newsMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("../lib/recruiting/news.ts", import.meta.url))}\n})`, { console, Array, Object, Map, Set, Math, Number, Date })(
    newsMod.exports, (name) => name === "./names" ? namesMod.exports : (() => { throw new Error(name); })(), newsMod,
  );
  return newsMod.exports;
}

function loadStoreMod() {
  const mod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./store/recruitingNewsStore.ts", import.meta.url))}\n})`, { console, Array, Object, Map, Set, Math, Number, Date })(
    mod.exports,
    (name) => {
      if (name === "@/lib/supabase/service") {
        return { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => { throw new Error("no"); } };
      }
      throw new Error(name);
    },
    mod,
  );
  return mod.exports;
}

const newsMod = loadNewsMod();
const storeMod = loadStoreMod();

function makeHarness(overrides = {}) {
  const logs = [];
  const sends = [];
  const store = overrides.store ?? new storeMod.InMemoryRecruitingNewsStore();
  let apiCalls = 0;

  const defaultApi = {
    listRecruitingClasses: async () => {
      apiCalls++;
      return {
        league_id: 42, data_version: 10,
        period: { id: 5, season: 2027, season_text: "2027 Wk 4", first_seen_at: "", last_seen_at: "" },
        data: [
          {
            rank: 10, conference_rank: 2, team_key: 1, name: "Ohio State", nickname: "Buckeyes",
            conference: "Big Ten", class_year: 2028, points: 280,
            commits: { five_star: 1, four_star: 4, three_star: 2, two_star: 0, one_star: 0, total: 7 },
            nil_committed: 300, prestige_stars: 5, user_team: true,
          },
        ],
      };
    },
    listRecruits: async () => ({
      league_id: 42, data_version: 10,
      period: { id: 5, season: 2027, season_text: "2027 Wk 4", first_seen_at: "", last_seen_at: "" },
      data: [
        {
          prospect_key: 100, name: "Marcus Vance", first_name: "Marcus", last_name: "Vance",
          position: "QB", archetype: "Field General", stars: 5, national_rank: 3, position_rank: 1, state_rank: 1,
          hometown: "Columbus", state: "OH", height: 75, weight: 215, class: "HS", stage: "Committed",
          committed: true, signed: false, school: { team_id: 1, name: "Ohio State" }, dev_trait: null,
          desired_nil: 100, dealbreaker: "", top_schools: [], transfer: false, transfer_from: null,
        },
      ],
    }),
    listRecruitCommits: async () => ({
      league_id: 42, data_version: 10, season: 2027,
      data: [
        {
          kind: "commit", period_id: 5, season_text: "2027 Wk 4", prospect_key: 100,
          name: "Marcus Vance", position: "QB", stars: 5, national_rank: 3,
          school: { team_id: 1, name: "Ohio State" }, transfer: false,
        },
      ],
    }),
    ...overrides.api,
  };

  const dynastySnapshot = {
    response: {
      league_id: 42,
      data_version: overrides.dataVersion ?? 10,
      period: { id: 5, season: 2027, season_text: "2027 Wk 4", first_seen_at: "", last_seen_at: "" },
      data: [{ team_key: 1, team_name: "Ohio State", user_name: "Rob", user_id: 1 }],
    },
    links: [{ discordUserId: "u1", leagueId: 42, memberUserId: 1, teamKey: 1 }],
    pulledAt: new Date().toISOString(),
    periodDisplayName: "2027 Wk 4",
  };

  const deps = {
    "@/bot/channels": {
      fetchSendableTextChannel: async () => ({
        send: async (payload) => {
          if (overrides.failSend) throw new Error("Discord send failed");
          sends.push(payload);
        },
      }),
    },
    "@/bot/config": {
      getDynastyApiKey: () => "test-key",
      getRecruitingNewsChannelId: () => "chan-1",
    },
    "@/bot/dynastyStatus": {
      getDynastyApiClient: () => defaultApi,
      getDynastyStatusSnapshot: async () => dynastySnapshot,
    },
    "@/bot/dynastyMembers": (() => {
      const cnMod = { exports: {} };
      vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("../lib/dynasty/coachName.ts", import.meta.url))}\n})`, { console })(cnMod.exports, () => { throw new Error("unexpected"); }, cnMod);
      const dmMod = { exports: {} };
      vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./dynastyMembers.ts", import.meta.url))}\n})`, { console })(dmMod.exports, (n) => {
        if (n === "@/lib/dynasty/coachName") return cnMod.exports;
        throw new Error(`Unexpected dep: ${n}`);
      }, dmMod);
      return dmMod.exports;
    })(),
    "@/bot/logger": {
      logBot: (msg) => logs.push(["info", msg]),
      logWarn: (msg) => logs.push(["warn", msg]),
    },
    // Real SDK module so instanceof NotFoundError behaves exactly as in production.
    "cfb27-dynasty": dynastySdk,
    "@/bot/store/recruitingNewsStore": {
      getRecruitingNewsStore: () => store,
    },
    "@/bot/recruitingButtons": {
      buildRecruitingComponents: () => [],
    },
    "@/bot/ui/recruitingPoster": {
      renderRecruitingClassPoster: async () => ({ attachment: Buffer.from("png"), name: "class.png" }),
      renderRecruitingCommitPoster: async () => ({ attachment: Buffer.from("png"), name: "commit.png" }),
    },
    "@/lib/recruiting/news": newsMod,
  };

  const mod = { exports: {} };
  const context = { console, Buffer, Date, Math, Set, Map, Promise, Number, Object, Array };
  context.globalThis = context;
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./recruiting.ts", import.meta.url))}\n})`, context)(
    mod.exports,
    (name) => {
      if (name in deps) return deps[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
    mod,
  );

  return { mod: mod.exports, logs, sends, store, dynastySnapshot, getApiCalls: () => apiCalls };
}

test("not_synced on classes or recruits logs once across 3 polls and posts nothing", async () => {
  const notSynced = new NotFoundError(404, "not_synced", "Not found or not synced yet");
  const h = makeHarness({ api: { listRecruitingClasses: async () => { throw notSynced; } } });
  const snap1 = { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 1 } };
  const snap2 = { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 2 } };
  const snap3 = { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 3 } };

  await h.mod.processRecruitingNews({}, snap1);
  await h.mod.processRecruitingNews({}, snap2);
  await h.mod.processRecruitingNews({}, snap3);
  assert.equal(h.sends.length, 0);
  const infoLogs = h.logs.filter(([lvl, m]) => lvl === "info" && m.includes("not synced"));
  assert.equal(infoLogs.length, 1);
});

test("200 with empty classes and recruits logs once and posts nothing", async () => {
  const h = makeHarness({
    api: {
      listRecruitingClasses: async () => ({ league_id: 42, data_version: 1, period: { id: 1, season: 2027, season_text: "PRE" }, data: [] }),
      listRecruits: async () => ({ league_id: 42, data_version: 1, period: { id: 1, season: 2027, season_text: "PRE" }, data: [] }),
      listRecruitCommits: async () => ({ league_id: 42, data_version: 1, season: 2027, data: [] }),
    },
  });
  await h.mod.processRecruitingNews({}, { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 1 } });
  await h.mod.processRecruitingNews({}, { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 2 } });
  assert.equal(h.sends.length, 0);
  assert.equal(h.logs.filter(([lvl, m]) => lvl === "info" && m.includes("not synced")).length, 1);
});

test("not_synced on commits only keeps classes and recruits with empty events", async () => {
  const notSynced = new NotFoundError(404, "not_synced", "Not found or not synced yet");
  const h = makeHarness({ api: { listRecruitCommits: async () => { throw notSynced; } } });
  const snapshot = await h.mod.loadRecruitingSnapshot({ cacheMaxAgeMs: 0 });
  assert.ok(snapshot);
  assert.equal(snapshot.events.length, 0);
  assert.equal(snapshot.classes.length, 1);
});

test("real NotFoundError 404 not_found on classes or recruits means no data yet, logged once", async () => {
  for (const endpoint of ["listRecruitingClasses", "listRecruits"]) {
    const notFound = new NotFoundError(404, "not_found", "Not found");
    assert.ok(notFound instanceof NotFoundError);
    assert.equal(notFound.code, "not_found");
    const h = makeHarness({ api: { [endpoint]: async () => { throw notFound; } } });
    assert.equal(await h.mod.loadRecruitingSnapshot({ cacheMaxAgeMs: 0 }), undefined);
    for (const v of [1, 2, 3]) {
      await h.mod.processRecruitingNews({}, { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: v } });
    }
    assert.equal(h.sends.length, 0);
    assert.equal(h.logs.filter(([lvl, m]) => lvl === "info" && m.includes("not synced")).length, 1);
  }
});

test("real NotFoundError 404 not_found on commits only keeps classes and recruits with empty events", async () => {
  const notFound = new NotFoundError(404, "not_found", "Not found");
  const h = makeHarness({ api: { listRecruitCommits: async () => { throw notFound; } } });
  const snapshot = await h.mod.loadRecruitingSnapshot({ cacheMaxAgeMs: 0 });
  assert.ok(snapshot);
  assert.equal(snapshot.events.length, 0);
  assert.equal(snapshot.classes.length, 1);
  assert.equal(snapshot.recruits.length, 1);
});

test("non-404 SDK errors and plain 404-shaped objects are rethrown", async () => {
  const { AuthenticationError, PermissionDeniedError, RateLimitError, ServerError, ConnectionError } = dynastySdk;
  for (const err of [
    new AuthenticationError(401, "unauthorized", "Unauthorized"),
    new PermissionDeniedError(403, "forbidden", "Forbidden"),
    new RateLimitError(429, "rate_limited", "Too many requests"),
    new ServerError(500, "internal", "Server error"),
    new ConnectionError("Connection failed"),
    Object.assign(new Error("plain 404"), { status: 404, code: "not_found" }),
  ]) {
    for (const endpoint of ["listRecruitingClasses", "listRecruits", "listRecruitCommits"]) {
      const h = makeHarness({ api: { [endpoint]: async () => { throw err; } } });
      await assert.rejects(() => h.mod.loadRecruitingSnapshot({ cacheMaxAgeMs: 0 }), (e) => e === err);
    }
  }
});

test("401/429/500/ConnectionError are rethrown", async () => {
  for (const err of [
    Object.assign(new Error("Unauthorized"), { status: 401 }),
    Object.assign(new Error("Rate limited"), { status: 429 }),
    Object.assign(new Error("Server error"), { status: 500 }),
    Object.assign(new Error("Connection failed"), { name: "ConnectionError" }),
  ]) {
    const h = makeHarness({ api: { listRecruitingClasses: async () => { throw err; } } });
    await assert.rejects(() => h.mod.processRecruitingNews({}, h.dynastySnapshot));
  }
});

test("first run baselines silently, new commit posts once, unchanged data_version skips API, restart does not repost", async () => {
  let events = [
    {
      kind: "commit", period_id: 5, season_text: "2027 Wk 4", prospect_key: 100,
      name: "Marcus Vance", position: "QB", stars: 5, national_rank: 3,
      school: { team_id: 1, name: "Ohio State" }, transfer: false,
    },
  ];
  const sharedStore = new storeMod.InMemoryRecruitingNewsStore();
  const h = makeHarness({
    store: sharedStore,
    api: {
      listRecruitCommits: async () => ({ league_id: 42, data_version: 10, season: 2027, data: events }),
    },
  });

  // 1st run: baseline silently
  await h.mod.processRecruitingNews({}, { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 10 } });
  assert.equal(h.sends.length, 0);
  assert.equal((await sharedStore.load(42, 2027)).baselined, true);

  // Unchanged data_version: skips API call completely
  const callsBefore = h.getApiCalls();
  await h.mod.processRecruitingNews({}, { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 10 } });
  assert.equal(h.getApiCalls(), callsBefore);

  // New commit arrives on version 11: posts once
  events = [
    ...events,
    {
      kind: "commit", period_id: 5, season_text: "2027 Wk 4", prospect_key: 200,
      name: "New Five Star", position: "WR", stars: 5, national_rank: 2,
      school: { team_id: 1, name: "Ohio State" }, transfer: false,
    },
  ];
  await h.mod.processRecruitingNews({}, { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 11 } });
  assert.equal(h.sends.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.sends[0].allowedMentions)), { parse: [] });

  // Second poll with bumped version & same data: posts nothing
  await h.mod.processRecruitingNews({}, { ...h.dynastySnapshot, response: { ...h.dynastySnapshot.response, data_version: 12 } });
  assert.equal(h.sends.length, 1);

  // Simulated restart (fresh harness backed by same persisted store): does not repost
  const h2 = makeHarness({
    store: sharedStore,
    api: { listRecruitCommits: async () => ({ league_id: 42, data_version: 12, season: 2027, data: events }) },
  });
  await h2.mod.processRecruitingNews({}, { ...h2.dynastySnapshot, response: { ...h2.dynastySnapshot.response, data_version: 12 } });
  assert.equal(h2.sends.length, 0);
});

test("failed send does not save state and next poll retries", async () => {
  const sharedStore = new storeMod.InMemoryRecruitingNewsStore();
  await sharedStore.save({
    leagueId: 42, season: 2027, baselined: true, seenEventKeys: [], previousRanks: { "1": 10 },
  });

  const failing = makeHarness({ store: sharedStore, failSend: true });
  await assert.rejects(() =>
    failing.mod.processRecruitingNews({}, { ...failing.dynastySnapshot, response: { ...failing.dynastySnapshot.response, data_version: 20 } }),
  );
  // State was NOT updated
  assert.equal((await sharedStore.load(42, 2027)).seenEventKeys.length, 0);

  // Next poll retries even with same data_version
  const succeeding = makeHarness({ store: sharedStore, failSend: false });
  await succeeding.mod.processRecruitingNews({}, { ...succeeding.dynastySnapshot, response: { ...succeeding.dynastySnapshot.response, data_version: 20 } });
  assert.equal(succeeding.sends.length, 1);
  assert.equal((await sharedStore.load(42, 2027)).seenEventKeys.length, 1);
});

test("getWeeklyRecruitingHighlights({ includeSeenEvents: true }) does not mutate seenEventKeys", async () => {
  const sharedStore = new storeMod.InMemoryRecruitingNewsStore();
  await sharedStore.save({
    leagueId: 42, season: 2027, baselined: true, seenEventKeys: ["2027:5:100:commit:1"], previousRanks: {},
  });
  const h = makeHarness({ store: sharedStore });
  const highlights = await h.mod.getWeeklyRecruitingHighlights({ includeSeenEvents: true, cacheMaxAgeMs: 0 });
  assert.ok(highlights);
  assert.equal(highlights.newEvents.length, 1);
  assert.deepEqual([...(await sharedStore.load(42, 2027)).seenEventKeys], ["2027:5:100:commit:1"]);
});
