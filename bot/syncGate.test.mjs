import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../lib/season/testLoader.mjs";

const loader = createTsLoader({
  "@/lib/supabase/service": {
    hasSupabaseServiceCredentials: () => false,
    getSupabaseServiceClient: () => { throw new Error("not used"); },
  },
  "@/bot/commissionerNotifications": { notifyCommissioners: async () => true },
  "@/bot/dynastyStatus": {
    getDynastyApiClient: () => { throw new Error("not used"); },
    getDynastyStatusSnapshot: async () => { throw new Error("not used"); },
  },
  "@/bot/analyticsRecompute": { recomputeCfbAnalyticsForGate: async () => {} },
  "@/bot/periodSnapshots": { capturePeriodSnapshotsForGate: async () => {} },
  "@/bot/elo": { syncEloRankings: async () => {} },
  "@/bot/records": { processLeagueRecordBook: async () => ({}) },
  "@/bot/seasonContext": {
    getSeasonContextService: () => ({
      getActiveSeasonContext: async () => ({ effectiveDeadline: { kind: "none" } }),
    }),
  },
  "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
  "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
  "@/bot/store/blitzRoomStore": {
    getBlitzRoomStore: () => ({
      cancelQueuedEpisodesForPriorPeriods: async () => 0,
      countPostedRecordBookAlertsForWeek: async () => 0,
      countPostedBlitzXpostsForWeek: async () => 0,
    }),
  },
  "@/bot/store/recordBookStore": {
    getRecordBookStore: () => ({ listPendingEvents: async () => [] }),
  },
  "@/bot/logger": { logBot: () => {}, logError: () => {}, logWarn: () => {} },
});

const { InMemorySyncGateStore, SYNC_GATE_COLUMNS } = loader.load("bot/store/syncGateStore.ts");
const { InMemoryScheduledDropStore } = loader.load("bot/store/scheduledDropStore.ts");
const {
  openOrSupersedeGateForTransition,
  evaluateSingleGate,
  executeGateRelease,
} = loader.load("bot/syncGate.ts");

test("newer period supersedes older waiting gate and cancels stale drops and prior Blitz episodes", async () => {
  const gateStore = new InMemorySyncGateStore(() => new Date("2026-09-10T15:00:00Z"));
  const dropStore = new InMemoryScheduledDropStore(() => new Date("2026-09-10T15:00:00Z"));
  await dropStore.insertPlannedDrops([
    {
      dynastyId: "default",
      periodKey: "1:2026:1",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 1,
      phase: "regular",
      kind: "blitz_episode",
      slot: 0,
      sourceRef: null,
      scheduledFor: "2026-09-10T20:00:00Z",
      status: "scheduled",
    },
  ]);

  let canceledBlitz = 0;
  const g1 = await openOrSupersedeGateForTransition(null, {
    dynastyId: "default",
    periodKey: "1:2026:1",
    transitionId: 1,
    seasonYear: 2026,
    weekIndex: 1,
    phase: "regular",
    apiPeriodId: 1,
    periodFirstSeenAt: "2026-09-10T14:55:00Z",
    detectedBy: "poll",
  }, { gateStore, dropStore, cancelPriorBlitzEpisodes: async () => 0 });

  const g2 = await openOrSupersedeGateForTransition(null, {
    dynastyId: "default",
    periodKey: "1:2026:2",
    transitionId: 2,
    seasonYear: 2026,
    weekIndex: 2,
    phase: "regular",
    apiPeriodId: 2,
    periodFirstSeenAt: "2026-09-10T15:00:00Z",
    detectedBy: "instant_button",
  }, {
    gateStore,
    dropStore,
    cancelPriorBlitzEpisodes: async () => { canceledBlitz += 1; return 1; },
  });

  const g1After = await gateStore.getGateByPeriod("default", "1:2026:1");
  assert.equal(g1After.state, "superseded");
  assert.equal(g2.state, "waiting");
  assert.equal(canceledBlitz, 1);

  const oldDrops = await dropStore.listDropsForPeriod("default", "1:2026:1");
  assert.equal(oldDrops[0].status, "canceled_early_advance");
  assert.notEqual(g1.id, g2.id);
});

test("executeGateRelease posts lobby card once, status card once, and plans drops once even if called twice", async () => {
  const now = new Date("2026-09-10T15:00:00Z");
  const gateStore = new InMemorySyncGateStore(() => now);
  const dropStore = new InMemoryScheduledDropStore(() => now);
  const gate = await gateStore.upsertGate({
    dynastyId: "default",
    periodKey: "1:2026:2",
    transitionId: 2,
    seasonYear: 2026,
    weekIndex: 1,
    phase: "regular",
    apiPeriodId: 2,
    periodFirstSeenAt: "2026-09-10T14:55:00Z",
    detectedBy: "poll",
    deadlineAt: "2026-09-10T15:20:00Z",
  });
  const openGate = await gateStore.updateGate(gate.id, { state: "open", openedAt: now.toISOString() });

  let lobbyPosts = 0;
  let statusUpdates = 0;
  let silentRuns = 0;

  const deps = {
    gateStore,
    dropStore,
    now: () => now,
    postLobbyAnnouncements: async () => { lobbyPosts += 1; },
    refreshStatusDashboard: async () => { statusUpdates += 1; },
    runSilentComputations: async () => { silentRuns += 1; },
    getEffectiveDeadline: async () => new Date("2026-09-13T15:00:00Z"),
    getSharedCapCounts: async () => ({ recordBookPosted: 0, blitzPosted: 0, pendingRecordBook: 0 }),
  };

  const first = await executeGateRelease({}, openGate, deps);
  await executeGateRelease({}, first, deps);

  assert.equal(lobbyPosts, 1);
  assert.equal(statusUpdates, 1);
  assert.ok(silentRuns >= 1);
  const drops = await dropStore.listDropsForPeriod("default", "1:2026:2");
  assert.equal(drops.length, 4); // 1 blitz_episode + 2 blitz_xpost + 1 rumor_mill
});

test("degraded 20-minute fallback posts only advance and status cards, DMs Commissioner once, and plans zero drops until recovery", async () => {
  let clock = new Date("2026-09-10T15:00:00Z");
  const gateStore = new InMemorySyncGateStore(() => clock);
  const dropStore = new InMemoryScheduledDropStore(() => clock);

  const gate = await gateStore.upsertGate({
    dynastyId: "default",
    periodKey: "1:2026:2",
    transitionId: 2,
    seasonYear: 2026,
    weekIndex: 1,
    phase: "regular",
    apiPeriodId: 2,
    periodFirstSeenAt: "2026-09-10T14:55:00Z",
    detectedBy: "poll",
    deadlineAt: "2026-09-10T15:20:00Z",
  });

  let lobbyPosts = 0;
  let statusUpdates = 0;
  const dmMessages = [];

  clock = new Date("2026-09-10T15:21:00Z");
  const degraded = await evaluateSingleGate({}, gate, {
    gateStore,
    dropStore,
    now: () => clock,
    probe: {
      checkReadiness: async () => ({
        syncRuns: [],
        snapshotPeriodId: 2,
        scheduleGameCount: 0,
        rosterPeriodByTeamKey: new Map(),
        expectedUserTeamKeys: [101],
      }),
    },
    postLobbyAnnouncements: async () => { lobbyPosts += 1; },
    refreshStatusDashboard: async () => { statusUpdates += 1; },
    runSilentComputations: async () => {},
    notifyCommissioner: async (_c, _l, _p, _k, msg) => { dmMessages.push(msg); return true; },
  });

  assert.equal(degraded.state, "released_degraded");
  assert.equal(lobbyPosts, 1);
  assert.equal(statusUpdates, 1);
  assert.equal(dmMessages.length, 1);
  assert.match(dmMessages[0], /has not finished after 20 minutes/);
  assert.equal((await dropStore.listDropsForPeriod("default", "1:2026:2")).length, 0);
});

test("SYNC_GATE_COLUMNS only selects real columns defined in migration 20261223000020", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261223000020_instant_sync_and_organic_pacing.sql", import.meta.url),
    "utf8",
  );
  for (const col of SYNC_GATE_COLUMNS.split(",").map((c) => c.trim())) {
    assert.match(sql, new RegExp("\\b" + col + "\\b"), `Missing column ${col} in 000020 migration`);
  }
});

test("full gate release calls analytics recompute after Elo and before drop planning", async () => {
  const gateStore = new InMemorySyncGateStore(() => new Date("2026-09-10T15:00:00Z"));
  const dropStore = new InMemoryScheduledDropStore(() => new Date("2026-09-10T15:00:00Z"));
  const gate = await openOrSupersedeGateForTransition(null, {
    dynastyId: "default",
    periodKey: "1:2026:2",
    transitionId: 10,
    seasonYear: 2026,
    weekIndex: 2,
    phase: "regular",
    apiPeriodId: 2,
    periodFirstSeenAt: "2026-09-10T14:55:00Z",
    detectedBy: "poll",
  }, { gateStore, dropStore, cancelPriorBlitzEpisodes: async () => 0 });
  const openGate = await gateStore.updateGate(gate.id, { state: "open", openedAt: "2026-09-10T15:00:00Z" });

  const order = [];
  const origInsert = dropStore.insertPlannedDrops.bind(dropStore);
  dropStore.insertPlannedDrops = async (drops) => {
    order.push("drops");
    return origInsert(drops);
  };

  await executeGateRelease(null, openGate, {
    gateStore,
    dropStore,
    now: () => new Date("2026-09-10T15:00:00Z"),
    postLobbyAnnouncements: async () => { order.push("lobby"); },
    refreshStatusDashboard: async () => { order.push("status"); },
    syncEloOnRelease: async () => { order.push("elo"); },
    processRecordBookOnRelease: async () => { order.push("records"); },
    recomputeAnalytics: async () => { order.push("analytics"); },
    getEffectiveDeadline: async () => null,
    getSharedCapCounts: async () => ({ recordBookPosted: 0, blitzPosted: 0, pendingRecordBook: 0 }),
  });

  assert.ok(order.indexOf("elo") < order.indexOf("analytics"));
  assert.ok(order.indexOf("analytics") < order.indexOf("drops"));
});

test("analytics recompute rejection is non-fatal and gate release still completes drops", async () => {
  const gateStore = new InMemorySyncGateStore(() => new Date("2026-09-10T15:00:00Z"));
  const dropStore = new InMemoryScheduledDropStore(() => new Date("2026-09-10T15:00:00Z"));
  const gate = await openOrSupersedeGateForTransition(null, {
    dynastyId: "default",
    periodKey: "1:2026:3",
    transitionId: 11,
    seasonYear: 2026,
    weekIndex: 3,
    phase: "regular",
    apiPeriodId: 3,
    periodFirstSeenAt: "2026-09-10T14:55:00Z",
    detectedBy: "poll",
  }, { gateStore, dropStore, cancelPriorBlitzEpisodes: async () => 0 });
  const openGate = await gateStore.updateGate(gate.id, { state: "open", openedAt: "2026-09-10T15:00:00Z" });

  const released = await executeGateRelease(null, openGate, {
    gateStore,
    dropStore,
    now: () => new Date("2026-09-10T15:00:00Z"),
    postLobbyAnnouncements: async () => {},
    refreshStatusDashboard: async () => {},
    syncEloOnRelease: async () => {},
    processRecordBookOnRelease: async () => {},
    recomputeAnalytics: async () => { throw new Error("simulated analytics failure"); },
    getEffectiveDeadline: async () => null,
    getSharedCapCounts: async () => ({ recordBookPosted: 0, blitzPosted: 0, pendingRecordBook: 0 }),
  });

  assert.ok(released.dropsPlannedAt);
  assert.ok(released.fanoutCompletedAt);
});

test("degraded release does not call analytics recompute", async () => {
  const gateStore = new InMemorySyncGateStore(() => new Date("2026-09-10T15:00:00Z"));
  const dropStore = new InMemoryScheduledDropStore(() => new Date("2026-09-10T15:00:00Z"));
  const gate = await openOrSupersedeGateForTransition(null, {
    dynastyId: "default",
    periodKey: "1:2026:4",
    transitionId: 12,
    seasonYear: 2026,
    weekIndex: 4,
    phase: "regular",
    apiPeriodId: 4,
    periodFirstSeenAt: "2026-09-10T14:55:00Z",
    detectedBy: "poll",
  }, { gateStore, dropStore, cancelPriorBlitzEpisodes: async () => 0 });
  const degradedGate = await gateStore.updateGate(gate.id, { state: "released_degraded", degradedAt: "2026-09-10T15:30:00Z" });

  let analyticsCalls = 0;
  await executeGateRelease(null, degradedGate, {
    gateStore,
    dropStore,
    now: () => new Date("2026-09-10T15:30:00Z"),
    postLobbyAnnouncements: async () => {},
    refreshStatusDashboard: async () => {},
    syncEloOnRelease: async () => {},
    processRecordBookOnRelease: async () => {},
    recomputeAnalytics: async () => { analyticsCalls += 1; },
  });

  assert.equal(analyticsCalls, 0);
});

test("full gate release plans the blitz_episode for now and dispatches due drops as its final step", async () => {
  const now = new Date("2026-12-24T07:00:00Z"); // 2:00 AM EST
  const gateStore = new InMemorySyncGateStore(() => now);
  const dropStore = new InMemoryScheduledDropStore(() => now);
  const gate = await gateStore.upsertGate({
    dynastyId: "default",
    periodKey: "5659488:2026:4340",
    transitionId: 3,
    seasonYear: 2026,
    weekIndex: 2,
    phase: "regular",
    apiPeriodId: 4340,
    periodFirstSeenAt: "2026-12-24T06:55:00Z",
    detectedBy: "poll",
    deadlineAt: null,
  });
  const openGate = await gateStore.updateGate(gate.id, { state: "open", openedAt: now.toISOString() });
  const order = [];
  await executeGateRelease({}, openGate, {
    gateStore,
    dropStore,
    now: () => now,
    postLobbyAnnouncements: async () => { order.push("lobby"); },
    refreshStatusDashboard: async () => { order.push("status"); },
    runSilentComputations: async () => { order.push("silent"); },
    getEffectiveDeadline: async () => null,
    getSharedCapCounts: async () => ({ recordBookPosted: 0, blitzPosted: 0, pendingRecordBook: 1 }),
    dispatchDueDrops: async () => {
      const drops = await dropStore.listDropsForPeriod("default", "5659488:2026:4340");
      const blitz = drops.find((d) => d.kind === "blitz_episode");
      order.push("dispatch:" + (blitz ? Date.parse(blitz.scheduledFor) === now.getTime() : "missing"));
    },
  });
  assert.equal(order[order.length - 1], "dispatch:true");
  assert.ok(order.indexOf("silent") < order.length - 1);
});
