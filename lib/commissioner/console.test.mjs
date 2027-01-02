import { createTsLoader } from "../season/testLoader.mjs";
import assert from "node:assert/strict";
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
    Date,
    Intl,
    process: { env: {} },
  })(exports, requireImpl);
  return exports;
}

const etTimeMod = compileTs(new URL("./etTime.ts", import.meta.url), (n) => {
  throw new Error(n);
});

const coachNameMod = compileTs(
  new URL("../../lib/dynasty/coachName.ts", import.meta.url),
  (n) => {
    throw new Error(n);
  },
);

const effectiveDeadlineMod = compileTs(
  new URL("../../bot/effectiveDeadline.ts", import.meta.url),
  (n) => {
    throw new Error(n);
  },
);

const dynastyMembersStub = {
  isDynastySyncAccount: (m) => m.user_name.toLowerCase() === "pc-sync-01",
  listActiveHumanCoaches: (members) =>
    members.filter((m) => m.user_name.toLowerCase() !== "pc-sync-01"),
  resolveCoachDisplayName: ({ displayName, userName }) => displayName || userName,
};

const dynastyReadinessMod = compileTs(
  new URL("../../bot/dynastyReadiness.ts", import.meta.url),
  (name) => {
    if (name === "@/bot/dynastyMembers") return dynastyMembersStub;
    throw new Error(name);
  },
);

const readyOverrideMod = compileTs(new URL("./readyOverride.ts", import.meta.url), (name) => {
  if (name === "@/bot/dynastyMembers") return dynastyMembersStub;
  if (name === "@/bot/dynastyReadiness") return dynastyReadinessMod;
  if (name === "@/bot/dynastyStatus") return { getDynastyApiClient: () => ({}) };
  if (name === "@/bot/dynastyWeekSync") {
    return { getApiPeriodKey: (m) => `${m.league_id}:${m.season}:${m.period.id}` };
  }
  if (name === "@/bot/store/dynastyAdvanceStore") return { getDynastyAdvanceStore: () => ({}) };
  if (name === "@/bot/store/dynastyMemberLinks") return { getDynastyMemberLinkStore: () => ({}) };
  if (name === "./botClient") return { getReadyProcessDiscordClient: () => null };
  if (name === "./etTime") return etTimeMod;
  throw new Error(name);
});

const timerOverrideMod = compileTs(new URL("./timerOverride.ts", import.meta.url), (name) => {
  if (name === "@/bot/effectiveDeadline") return effectiveDeadlineMod;
  if (name === "@/bot/store/dynastyAdvanceStore") return { getDynastyAdvanceStore: () => ({}) };
  if (name === "@/bot/store/readyStore") return { getReadyStore: () => ({}) };
  if (name === "./botClient") return { getReadyProcessDiscordClient: () => null };
  if (name === "./etTime") return etTimeMod;
  throw new Error(name);
});

const freshReadMod = compileTs(new URL("./freshRead.ts", import.meta.url), (name) => {
  if (name === "@/bot/config") return { getLeagueConfig: () => ({ dynastyId: "chaos-1" }) };
  if (name === "@/bot/dynastyStatus") return { getDynastyApiClient: () => ({}) };
  if (name === "@/bot/instantAdvance") return { triggerInstantAdvanceCheck: async () => ({}) };
  if (name === "@/lib/pacing/dynastySyncProbe") return { createDynastySyncProbe: () => ({}) };
  if (name === "@/lib/supabase/service") {
    return { hasSupabaseServiceCredentials: () => false, getSupabaseServiceClient: () => ({}) };
  }
  if (name === "./botClient") return { getReadyProcessDiscordClient: () => null };
  if (name === "./etTime") return etTimeMod;
  throw new Error(name);
});

const displayNamesMod = compileTs(new URL("./displayNames.ts", import.meta.url), (name) => {
  if (name === "@/bot/dynastyMembers") return dynastyMembersStub;
  if (name === "@/bot/dynastyStatus") return { getDynastyApiClient: () => ({}) };
  if (name === "@/bot/store/dynastyMemberLinks") return { getDynastyMemberLinkStore: () => ({}) };
  if (name === "@/lib/dynasty/coachName") return coachNameMod;
  throw new Error(name);
});

const MEMBERS = {
  league_id: 7,
  season: 2026,
  period: { id: 10, name: "Week 1", first_seen_at: "2026-12-23T00:00:00Z" },
  data: [
    { user_id: 1, user_name: "rgwhitaker", team_key: 1, team_name: "Alabama", ready_to_advance: false },
    { user_id: 2, user_name: "JPATT", team_key: 2, team_name: "Ohio State", ready_to_advance: true },
    { user_id: 3, user_name: "unlinked_coach", team_key: 3, team_name: "Georgia", ready_to_advance: false },
    { user_id: 99, user_name: "pc-sync-01", team_key: 99, team_name: "Sync", ready_to_advance: false },
  ],
};

const LINKS = [
  { discordUserId: "11111111111111111", leagueId: 7, memberUserId: 1, teamKey: 1, displayName: "Rob" },
  { discordUserId: "22222222222222222", leagueId: 7, memberUserId: 2, teamKey: 2, displayName: null },
];

test("ready toggle writes coach linked Discord id, rejects unlinked 409 and pc-sync-01 404, and notes in-game ready", async () => {
  const decls = [];
  const logs = [];
  const deps = {
    loadMembers: async () => MEMBERS,
    listLinks: async () => LINKS,
    listDeclarations: async () => [...decls],
    setDeclaration: async (_l, _p, memberUserId, discordUserId, ready) => {
      const idx = decls.findIndex((d) => d.memberUserId === memberUserId);
      if (ready) {
        if (idx >= 0) decls[idx] = { memberUserId, discordUserId };
        else decls.push({ memberUserId, discordUserId });
      } else if (idx >= 0) {
        decls.splice(idx, 1);
      }
    },
    refreshDiscordSideEffects: async () => {},
    logLine: (p) => logs.push(p),
  };

  // Mark linked coach ready using coach's own Discord id
  const r1 = await readyOverrideMod.toggleCoachReady(
    { memberUserId: 1, ready: true, actorDiscordId: "99999999999999999" },
    deps,
  );
  assert.equal(r1.ok, true);
  assert.equal(r1.coach.ready, true);
  assert.equal(decls[0].discordUserId, "11111111111111111");
  assert.equal(logs.length, 1);

  // Unlinked coach -> 409
  const r2 = await readyOverrideMod.toggleCoachReady(
    { memberUserId: 3, ready: true, actorDiscordId: "99999999999999999" },
    deps,
  );
  assert.equal(r2.ok, false);
  assert.equal(r2.status, 409);

  // pc-sync-01 -> 404
  const r3 = await readyOverrideMod.toggleCoachReady(
    { memberUserId: 99, ready: true, actorDiscordId: "99999999999999999" },
    deps,
  );
  assert.equal(r3.ok, false);
  assert.equal(r3.status, 404);

  // Clearing while ready in game keeps ready=true and returns explanatory note
  const r4 = await readyOverrideMod.toggleCoachReady(
    { memberUserId: 2, ready: false, actorDiscordId: "99999999999999999" },
    deps,
  );
  assert.equal(r4.ok, true);
  assert.equal(r4.coach.ready, true);
  assert.equal(r4.note, "Ready in game, cannot be cleared from Discord or the web.");
});

test("timer override enforces apiPeriodKey, extend math, pause/clear 409 guards, and reason dash check", async () => {
  const now = new Date("2026-12-23T18:00:00.000Z");
  const baseWeek = {
    weekNumber: 1,
    weekName: "Week 1",
    isGameWeek: true,
    apiPeriodKey: "7:2026:10",
    deadline: "2026-12-25T18:00:00.000Z",
    startedAt: "2026-12-23T12:00:00.000Z",
    overrideActive: false,
    overridePaused: false,
    overrideDeadlineSet: false,
  };

  // Null apiPeriodKey -> 409
  const unsynced = await timerOverrideMod.applyWebTimerOverride(
    { kind: "pause", actorDiscordId: "11111111111111111" },
    { getWeekState: async () => ({ ...baseWeek, apiPeriodKey: undefined }), now: () => now },
  );
  assert.equal(unsynced.ok, false);
  assert.equal(unsynced.status, 409);

  // Reason with double hyphen or em dash -> 400
  const badReason = await timerOverrideMod.applyWebTimerOverride(
    { kind: "pause", actorDiscordId: "11111111111111111", reason: `delay ${"-".repeat(2)} travel` },
    { getWeekState: async () => baseWeek, now: () => now },
  );
  assert.equal(badReason.ok, false);
  assert.equal(badReason.status, 400);

  // Extend computes from effective deadline and resets notifications
  let appliedInput = null;
  let resetCalls = 0;
  const ext = await timerOverrideMod.applyWebTimerOverride(
    { kind: "extend", extendHours: 12, actorDiscordId: "11111111111111111", reason: "Travel" },
    {
      getWeekState: async () => baseWeek,
      getEarlyAdvance: async () => ({}),
      applyCommissionerOverride: async (arg) => {
        appliedInput = arg;
        return {
          before: baseWeek,
          after: { ...baseWeek, deadline: arg.deadline, overrideActive: true, overrideDeadlineSet: true },
          auditId: 77,
        };
      },
      resetDeadlineNotifications: async () => {
        resetCalls++;
      },
      refreshStatusDashboard: async () => {},
      now: () => now,
    },
  );
  assert.equal(ext.ok, true);
  assert.equal(ext.auditId, 77);
  assert.equal(appliedInput.deadline, "2026-12-26T06:00:00.000Z");
  assert.equal(resetCalls, 1);

  // Pause when already paused -> 409
  const pausedErr = await timerOverrideMod.applyWebTimerOverride(
    { kind: "pause", actorDiscordId: "11111111111111111" },
    {
      getWeekState: async () => ({ ...baseWeek, overridePaused: true }),
      getEarlyAdvance: async () => ({}),
      now: () => now,
    },
  );
  assert.equal(pausedErr.ok, false);
  assert.equal(pausedErr.status, 409);

  // Clear when inactive -> 409
  const clearErr = await timerOverrideMod.applyWebTimerOverride(
    { kind: "clear", actorDiscordId: "11111111111111111" },
    {
      getWeekState: async () => ({ ...baseWeek, overrideActive: false }),
      getEarlyAdvance: async () => ({}),
      now: () => now,
    },
  );
  assert.equal(clearErr.ok, false);
  assert.equal(clearErr.status, 409);
});

test("fresh read passes source button, maps all outcomes, and returns 503 with sync runs when bot is not ready", async () => {
  const sampleRuns = [
    {
      kind: "light",
      status: "completed",
      trigger: "scheduled",
      started_at: "2026-12-23T22:00:00.000Z",
      finished_at: "2026-12-23T22:00:05.000Z",
    },
  ];

  // Bot not ready -> 503 with sync runs
  const offline = await freshReadMod.runWebFreshRead("11111111111111111", {
    getReadyClient: () => null,
    readSyncRuns: async () => sampleRuns,
    loadCheckRow: async () => null,
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.status, 503);
  assert.equal(offline.syncRuns.length, 1);

  // Bot ready -> calls triggerCheck with source: "button"
  let receivedSource = null;
  const online = await freshReadMod.runWebFreshRead("11111111111111111", {
    getReadyClient: () => ({ isReady: () => true }),
    triggerCheck: async (args) => {
      receivedSource = args.source;
      return { outcome: "no_change", reply: "No change yet.", startBurstWatch: false };
    },
    readSyncRuns: async () => sampleRuns,
    loadCheckRow: async () => null,
  });
  assert.equal(online.ok, true);
  assert.equal(receivedSource, "button");
  assert.equal(online.message, "No change yet");

  // Outcome mapping
  assert.equal(
    freshReadMod.mapInstantAdvanceOutcome({
      outcome: "changed",
      reply: "Syncing for **Week 2** now.",
    }),
    "New week detected: Week 2",
  );
  assert.equal(
    freshReadMod.mapInstantAdvanceOutcome({ outcome: "already_detected", reply: "" }),
    "This week was already detected",
  );
  assert.equal(
    freshReadMod.mapInstantAdvanceOutcome({ outcome: "joined_running", reply: "" }),
    "A check is already running",
  );
  assert.equal(
    freshReadMod.mapInstantAdvanceOutcome({ outcome: "cooldown", reply: "Try again in 45s" }, 45),
    "Checked recently, try again in 45 seconds",
  );
  assert.equal(
    freshReadMod.mapInstantAdvanceOutcome({ outcome: "error", reply: "" }),
    "Could not read the Dynasty API",
  );
});

test("display name validation and update rules", async () => {
  assert.deepEqual({ ...displayNamesMod.validateCoachDisplayName("Rob") }, { ok: true, value: "Rob" });
  assert.deepEqual({ ...displayNamesMod.validateCoachDisplayName("JPATT") }, { ok: true, value: "JPATT" });
  assert.deepEqual({ ...displayNamesMod.validateCoachDisplayName("   ") }, { ok: true, value: null });
  assert.deepEqual({ ...displayNamesMod.validateCoachDisplayName(null) }, { ok: true, value: null });

  assert.equal(displayNamesMod.validateCoachDisplayName("A".repeat(33)).ok, false);
  assert.equal(displayNamesMod.validateCoachDisplayName(`Rob${"-".repeat(2)}W`).ok, false);
  assert.equal(displayNamesMod.validateCoachDisplayName("Rob-W").ok, false);
  assert.equal(displayNamesMod.validateCoachDisplayName("Rob\u2013W").ok, false);
  assert.equal(displayNamesMod.validateCoachDisplayName("Rob\u2014W").ok, false);
  assert.equal(displayNamesMod.validateCoachDisplayName("@Rob").ok, false);
  assert.equal(displayNamesMod.validateCoachDisplayName("<Rob>").ok, false);
  assert.equal(displayNamesMod.validateCoachDisplayName("pc-sync-01").ok, false);

  const saved = [];
  const okRes = await displayNamesMod.updateCoachDisplayName(
    { memberUserId: 1, displayName: "Coach Rob" },
    {
      loadMembers: async () => MEMBERS,
      setDisplayName: async (l, m, v) => {
        saved.push({ l, m, v });
        return true;
      },
    },
  );
  assert.equal(okRes.ok, true);
  assert.deepEqual(saved, [{ l: 7, m: 1, v: "Coach Rob" }]);

  // Unknown or pc-sync-01 member -> 404
  const syncRes = await displayNamesMod.updateCoachDisplayName(
    { memberUserId: 99, displayName: "Sync" },
    { loadMembers: async () => MEMBERS, setDisplayName: async () => true },
  );
  assert.equal(syncRes.ok, false);
  assert.equal(syncRes.status, 404);
});

test("formatEtDateTime formats EST, EDT, and UTC midnight with ET suffix", () => {
  const estMidnight = etTimeMod.formatEtDateTime("2026-12-24T01:30:00.000Z");
  assert.ok(estMidnight.includes("Dec 23, 2026"));
  assert.ok(estMidnight.includes("8:30 PM ET"));

  const edtSample = etTimeMod.formatEtDateTime("2026-07-04T20:15:00.000Z");
  assert.ok(edtSample.includes("Jul 4, 2026"));
  assert.ok(edtSample.includes("4:15 PM ET"));
});

test("stealth check: SiteNav NAV_LINKS has no /commissioner or /admin, and robots.ts disallows them", () => {
  const siteNavSource = readFileSync(
    new URL("../../components/SiteNav.tsx", import.meta.url),
    "utf8",
  );
  assert.equal(siteNavSource.includes("/commissioner"), false);
  assert.equal(siteNavSource.includes("/admin"), false);
  const navConfig = createTsLoader().load("lib/website/navConfig.ts");
  for (const viewer of [null, { configured: true, signedIn: true, isCommissioner: false }, { configured: true, signedIn: true, isCommissioner: true }]) {
    const topNav = JSON.stringify(navConfig.getVisibleNavGroups(viewer));
    assert.equal(topNav.includes("/commissioner"), false);
    assert.equal(topNav.includes("/admin"), false);
  }

  const robotsSource = readFileSync(
    new URL("../../app/robots.ts", import.meta.url),
    "utf8",
  );
  assert.equal(robotsSource.includes('"/commissioner"'), true);
  assert.equal(robotsSource.includes('"/api/commissioner"'), true);
  assert.equal(robotsSource.includes('"/api/auth"'), true);
  assert.equal(robotsSource.includes('"/admin"'), true);
});

test("easternLocalInputToIso reads datetime-local input as Eastern Time", () => {
  assert.equal(etTimeMod.easternLocalInputToIso("2026-12-24T20:30"), "2026-12-25T01:30:00.000Z");
  assert.equal(etTimeMod.easternLocalInputToIso("2026-07-04T16:15"), "2026-07-04T20:15:00.000Z");
  assert.equal(etTimeMod.easternLocalInputToIso("2026-12-24T20:30:15"), "2026-12-25T01:30:15.000Z");
  assert.equal(etTimeMod.easternLocalInputToIso(""), null);
  assert.equal(etTimeMod.easternLocalInputToIso("not a date"), null);
  assert.equal(etTimeMod.easternLocalInputToIso("2026-02-30T10:00"), null);
  assert.equal(etTimeMod.easternLocalInputToIso("2026-03-08T02:30"), null);
});
