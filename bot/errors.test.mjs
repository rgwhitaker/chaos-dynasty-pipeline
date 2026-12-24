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

test("command error sanitization hides internal Grok errors and keeps UserFacingError messages", async () => {
  const errorsMod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./errors.ts", import.meta.url))}\n})`, { console })(
    errorsMod.exports, () => { throw new Error("unexpected"); }, errorsMod,
  );
  const { UserFacingError, userErrorMessage } = errorsMod.exports;

  assert.equal(
    userErrorMessage(new Error('Grok API error (500 Internal): {"secret":"leak"}'), "Generic fallback."),
    "Generic fallback.",
  );
  assert.equal(
    userErrorMessage(new UserFacingError("Downloading the video timed out. Please try again."), "Generic fallback."),
    "Downloading the video timed out. Please try again.",
  );

  // Verify processVideo command sanitizes unexpected errors and keeps UserFacingError
  let thrownErr = new Error('Grok API error (500 Server Error): {"body":"raw"}');
  const logged = [];
  const cmdMod = { exports: {} };
  const deps = {
    "discord.js": nodeRequire("discord.js"),
    "@/bot/boxScore": { processVideoBoxScore: async () => { throw thrownErr; } },
    "@/bot/errors": errorsMod.exports,
    "@/bot/logger": { logError: (...args) => logged.push(args) },
    "@/bot/ui/boxScoreMessage": { buildBoxScoreEmbed: async () => ({}) },
  };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./commands/processVideo.ts", import.meta.url))}\n})`, { console })(
    cmdMod.exports,
    (name) => (name in deps ? deps[name] : nodeRequire(name)),
    cmdMod,
  );

  const edits = [];
  const interaction = {
    options: {
      getAttachment: () => ({ url: "https://x/v.mp4", name: "v.mp4", contentType: "video/mp4", size: 100 }),
      getInteger: () => null,
    },
    deferReply: async () => {},
    editReply: async (payload) => edits.push(payload),
  };

  await cmdMod.exports.processVideoCommand.execute(interaction);
  assert.doesNotMatch(edits[0].content, /Grok API error/);
  assert.match(edits[0].content, /couldn't process that video/);
  assert.equal(logged.length, 1);

  thrownErr = new UserFacingError("Downloading the video timed out. Please try again.");
  await cmdMod.exports.processVideoCommand.execute(interaction);
  assert.match(edits[1].content, /Downloading the video timed out/);
});

test("stopScheduler and stopOnedriveMonitor clear their intervals when stopDiscordBot runs", async () => {
  const cleared = [];
  const fakeTimers = [];
  const fakeSetInterval = () => {
    const handle = { id: fakeTimers.length + 1, unref() {} };
    fakeTimers.push(handle);
    return handle;
  };
  const fakeClearInterval = (h) => cleared.push(h);

  // Load scheduler in shared context
  const sharedCtx = {
    console,
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
    Map, Set, Promise, Math,
  };
  sharedCtx.globalThis = sharedCtx;

  const schedMod = { exports: {} };
  const schedDeps = {
    "@/lib/text/noDashes": { installDiscordNoDashGuard: () => {} },
      "@/bot/config": { getDynastyApiKey: () => "key", areMatchupPreviewsEnabled: () => false, getLeagueConfig: () => ({ dynastyId: "default" }), isSyncGateEnabled: () => false, isOrganicPacingEnabled: () => false },
    "@/bot/logger": { logBot: () => {}, logError: () => {} },
    "@/bot/memory": { pruneExpiredMemories: async () => {} },
    "@/bot/statusDashboard": { updateStatusDashboard: async () => {} },
    "@/bot/dynastyStatus": { getDynastyStatusSnapshot: async () => ({ response: {} }) },
    "@/bot/dynastyWeekSync": { getApiPeriodKey: () => "1:2026:1", syncDynastyWeekFromSnapshot: async () => {} },
    "@/bot/dynastyAdvanceNotifications": { processDynastyAdvanceNotifications: async () => {} },
    "@/bot/dynastyEarlyAdvance": { processDynastyEarlyAdvance: async () => {} },
    "@/bot/rosterAnalysis": { processRosterAnalysis: async () => {} },
    "@/bot/recruiting": { processRecruitingNews: async () => {} },
    "@/bot/elo": { syncEloRankings: async () => {} },
    "@/bot/records": { processLeagueRecordBook: async () => ({ skipped: true, candidatesEvaluated: 0, recordsUpserted: 0, eventsRecorded: 0, alertsPosted: 0 }) },
    "@/bot/weekAnnouncementDelivery": { processWeekAnnouncements: async () => {} },
    "@/bot/instantAdvance": { stopAllBurstWatches: () => {} },
    "@/bot/requesterShipNotifier": { processRequesterShipNotifications: async () => ({ notified: 0, skipped: 0, failed: 0 }) },
      "@/bot/scheduledDrops": { processScheduledDrops: async () => ({ dispatched: 0, staleMarked: 0 }) },
    "@/bot/syncGate": { ensureSyncGateTickRunning: () => {}, evaluateActiveGates: async () => ({ evaluated: 0, waitingRemaining: 0 }), isPeriodGateWaiting: async () => false, openOrSupersedeGateForTransition: async () => ({}), stopSyncGateTick: () => {} },
    "@/bot/time": { MS_PER_MINUTE: 60_000 },
  };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./scheduler.ts", import.meta.url))}\n})`, sharedCtx)(
    schedMod.exports, (n) => schedDeps[n], schedMod,
  );

  const monMod = { exports: {} };
  const monDeps = {
    "@/bot/channels": { fetchSendableTextChannel: async () => undefined },
    "@/bot/config": {
      getOnedriveConfig: () => ({ clientId: "c", clientSecret: "s", tenantId: "t", monitoredPath: "X", pollIntervalMs: 60_000 }),
      getOnedriveNotifyChannelId: () => undefined,
      isOnedriveConfigured: () => true,
    },
    "@/bot/logger": { logBot: () => {}, logWarn: () => {}, logError: () => {} },
    "@/bot/store/botStateStore": { getBotStateStore: () => ({ getOnedriveDeltaLink: async () => undefined, setOnedriveDeltaLink: async () => {} }) },
    "@/bot/store/extractedDataStore": { getExtractedDataStore: () => ({ hasProcessedPath: async () => false }) },
    "@/lib/grok/screenshot": { generateScreenshotData: async () => ({}) },
    "@/lib/onedrive/client": { OnedriveHttpError: Error, fetchDelta: async () => ({ items: [], deltaLink: "d" }), listChildrenRecursive: async () => [], downloadItemAsDataUrl: async () => "", itemRelativePath: () => "", moveItem: async () => {} },
    "@/lib/onedrive/pathParser": { inferScreenshotMeta: () => ({}), isSupportedImage: () => false },
  };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./onedrive/monitor.ts", import.meta.url))}\n})`, sharedCtx)(
    monMod.exports, (n) => monDeps[n], monMod,
  );

  schedMod.exports.startScheduler({});
  monMod.exports.startOnedriveMonitor({});
  assert.equal(fakeTimers.length, 4); // 3 scheduler timers + 1 monitor timer

  // Load client.ts and invoke stopDiscordBot()
  let destroyed = false;
  sharedCtx.discordClient = { destroy: async () => { destroyed = true; } };
  sharedCtx.discordBotStarted = true;

  const clientMod = { exports: {} };
  const clientDeps = {
    "@/bot/config": {},
    "@/bot/logger": { logBot: () => {}, logWarn: () => {}, logError: () => {} },
    "@/bot/scheduler": schedMod.exports,
    "@/bot/onedrive/monitor": monMod.exports,
  };
  vm.runInNewContext(`(function(exports, require, module) {${transpile(new URL("./client.ts", import.meta.url))}\n})`, sharedCtx)(
    clientMod.exports, (n) => clientDeps[n] ?? {}, clientMod,
  );

  await clientMod.exports.stopDiscordBot();
  assert.equal(destroyed, true);
  assert.equal(cleared.length, 4);
  assert.deepEqual(cleared, fakeTimers);
});
