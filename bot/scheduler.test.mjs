import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

test("API polling synchronizes, checks early advance, and does not overlap", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const callbacks = [];
  const calls = [];
  let release;
  const firstSnapshot = new Promise((resolve) => { release = resolve; });
  let fetchCount = 0;
  const snapshot = { response: {} };
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => false, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: (...args) => calls.push(["error", ...args]) },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async (_client, value) => calls.push(["dashboard", value]) },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: () => {
      fetchCount++;
      return fetchCount === 1 ? firstSnapshot : Promise.resolve(snapshot);
    } },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async (_client, value) => calls.push(["sync", value]) },
    "@/bot/dynastyAdvanceNotifications": { processDynastyAdvanceNotifications: async () => {} },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async (_client, value) => calls.push(["advance", value]) },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async (_client, value) => calls.push(["rosters", value]) },
    "@/bot/recruiting": { processRecruitingNews: async (_client, value) => calls.push(["recruiting", value]) },
    "@/bot/records": { processLeagueRecordBook: async () => ({ skipped: true, candidatesEvaluated: 0, recordsUpserted: 0, eventsRecorded: 0, alertsPosted: 0 }) },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => ({ processed: 0 }) },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => {} },
    "@/bot/newsletter": { processScheduledNewsletter: async () => {} },
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": { syncEloRankings: async (_client, value) => {
      calls.push(["elo", value]);
      throw new Error("Elo unavailable");
    } },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  const context = {
    console,
    setInterval: (callback, interval) => {
      callbacks.push({ callback, interval });
      return { unref() {} };
    },
  };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, context)(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });

  exports.startScheduler({});
  const poll = callbacks.find((timer) => timer.interval === 5 * 60_000).callback;
  poll();
  assert.equal(fetchCount, 1);
  release(snapshot);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.map(([name]) => name), ["sync", "elo", "error", "advance", "dashboard", "rosters", "recruiting"]);
  poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCount, 2);
  assert.deepEqual(calls.map(([name]) => name), [
    "sync", "elo", "error", "advance", "dashboard", "rosters", "recruiting",
    "sync", "elo", "error", "advance", "dashboard", "rosters", "recruiting",
  ]);
});

test("announcement retries run independently of failed API polls and do not overlap", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const callbacks = [];
  let release;
  let deliveryCalls = 0;
  const blocked = new Promise((resolve) => { release = resolve; });
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => false, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: () => {} },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => { throw new Error("offline"); } },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": {},
    "@/bot/dynastyAdvanceNotifications": {},
    "@/bot/dynastyEarlyAdvance": {},
    "@/bot/rosterAnalysis": {},
    "@/bot/recruiting": {},
    "@/bot/records": { processLeagueRecordBook: async () => ({ skipped: true, candidatesEvaluated: 0, recordsUpserted: 0, eventsRecorded: 0, alertsPosted: 0 }) },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => ({ processed: 0 }) },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => {} },
    "@/bot/newsletter": {},
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": {},
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {
      deliveryCalls++;
      if (deliveryCalls === 1) await blocked;
    } },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console, setInterval: (callback, interval) => {
      callbacks.push({ callback, interval });
      return { unref() {} };
    },
  })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  exports.startScheduler({});
  const retry = callbacks.find((timer) => timer.interval === 30_000).callback;
  retry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(deliveryCalls, 1);
  release();
  await new Promise((resolve) => setImmediate(resolve));
  retry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(deliveryCalls, 2);
});

test("enabled matchup previews run without blocking early-advance and dashboard updates", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const callbacks = [];
  const calls = [];
  let releasePreview;
  const blockedPreview = new Promise((resolve) => { releasePreview = resolve; });
  const snapshot = { response: {} };
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => true, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: (...args) => calls.push(["error", ...args]) },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => calls.push(["dashboard"]) },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => snapshot },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async () => calls.push(["sync"]) },
    "@/bot/dynastyAdvanceNotifications": { processDynastyAdvanceNotifications: async () => {} },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async () => calls.push(["advance"]) },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async () => calls.push(["rosters"]) },
    "@/bot/newsletter": { processScheduledNewsletter: async () => {} },
    "@/bot/recruiting": { processRecruitingNews: async () => calls.push(["recruiting"]) },
    "@/bot/records": { processLeagueRecordBook: async () => ({ skipped: true, candidatesEvaluated: 0, recordsUpserted: 0, eventsRecorded: 0, alertsPosted: 0 }) },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => ({ processed: 0 }) },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => {} },
    "@/bot/newsletter": { processScheduledNewsletter: async () => calls.push(["newsletter"]) },
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": { syncEloRankings: async () => {} },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
    "@/bot/matchups": { generateAndPostMatchups: async () => {
      calls.push(["matchups"]);
      await blockedPreview;
      return { posted: 1 };
    } },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    setInterval: (callback, interval) => {
      callbacks.push({ callback, interval });
      return { unref() {} };
    },
  })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });

  exports.startScheduler({});
  await new Promise((resolve) => setImmediate(resolve));
  const completedCalls = calls.map(([name]) => name);
  assert.ok(completedCalls.includes("matchups"));
  assert.ok(completedCalls.includes("advance"));
  assert.ok(completedCalls.includes("dashboard"));
  assert.ok(completedCalls.includes("rosters"));
  releasePreview();
});

test("recruiting news hook is awaited inside the poll so later phases and the podcast wait for it", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const callbacks = [];
  let recruitingStarted = false;
  let releaseRecruiting;
  const blockedRecruiting = new Promise((resolve) => { releaseRecruiting = resolve; });
  let pollCount = 0;
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => false, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: () => {} },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => { pollCount++; return { response: {} }; } },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async () => {} },
    "@/bot/dynastyAdvanceNotifications": { processDynastyAdvanceNotifications: async () => {} },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async () => {} },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async () => {} },
    "@/bot/recruiting": { processRecruitingNews: async () => { recruitingStarted = true; await blockedRecruiting; } },
    "@/bot/records": { processLeagueRecordBook: async () => ({ skipped: true, candidatesEvaluated: 0, recordsUpserted: 0, eventsRecorded: 0, alertsPosted: 0 }) },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => ({ processed: 0 }) },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => {} },
    "@/bot/newsletter": { processScheduledNewsletter: async () => {} },
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": { syncEloRankings: async () => {} },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    setInterval: (callback, interval) => {
      callbacks.push({ callback, interval });
      return { unref() {} };
    },
  })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  exports.startScheduler({});
  const poll = callbacks.find((t) => t.interval === 5 * 60_000).callback;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(recruitingStarted, true);
  assert.equal(pollCount, 1);
  // While recruiting is still pending, the poll is still running, so an overlapping poll is skipped.
  poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pollCount, 1);
  releaseRecruiting();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  // Once recruiting finishes, the poll completes and the next poll runs normally.
  poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pollCount, 2);
});

test("newsletter hook is awaited before the podcast, is overlap-guarded, and logs errors without breaking the poll", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const callbacks = [];
  const errors = [];
  let newsletterCalls = 0;
  let releaseFirst;
  const firstBlocked = new Promise((resolve) => { releaseFirst = resolve; });
  let pollCount = 0;
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => false, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: (...args) => errors.push(args) },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => { pollCount++; return { response: {} }; } },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async () => {} },
    "@/bot/dynastyAdvanceNotifications": { processDynastyAdvanceNotifications: async () => {} },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async () => {} },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async () => {} },
    "@/bot/recruiting": { processRecruitingNews: async () => {} },
    "@/bot/records": { processLeagueRecordBook: async () => ({ skipped: true, candidatesEvaluated: 0, recordsUpserted: 0, eventsRecorded: 0, alertsPosted: 0 }) },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => ({ processed: 0 }) },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => {} },
    "@/bot/newsletter": {
      processScheduledNewsletter: async () => {
        newsletterCalls += 1;
        if (newsletterCalls === 1) {
          await firstBlocked;
          throw new Error("boom newsletter");
        }
      },
    },
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": { syncEloRankings: async () => {} },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    setInterval: (callback, interval) => {
      callbacks.push({ callback, interval });
      return { unref() {} };
    },
  })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });

  exports.startScheduler({});
  const poll = callbacks.find((t) => t.interval === 5 * 60_000).callback;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pollCount, 1);
  assert.equal(newsletterCalls, 1);

  // The Daily Drive is not awaited, so the poll finishes while it runs, and the newsletter guard blocks re-entry
  poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pollCount, 2);
  assert.equal(newsletterCalls, 1);

  // Release first call which throws -> error is logged, guard resets
  releaseFirst();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(errors.length, 1);
  assert.match(String(errors[0][0]), /Daily Drive/i);

  // Third poll after error can run newsletter again
  poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(newsletterCalls, 2);
});

test("poll calls processDynastyAdvanceNotifications and logs errors without stopping dashboard updates", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const calls = [];
  const snapshot = { response: {} };
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => false, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: (...args) => calls.push(["error", ...args]) },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async (_c, value) => calls.push(["dashboard", value]) },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => snapshot },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async () => calls.push(["sync"]) },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async () => calls.push(["early-advance"]) },
    "@/bot/dynastyAdvanceNotifications": {
      processDynastyAdvanceNotifications: async (_c, value) => {
        calls.push(["notifications", value]);
        throw new Error("notification boom");
      },
    },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async () => {} },
    "@/bot/newsletter": { processScheduledNewsletter: async () => {} },
    "@/bot/recruiting": { processRecruitingNews: async () => {} },
    "@/bot/records": { processLeagueRecordBook: async () => ({ skipped: true, candidatesEvaluated: 0, recordsUpserted: 0, eventsRecorded: 0, alertsPosted: 0 }) },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => ({ processed: 0 }) },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => {} },
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": { syncEloRankings: async () => {} },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  const ctx = {
    console,
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
  };
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, ctx)(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  exports.startScheduler({});
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(calls.some((c) => c[0] === "notifications" && c[1] === snapshot));
  assert.ok(calls.some((c) => c[0] === "error" && String(c[1]).includes("advance notifications")));
  assert.ok(calls.some((c) => c[0] === "dashboard" && c[1] === snapshot));
  // Ensure notifications ran before dashboard
  const notifIndex = calls.findIndex((c) => c[0] === "notifications");
  const dashIndex = calls.findIndex((c) => c[0] === "dashboard");
  assert.ok(notifIndex < dashIndex);
});

test("advance poll runs silent syncs, then advance card and persistent card, then league updates, then the podcast last", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const calls = [];
  const snapshot = { response: {} };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => true, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: (...args) => calls.push(["error", String(args[0])]) },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => calls.push(["dashboard"]) },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => snapshot },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async () => calls.push(["sync"]) },
    "@/bot/dynastyAdvanceNotifications": { processDynastyAdvanceNotifications: async () => calls.push(["notifications"]) },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async () => calls.push(["early-advance"]) },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async () => { calls.push(["rosters"]); throw new Error("roster boom"); } },
    "@/bot/recruiting": { processRecruitingNews: async () => calls.push(["recruiting"]) },
    "@/bot/records": { processLeagueRecordBook: async () => { calls.push(["records"]); } },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => { calls.push(["podcast"]); return { processed: 0 }; } },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => calls.push(["xposts"]) },
    "@/bot/newsletter": { processScheduledNewsletter: async () => calls.push(["newsletter"]) },
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": { syncEloRankings: async () => calls.push(["elo"]) },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => calls.push(["announce"]) },
    "@/bot/matchups": { generateAndPostMatchups: async () => { calls.push(["matchups"]); return { posted: 0 }; } },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
  })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  exports.startScheduler({});
  for (let i = 0; i < 20; i++) await tick();
  const order = calls.map(([name]) => name).filter((name) => name !== "error");
  const firstPoll = order.slice(order.indexOf("sync"));
  assert.deepEqual(firstPoll, [
    // Phase 1: silent syncs
    "sync", "elo", "early-advance", "notifications",
    // Phase 2: advance card and persistent card
    "announce", "dashboard",
    // Phase 3: secondary league updates (roster failure does not block the rest)
    "records", "newsletter", "rosters", "matchups", "recruiting", "xposts",
    // Phase 4: podcast last
    "podcast",
  ]);
  // The 30 second announcement retry never starts the podcast on its own.
  assert.equal(order.filter((name) => name === "podcast").length, 1);
  assert.ok(calls.some(([name, label]) => name === "error" && /roster analysis/.test(label)));
});

test("30 second announcement retries never run the podcast worker while Dynasty API polling is enabled", async () => {
  const source = readFileSync(new URL("./scheduler.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const callbacks = [];
  let podcastCalls = 0;
  let releasePoll;
  const blockedPoll = new Promise((resolve) => { releasePoll = resolve; });
  const deps = {
    "@/bot/config": { getDynastyApiKey: () => "configured", areMatchupPreviewsEnabled: () => false, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: () => {} },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => { await blockedPoll; return { response: {} }; } },
    "@/bot/seasonContext": { syncSeasonContextFromSnapshot: async () => {}, retryRecentSeasonTransitionFailures: async () => {} },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async () => {} },
    "@/bot/dynastyAdvanceNotifications": { processDynastyAdvanceNotifications: async () => {} },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async () => {} },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async () => {} },
    "@/bot/recruiting": { processRecruitingNews: async () => {} },
    "@/bot/records": { processLeagueRecordBook: async () => ({}) },
    "@/bot/blitzRoom": { processBlitzEpisodes: async () => { podcastCalls++; return { processed: 0 }; } },
    "@/bot/blitzRoomXposts": { processBlitzXposts: async () => {} },
    "@/bot/newsletter": { processScheduledNewsletter: async () => {} },
    "@/bot/analyticsRecompute": { maybeCatchUpCfbAnalytics: async () => {} },
        "@/bot/periodSnapshots": { maybeCatchUpPeriodSnapshots: async () => {} },
    "@/bot/elo": { syncEloRankings: async () => {} },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
    "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
    "@/bot/watchParty": { processWatchPartyLive: async () => {} },
    "@/bot/pvpScheduler": { processPvpSchedulerTick: async () => {}, processPvpSchedulerFastTick: async () => {} },
  };
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    setInterval: (callback, interval) => {
      callbacks.push({ callback, interval });
      return { unref() {} };
    },
  })(exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error(`Unexpected dependency: ${name}`);
  });
  exports.startScheduler({});
  const retry = callbacks.find((timer) => timer.interval === 30_000).callback;
  for (let i = 0; i < 3; i++) {
    retry();
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(podcastCalls, 0);
  releasePoll();
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(podcastCalls, 1);
});
