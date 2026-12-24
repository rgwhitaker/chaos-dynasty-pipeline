import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function compileTs(absUrl, requireImpl) {
  const source = readFileSync(absUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Buffer,
    URL,
    URLSearchParams,
    Date,
    Set,
    Map,
    Math,
    Request,
    Headers,
    structuredClone,
    process: {
      env: {
        DISCORD_CLIENT_ID: "cid",
        DISCORD_CLIENT_SECRET: "csec",
        DISCORD_OAUTH_REDIRECT_URI: "https://chaos.example/cb",
        SESSION_SECRET: "0123456789abcdef0123456789abcdef",
      },
    },
  })(exports, requireImpl);
  return exports;
}

function loadStack() {
  const sessionMod = compileTs(new URL("../auth/session.ts", import.meta.url), (n) => {
    if (n === "node:crypto") return crypto;
    throw new Error(n);
  });
  const oauthMod = compileTs(new URL("../auth/discordOAuth.ts", import.meta.url), (n) => {
    if (n === "node:crypto") return crypto;
    throw new Error(n);
  });
  const guildMod = compileTs(new URL("../auth/guildMember.ts", import.meta.url), (n) => {
    if (n === "./discordOAuth") return oauthMod;
    throw new Error(n);
  });
  const metaRules = compileTs(new URL("../blitzRoom/metaRules.ts", import.meta.url), (n) => {
    throw new Error(n);
  });
  const scouting = compileTs(new URL("../blitzRoom/scouting.ts", import.meta.url), (n) => {
    if (n === "./metaRules") return metaRules;
    throw new Error(n);
  });
  const types = compileTs(new URL("./types.ts", import.meta.url), (n) => {
    throw new Error(n);
  });
  const slots = compileTs(new URL("./slots.ts", import.meta.url), (n) => {
    if (n === "./types") return types;
    throw new Error(n);
  });
  const roster = compileTs(new URL("./roster.ts", import.meta.url), (n) => {
    if (n === "node:crypto") return crypto;
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "@/lib/blitzRoom/scouting") return scouting;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const scoring = compileTs(new URL("./scoring.ts", import.meta.url), (n) => {
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const deterministic = compileTs(new URL("./deterministic.ts", import.meta.url), (n) => {
    if (n === "./scoring") return scoring;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const rationale = compileTs(new URL("./rationale.ts", import.meta.url), (n) => {
    if (n === "./scoring") return scoring;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const aiOptimizer = compileTs(new URL("./aiOptimizer.ts", import.meta.url), (n) => {
    if (n === "@/lib/blitzRoom/metaRules") return metaRules;
    if (n === "@/lib/grok/client") return { generateNarrativeWithUsage: async () => { throw new Error("stub"); } };
    if (n === "./deterministic") return deterministic;
    if (n === "./rationale") return rationale;
    if (n === "./scoring") return scoring;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  const rateLimit = compileTs(new URL("./rateLimit.ts", import.meta.url), (n) => {
    if (n === "./types") return types;
    throw new Error(n);
  });
  const repository = compileTs(new URL("./repository.ts", import.meta.url), (n) => {
    if (n === "./types") return types;
    throw new Error(n);
  });
  const access = compileTs(new URL("./access.ts", import.meta.url), (n) => {
    if (n === "@/lib/auth/discordOAuth") return oauthMod;
    if (n === "@/lib/auth/guildMember") return guildMod;
    if (n === "@/lib/auth/session") return sessionMod;
    if (n === "@/lib/auth/webSession") return { resolveViewerCoach: async () => { throw new Error("inject"); } };
    if (n === "@/lib/supabase/service") return { hasSupabaseServiceCredentials: () => true };
    throw new Error(n);
  });
  const service = compileTs(new URL("./service.ts", import.meta.url), (n) => {
    if (n === "@/bot/config") return { DEFAULT_DYNASTY_ID: "default" };
    if (n === "@/bot/dynastyStatus") return { getDynastyApiClient: () => { throw new Error("unused"); } };
    if (n === "@/bot/seasonContext") return { getSeasonContextService: () => { throw new Error("unused"); } };
    if (n === "@/lib/supabase/service") return { getSupabaseServiceClient: () => { throw new Error("unused"); } };
    if (n === "./aiOptimizer") return aiOptimizer;
    if (n === "./deterministic") return deterministic;
    if (n === "./rateLimit") return rateLimit;
    if (n === "./rationale") return rationale;
    if (n === "./repository") return repository;
    if (n === "./roster") return roster;
    if (n === "./slots") return slots;
    if (n === "./types") return types;
    throw new Error(n);
  });
  return { types, slots, roster, deterministic, repository, access, service, sessionMod };
}

const { repository, service, access, deterministic, roster: rosterMod, sessionMod } = loadStack();

function makeRosterRows() {
  return [
    {
      player_key: 101,
      team_key: 42,
      first_name: "Fast",
      last_name: "QB",
      jersey: 1,
      position: "QB",
      archetype: "Scrambler",
      overall: 85,
      class_year: "SO",
      redshirt: "None",
      dev_trait: "Star",
      injured: false,
      ratings: { speed: 94, acceleration: 93, throwPower: 90, throwAccuracyShort: 84 },
    },
    {
      player_key: 102,
      team_key: 42,
      first_name: "Pocket",
      last_name: "QB",
      jersey: 12,
      position: "QB",
      archetype: "Field General",
      overall: 92,
      class_year: "SR",
      redshirt: "None",
      dev_trait: "Impact",
      injured: false,
      ratings: { speed: 74, acceleration: 76, throwPower: 95, throwAccuracyShort: 94 },
    },
    {
      player_key: 201,
      team_key: 42,
      first_name: "Speed",
      last_name: "HB",
      jersey: 22,
      position: "HB",
      archetype: "Elusive Back",
      overall: 88,
      class_year: "JR",
      redshirt: "None",
      dev_trait: "Elite",
      injured: false,
      ratings: { speed: 96, acceleration: 95, carrying: 86 },
    },
    {
      player_key: 301,
      team_key: 42,
      first_name: "Slot",
      last_name: "WR",
      jersey: 8,
      position: "WR",
      archetype: "Deep Threat",
      overall: 89,
      class_year: "SO",
      redshirt: "None",
      dev_trait: "Star",
      injured: false,
      ratings: { speed: 95, acceleration: 94, catching: 88 },
    },
  ];
}

function makeViewer(overrides = {}) {
  return {
    discordUserId: "coach-kevin",
    teamKey: 42,
    displayName: "Kevin",
    teamName: "Ohio State",
    readOnly: false,
    isCommissionerPreview: false,
    ...overrides,
  };
}

function makeDeps(repo, rows = makeRosterRows()) {
  let clock = Date.parse("2026-12-24T05:00:00.000Z");
  return {
    repository: repo,
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 3, seasonYear: 2028 }),
    fetchTeamRoster: async () => ({ rows, teamName: "Ohio State", coachDisplayName: "Kevin" }),
    now: () => {
      clock += 1000;
      return clock;
    },
    env: { DEPTH_CHART_AI_ENABLED: "false" },
  };
}

function makeManualSlots(qbOrder) {
  const players = rosterMod.normalizeRoster(makeRosterRows(), 42);
  const base = deterministic.buildDeterministicDepthChart(players, "balanced");
  return { ...base, QB: qbOrder };
}

test("1. Manual save then non-preview optimize with different order snapshots manual order with ai_optimize", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const manual = makeManualSlots([101, 102]);
  const saved = await service.saveManualDepthChart(viewer, { slots: manual, version: 0 }, deps);
  assert.equal(saved.status, 200);

  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: saved.body.version, deterministicOnly: true },
    deps,
  );
  assert.equal(opt.status, 200);
  assert.deepEqual([...opt.body.slots.QB], [102, 101]);
  assert.equal(opt.body.previousOrder.available, true);
  assert.equal(opt.body.previousOrder.reason, "ai_optimize");
  assert.equal(opt.body.previousOrder.wasCustomEdited, true);
  assert.ok(opt.body.previousOrder.savedAt);

  const stored = await repo.getByOwner({
    dynastyId: "default",
    seasonNumber: 3,
    teamKey: 42,
    discordUserId: "coach-kevin",
  });
  assert.deepEqual([...stored.previousSlotsJson.QB], [101, 102]);
  assert.equal(stored.previousIsCustomEdited, true);
  assert.equal(stored.previousReason, "ai_optimize");
});

test("2. Manual save then reset snapshots with previous_reason = reset", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const manual = makeManualSlots([102, 101]);
  const saved = await service.saveManualDepthChart(viewer, { slots: manual, version: 0 }, deps);
  const reset = await service.resetDepthChart(viewer, { version: saved.body.version }, deps);

  assert.equal(reset.status, 200);
  assert.equal(reset.body.previousOrder.available, true);
  assert.equal(reset.body.previousOrder.reason, "reset");
  assert.equal(reset.body.previousOrder.wasCustomEdited, true);
});

test("3. Optimize when incoming order equals current order leaves previous_* unchanged", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const first = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: 0, deterministicOnly: true },
    deps,
  );
  assert.equal(first.body.previousOrder.available, false);

  const second = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: first.body.version, deterministicOnly: true },
    deps,
  );
  assert.equal(second.status, 200);
  assert.equal(second.body.previousOrder.available, false);
});

test("4. Manual -> AI run -> second AI run with another strategy preserves original manual order (rule 4)", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const manual = makeManualSlots([101, 102]);
  const saved = await service.saveManualDepthChart(viewer, { slots: manual, version: 0 }, deps);

  const opt1 = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: saved.body.version, deterministicOnly: true },
    deps,
  );
  assert.equal(opt1.status, 200);

  const opt2 = await service.optimizeDepthChart(
    viewer,
    { strategy: "speed_is_king", version: opt1.body.version, deterministicOnly: true },
    deps,
  );
  assert.equal(opt2.status, 200);

  const stored = await repo.getByOwner({
    dynastyId: "default",
    seasonNumber: 3,
    teamKey: 42,
    discordUserId: "coach-kevin",
  });
  assert.deepEqual([...stored.previousSlotsJson.QB], [101, 102]);
  assert.equal(stored.previousIsCustomEdited, true);
});

test("5. Optimize with previewOnly: true writes nothing and leaves previous unchanged", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const manual = makeManualSlots([101, 102]);
  const saved = await service.saveManualDepthChart(viewer, { slots: manual, version: 0 }, deps);

  const preview = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", previewOnly: true, deterministicOnly: true, version: saved.body.version },
    deps,
  );
  assert.equal(preview.status, 200);
  assert.equal(preview.body.version, saved.body.version);
  assert.equal(preview.body.previousOrder.available, false);
});

test("6. Manual PUT after AI leaves previous unchanged", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const manual1 = makeManualSlots([101, 102]);
  const saved1 = await service.saveManualDepthChart(viewer, { slots: manual1, version: 0 }, deps);
  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: saved1.body.version, deterministicOnly: true },
    deps,
  );
  const manual2 = makeManualSlots([102, 101]);
  const saved2 = await service.saveManualDepthChart(
    viewer,
    { slots: manual2, version: opt.body.version },
    deps,
  );
  assert.equal(saved2.status, 200);
  const stored = await repo.getByOwner({
    dynastyId: "default",
    seasonNumber: 3,
    teamKey: 42,
    discordUserId: "coach-kevin",
  });
  assert.deepEqual([...stored.previousSlotsJson.QB], [101, 102]);
  assert.equal(stored.previousReason, "ai_optimize");
});

test("7. First ever AI insert (no existing row) leaves previous null", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: 0, deterministicOnly: true },
    deps,
  );
  assert.equal(opt.status, 200);
  assert.equal(opt.body.previousOrder.available, false);
  assert.equal(opt.body.previousOrder.savedAt, null);
});

test("8 & 9 & 17 & 18. Revert restores manual order, swaps previous with reason revert, second revert swaps back, and inserts no AI run", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const manual = makeManualSlots([101, 102]);
  const saved = await service.saveManualDepthChart(viewer, { slots: manual, version: 0 }, deps);
  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: saved.body.version, deterministicOnly: true },
    deps,
  );
  const runsBeforeRevert = repo.runs.length;

  const rev1 = await service.revertDepthChart(viewer, { version: opt.body.version }, deps);
  assert.equal(rev1.status, 200);
  assert.deepEqual([...rev1.body.slots.QB], [101, 102]);
  assert.equal(rev1.body.isCustomEdited, true);
  assert.equal(rev1.body.strategy, "balanced");
  assert.equal(rev1.body.version, opt.body.version + 1);
  assert.equal(rev1.body.previousOrder.available, true);
  assert.equal(rev1.body.previousOrder.reason, "revert");
  assert.equal(rev1.body.revert.rosterAdjusted, false);
  assert.equal(repo.runs.length, runsBeforeRevert);

  /* Second revert swaps back to AI order */
  const rev2 = await service.revertDepthChart(viewer, { version: rev1.body.version }, deps);
  assert.equal(rev2.status, 200);
  assert.deepEqual([...rev2.body.slots.QB], [102, 101]);
  assert.equal(rev2.body.isCustomEdited, false);
  assert.equal(rev2.body.strategy, "highest_ovr");
  assert.equal(rev2.body.previousOrder.available, true);
  assert.equal(rev2.body.previousOrder.reason, "revert");
  assert.equal(repo.runs.length, runsBeforeRevert);
});

test("10. Revert with stale version returns 409 with current", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const manual = makeManualSlots([101, 102]);
  const saved = await service.saveManualDepthChart(viewer, { slots: manual, version: 0 }, deps);
  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: saved.body.version, deterministicOnly: true },
    deps,
  );

  const stale = await service.revertDepthChart(viewer, { version: opt.body.version - 1 }, deps);
  assert.equal(stale.status, 409);
  assert.ok(stale.body.current);
  assert.equal(stale.body.current.version, opt.body.version);
});

test("11. Revert with no previous order or no row returns 409", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  const noRow = await service.revertDepthChart(viewer, { version: 0 }, deps);
  assert.equal(noRow.status, 409);
  assert.equal(noRow.body.error, "There is no previous order to revert to.");

  const saved = await service.saveManualDepthChart(
    viewer,
    { slots: makeManualSlots([101, 102]), version: 0 },
    deps,
  );
  const noPrev = await service.revertDepthChart(viewer, { version: saved.body.version }, deps);
  assert.equal(noPrev.status, 409);
  assert.equal(noPrev.body.error, "There is no previous order to revert to.");
});

test("12. Revert with missing or invalid version returns 400", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const viewer = makeViewer();

  for (const bad of [undefined, null, -1, 1.5, "2"]) {
    const res = await service.revertDepthChart(viewer, { version: bad }, deps);
    assert.equal(res.status, 400);
  }
});

test("13 & 14. Access guards: signed out 401, cross-origin/missing Origin 403, ?team= 403, ownership fields 400, coach isolation", async () => {
  const authEnv = {
    DISCORD_APPLICATION_ID: "app-1",
    DISCORD_CLIENT_ID: "cid",
    DISCORD_CLIENT_SECRET: "csec",
    DISCORD_OAUTH_REDIRECT_URI: "https://chaos.example/api/auth/discord/callback",
    DISCORD_GUILD_ID: "guild-1",
    DISCORD_SESSION_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef",
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const token = sessionMod.signSessionCookie("123456789012345678", authEnv.DISCORD_SESSION_SECRET, nowSec);
  const cookieHeader = `${sessionMod.DISCORD_SESSION_COOKIE_NAME}=${token}`;

  const signedOutReq = new Request("https://chaos.example/api/depth-chart/revert", {
    method: "POST",
    headers: { origin: "https://chaos.example", host: "chaos.example" },
  });
  const unauth = await access.requireDepthChartCoach(signedOutReq, {
    mutation: true,
    env: authEnv,
    nowSec,
  });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.status, 401);

  const crossOriginReq = new Request("https://chaos.example/api/depth-chart/revert", {
    method: "POST",
    headers: { origin: "https://evil.example", host: "chaos.example", cookie: cookieHeader },
  });
  const csrfFail = await access.requireDepthChartCoach(crossOriginReq, {
    mutation: true,
    env: authEnv,
    nowSec,
    resolveCoach: async () => ({
      linked: true,
      discordUserId: "123456789012345678",
      displayName: "Kevin",
      teamKey: 42,
      teamName: "Ohio State",
      teamSlug: "ohio-state",
    }),
  });
  assert.equal(csrfFail.ok, false);
  assert.equal(csrfFail.status, 403);

  const teamPreviewReq = new Request("https://chaos.example/api/depth-chart/revert?team=99", {
    method: "POST",
    headers: { origin: "https://chaos.example", host: "chaos.example", cookie: cookieHeader },
  });
  const previewBlocked = await access.requireDepthChartCoach(teamPreviewReq, {
    mutation: true,
    env: authEnv,
    nowSec,
    resolveCoach: async () => ({
      linked: true,
      discordUserId: "123456789012345678",
      displayName: "Rob",
      teamKey: 42,
      teamName: "Ohio State",
      teamSlug: "ohio-state",
    }),
  });
  assert.equal(previewBlocked.ok, false);
  assert.equal(previewBlocked.status, 403);

  assert.ok(access.rejectClientOwnershipFields({ version: 1, teamKey: 99 }));
  assert.ok(access.rejectClientOwnershipFields({ version: 1, discordUserId: "other" }));
  assert.equal(access.rejectClientOwnershipFields({ version: 1 }), null);

  /* Coach isolation: reverting as coach B never touches coach A's chart */
  const repo = new repository.InMemoryDepthChartRepository();
  const deps = makeDeps(repo);
  const coachA = makeViewer({ discordUserId: "coach-a" });
  const coachB = makeViewer({ discordUserId: "coach-b" });
  const sA = await service.saveManualDepthChart(coachA, { slots: makeManualSlots([101, 102]), version: 0 }, deps);
  await service.optimizeDepthChart(coachA, { strategy: "highest_ovr", version: sA.body.version, deterministicOnly: true }, deps);

  const revB = await service.revertDepthChart(coachB, { version: 2 }, deps);
  assert.equal(revB.status, 409);
  assert.equal(revB.body.error, "There is no previous order to revert to.");
});

test("15. Roster changed: player who left roster is dropped and revert.rosterAdjusted = true", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const fullRows = makeRosterRows();
  const deps1 = makeDeps(repo, fullRows);
  const viewer = makeViewer();

  const saved = await service.saveManualDepthChart(
    viewer,
    { slots: makeManualSlots([101, 102]), version: 0 },
    deps1,
  );
  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: saved.body.version, deterministicOnly: true },
    deps1,
  );

  /* Player 101 leaves the roster */
  const shrunkRows = fullRows.filter((r) => r.player_key !== 101);
  const deps2 = makeDeps(repo, shrunkRows);
  const rev = await service.revertDepthChart(viewer, { version: opt.body.version }, deps2);
  assert.equal(rev.status, 200);
  assert.equal(rev.body.revert.rosterAdjusted, true);
  assert.deepEqual([...rev.body.slots.QB], [102]);
});

test("16. Roster changed so every previous player is gone returns 409 and leaves chart unchanged", async () => {
  const repo = new repository.InMemoryDepthChartRepository();
  const fullRows = makeRosterRows();
  const deps1 = makeDeps(repo, fullRows);
  const viewer = makeViewer();

  const saved = await service.saveManualDepthChart(
    viewer,
    { slots: makeManualSlots([101, 102]), version: 0 },
    deps1,
  );
  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", version: saved.body.version, deterministicOnly: true },
    deps1,
  );

  /* Completely new roster with different player keys */
  const brandNewRows = [
    {
      ...fullRows[0],
      player_key: 999,
      first_name: "New",
      last_name: "Guy",
    },
  ];
  const deps2 = makeDeps(repo, brandNewRows);
  const rev = await service.revertDepthChart(viewer, { version: opt.body.version }, deps2);
  assert.equal(rev.status, 409);
  assert.equal(rev.body.error, "Your previous order no longer matches your current roster.");

  const stored = await repo.getByOwner({
    dynastyId: "default",
    seasonNumber: 3,
    teamKey: 42,
    discordUserId: "coach-kevin",
  });
  assert.equal(stored.version, opt.body.version);
});
