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
    process: { env: {} },
  })(exports, requireImpl);
  return exports;
}

function loadRouteStack() {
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

  return { sessionMod, access, service, repository, deterministic, roster };
}

const FULL_ENV = {
  DISCORD_CLIENT_ID: "123",
  DISCORD_CLIENT_SECRET: "sec",
  DISCORD_OAUTH_REDIRECT_URI: "https://chaos.example.com/api/auth/discord/callback",
  DISCORD_SESSION_SECRET: "secret-at-least-32-characters-long-123456",
  DISCORD_BOT_TOKEN: "bot-token",
  DISCORD_GUILD_ID: "1262440958897688688",
  DISCORD_COMMISSIONER_ROLE_ID: "1270857109885423758",
};

function makeSessionCookie(sessionMod, uid) {
  const token = sessionMod.signSessionCookie(uid, FULL_ENV.DISCORD_SESSION_SECRET);
  return `${sessionMod.DISCORD_SESSION_COOKIE_NAME}=${token}`;
}

function makeRows(teamKey, ids) {
  return ids.map((id, idx) => ({
    player_key: id,
    team_key: teamKey,
    name: `Player ${id}`,
    jersey: idx + 1,
    position: idx < 2 ? "QB" : "WR",
    archetype: "Balanced",
    overall: 85 - idx,
    class_year: "JR",
    redshirt: "NE",
    redshirted: false,
    dev_trait: "Star",
    injured: false,
    ratings: { speed: 90 - idx, acceleration: 88, throwPower: 90 },
  }));
}

test("Test 15: GET signed out 401, unconfigured 503, unlinked 403, linked coach gets own team only", async () => {
  const { sessionMod, access, service, repository } = loadRouteStack();

  /* Unconfigured -> 503 */
  const unconf = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart"),
    { mutation: false, env: {}, hasSupabaseCredentials: () => true },
  );
  assert.equal(unconf.ok, false);
  assert.equal(unconf.status, 503);

  /* Signed out -> 401 */
  const signedOut = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart"),
    { mutation: false, env: FULL_ENV, hasSupabaseCredentials: () => true },
  );
  assert.equal(signedOut.ok, false);
  assert.equal(signedOut.status, 401);

  /* Unlinked -> 403 */
  const cookie = makeSessionCookie(sessionMod, "111111111111111111");
  const unlinked = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart", { headers: { cookie } }),
    {
      mutation: false,
      env: FULL_ENV,
      hasSupabaseCredentials: () => true,
      resolveCoach: async () => ({
        configured: true,
        signedIn: true,
        discordUserId: "111111111111111111",
        displayName: "Guest",
        teamKey: null,
        teamName: null,
        teamSlug: null,
        logoSlug: null,
        isCommissioner: false,
      }),
    },
  );
  assert.equal(unlinked.ok, false);
  assert.equal(unlinked.status, 403);

  /* Linked coach -> 200 own team only */
  const linkedCookie = makeSessionCookie(sessionMod, "222222222222222222");
  const linked = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart", { headers: { cookie: linkedCookie } }),
    {
      mutation: false,
      env: FULL_ENV,
      hasSupabaseCredentials: () => true,
      resolveCoach: async () => ({
        configured: true,
        signedIn: true,
        discordUserId: "222222222222222222",
        displayName: "JPATT",
        teamKey: 100,
        teamName: "Ohio State",
        teamSlug: "ohio-state",
        logoSlug: "ohio-state",
        isCommissioner: false,
      }),
    },
  );
  assert.equal(linked.ok, true);
  assert.equal(linked.teamKey, 100);
  assert.equal(linked.displayName, "JPATT");

  const repo = new repository.InMemoryDepthChartRepository();
  const state = await service.getDepthChartState(linked, {
    repository: repo,
    fetchTeamRoster: async (tk) => ({ rows: makeRows(tk, [1, 2, 3, 4]), teamName: "Ohio State" }),
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 1, seasonYear: 2026 }),
  });
  assert.equal(state.ok, true);
  assert.equal(state.body.team.teamKey, 100);
  assert.equal(state.body.team.coachDisplayName, "JPATT");
});

test("Test 16: client supplied teamKey or discordUserId on PUT, optimize, reset returns 400", () => {
  const { access } = loadRouteStack();
  assert.ok(access.rejectClientOwnershipFields({ slots: {}, version: 1, teamKey: 200 }));
  assert.ok(access.rejectClientOwnershipFields({ strategy: "balanced", version: 1, discordUserId: "other" }));
  assert.ok(access.rejectClientOwnershipFields({ version: 1, team_key: 200 }));
  assert.equal(access.rejectClientOwnershipFields({ version: 1, slots: {} }), null);
});

test("Test 17: cross coach isolation ensures coach A never reads or writes coach B rows", async () => {
  const { service, repository } = loadRouteStack();
  const repo = new repository.InMemoryDepthChartRepository();
  const rowsA = makeRows(100, [1, 2, 3, 4]);
  const rowsB = makeRows(200, [50, 51, 52, 53]);

  const coachA = {
    discordUserId: "coach-A",
    teamKey: 100,
    displayName: "Coach A",
    teamName: "Team A",
    readOnly: false,
    isCommissionerPreview: false,
  };
  const coachB = {
    discordUserId: "coach-B",
    teamKey: 200,
    displayName: "Coach B",
    teamName: "Team B",
    readOnly: false,
    isCommissionerPreview: false,
  };

  const deps = {
    repository: repo,
    fetchTeamRoster: async (tk) => ({
      rows: tk === 100 ? rowsA : rowsB,
      teamName: tk === 100 ? "Team A" : "Team B",
    }),
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 1, seasonYear: 2026 }),
  };

  const saveA = await service.saveManualDepthChart(
    coachA,
    { slots: { QB: [2, 1], WR: [3, 4] }, version: 0 },
    deps,
  );
  assert.equal(saveA.ok, true);
  assert.deepEqual([...saveA.body.slots.QB], [2, 1]);

  const getB = await service.getDepthChartState(coachB, deps);
  assert.equal(getB.ok, true);
  assert.equal(getB.body.version, 0);
  assert.deepEqual([...getB.body.slots.QB], [50, 51]);
});

test("Test 18: Commissioner ?team read only works, non-commissioner ?team 403, commissioner mutation on another team 403", async () => {
  const { sessionMod, access } = loadRouteStack();
  const commCookie = makeSessionCookie(sessionMod, "444444444444444444");
  const coachCookie = makeSessionCookie(sessionMod, "333333333333333333");

  const viewerStub = {
    configured: true,
    signedIn: true,
    discordUserId: "444444444444444444",
    displayName: "Commish",
    teamKey: 100,
    teamName: "Team 100",
    teamSlug: "team-100",
    logoSlug: null,
    isCommissioner: true,
  };

  /* Commissioner GET ?team=200 -> readOnly: true */
  const commGet = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart?team=200", {
      headers: { cookie: commCookie },
    }),
    {
      mutation: false,
      env: FULL_ENV,
      hasSupabaseCredentials: () => true,
      resolveCoach: async () => viewerStub,
      lookupCommissionerMember: async () => ({
        status: "member",
        roles: [FULL_ENV.DISCORD_COMMISSIONER_ROLE_ID],
      }),
    },
  );
  assert.equal(commGet.ok, true);
  assert.equal(commGet.teamKey, 200);
  assert.equal(commGet.readOnly, true);

  /* Non-commissioner GET ?team=200 -> 403 */
  const nonCommGet = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart?team=200", {
      headers: { cookie: coachCookie },
    }),
    {
      mutation: false,
      env: FULL_ENV,
      hasSupabaseCredentials: () => true,
      resolveCoach: async () => ({ ...viewerStub, discordUserId: "333333333333333333", isCommissioner: false }),
      lookupCommissionerMember: async () => ({ status: "member", roles: [] }),
    },
  );
  assert.equal(nonCommGet.ok, false);
  assert.equal(nonCommGet.status, 403);

  /* Commissioner mutation with ?team=200 -> 403 */
  const commMut = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart?team=200", {
      method: "PUT",
      headers: {
        cookie: commCookie,
        origin: "https://chaos.example.com",
        "sec-fetch-site": "same-origin",
      },
    }),
    {
      mutation: true,
      env: FULL_ENV,
      hasSupabaseCredentials: () => true,
      resolveCoach: async () => viewerStub,
    },
  );
  assert.equal(commMut.ok, false);
  assert.equal(commMut.status, 403);
});

test("Test 19: same origin blocks PUT/POST without Origin or with cross-site Sec-Fetch-Site with 403", async () => {
  const { sessionMod, access } = loadRouteStack();
  const cookie = makeSessionCookie(sessionMod, "222222222222222222");

  const noOrigin = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart", {
      method: "PUT",
      headers: { cookie },
    }),
    { mutation: true, env: FULL_ENV, hasSupabaseCredentials: () => true },
  );
  assert.equal(noOrigin.ok, false);
  assert.equal(noOrigin.status, 403);

  const crossSite = await access.requireDepthChartCoach(
    new Request("https://chaos.example.com/api/depth-chart/optimize", {
      method: "POST",
      headers: {
        cookie,
        origin: "https://evil.example.com",
        "sec-fetch-site": "cross-site",
      },
    }),
    { mutation: true, env: FULL_ENV, hasSupabaseCredentials: () => true },
  );
  assert.equal(crossSite.ok, false);
  assert.equal(crossSite.status, 403);
});

test("Test 20: PUT invalid player or slot returns 400 and stale version returns 409", async () => {
  const { service, repository } = loadRouteStack();
  const repo = new repository.InMemoryDepthChartRepository();
  const rows = makeRows(100, [1, 2, 3, 4]);
  const viewer = {
    discordUserId: "222222222222222222",
    teamKey: 100,
    displayName: "Coach 1",
    teamName: "Team 100",
    readOnly: false,
    isCommissionerPreview: false,
  };
  const deps = {
    repository: repo,
    fetchTeamRoster: async () => ({ rows, teamName: "Team 100" }),
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 1, seasonYear: 2026 }),
  };

  /* Unknown slot -> 400 */
  const badSlot = await service.saveManualDepthChart(
    viewer,
    { slots: { NOT_A_SLOT: [1] }, version: 0 },
    deps,
  );
  assert.equal(badSlot.ok, false);
  assert.equal(badSlot.status, 400);

  /* Ineligible player (WR at QB) -> 400 */
  const badPlayer = await service.saveManualDepthChart(
    viewer,
    { slots: { QB: [3] }, version: 0 },
    deps,
  );
  assert.equal(badPlayer.ok, false);
  assert.equal(badPlayer.status, 400);

  /* Valid save -> version 1 */
  const okSave = await service.saveManualDepthChart(
    viewer,
    { slots: { QB: [2, 1], WR: [3, 4] }, version: 0 },
    deps,
  );
  assert.equal(okSave.ok, true);
  assert.equal(okSave.body.version, 1);

  /* Stale version 0 -> 409 */
  const stale = await service.saveManualDepthChart(
    viewer,
    { slots: { QB: [1, 2], WR: [3, 4] }, version: 0 },
    deps,
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.ok(stale.body.current);
});

test("Test 21: reset restores ai_slots_json and clears is_custom_edited", async () => {
  const { service, repository } = loadRouteStack();
  const repo = new repository.InMemoryDepthChartRepository();
  const rows = makeRows(100, [1, 2, 3, 4]);
  const viewer = {
    discordUserId: "222222222222222222",
    teamKey: 100,
    displayName: "Coach 1",
    teamName: "Team 100",
    readOnly: false,
    isCommissionerPreview: false,
  };
  const deps = {
    repository: repo,
    fetchTeamRoster: async () => ({ rows, teamName: "Team 100" }),
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 1, seasonYear: 2026 }),
  };

  /* Deterministic optimize sets ai_slots_json (QB: [1, 2]) */
  const opt = await service.optimizeDepthChart(
    viewer,
    { strategy: "highest_ovr", deterministicOnly: true, version: 0 },
    deps,
  );
  assert.equal(opt.ok, true);
  assert.deepEqual([...opt.body.slots.QB], [1, 2]);

  /* Manual edit reverses QB -> [2, 1] */
  const manual = await service.saveManualDepthChart(
    viewer,
    { slots: { QB: [2, 1], WR: [3, 4] }, version: 1 },
    deps,
  );
  assert.equal(manual.ok, true);
  assert.equal(manual.body.isCustomEdited, true);
  assert.deepEqual([...manual.body.slots.QB], [2, 1]);

  /* Reset restores ai_slots_json -> QB: [1, 2] and isCustomEdited: false */
  const reset = await service.resetDepthChart(viewer, { version: 2 }, deps);
  assert.equal(reset.ok, true);
  assert.equal(reset.body.isCustomEdited, false);
  assert.deepEqual([...reset.body.slots.QB], [1, 2]);
});

test("Test 22: roster change reconciliation on GET removes departed players", async () => {
  const { service, repository } = loadRouteStack();
  const repo = new repository.InMemoryDepthChartRepository();
  let currentRows = makeRows(100, [1, 2, 3, 4]);
  const viewer = {
    discordUserId: "222222222222222222",
    teamKey: 100,
    displayName: "Coach 1",
    teamName: "Team 100",
    readOnly: false,
    isCommissionerPreview: false,
  };
  const deps = {
    repository: repo,
    fetchTeamRoster: async () => ({ rows: currentRows, teamName: "Team 100" }),
    getActiveSeason: async () => ({ dynastyId: "default", seasonNumber: 1, seasonYear: 2026 }),
  };

  await service.saveManualDepthChart(
    viewer,
    { slots: { QB: [1, 2], WR: [3, 4] }, version: 0 },
    deps,
  );

  /* Player 1 departs roster */
  currentRows = makeRows(100, [2, 3, 4]);
  const after = await service.getDepthChartState(viewer, deps);
  assert.equal(after.ok, true);
  assert.equal(after.body.slots.QB.includes(1), false);
  assert.ok(after.body.slots.QB.includes(2));
});
