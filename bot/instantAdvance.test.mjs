import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../lib/season/testLoader.mjs";

const loader = createTsLoader({
  "@/lib/supabase/service": {
    hasSupabaseServiceCredentials: () => false,
    getSupabaseServiceClient: () => { throw new Error("not used"); },
  },
});

const { runInstantAdvanceCheck } = loader.load("lib/pacing/instantAdvance.ts");
const { InMemoryInstantAdvanceStore } = loader.load("bot/store/instantAdvanceStore.ts");

test("two simultaneous instant checks: one claims, the other joins, exactly one fresh API read", async () => {
  let clock = 1_700_000_000_000;
  const store = new InMemoryInstantAdvanceStore(() => clock);
  let apiReads = 0;
  let resolveRead;
  const readGate = new Promise((r) => { resolveRead = r; });

  const makeDeps = () => ({
    claimCheck: (a) => store.claimCheck(a),
    finishCheck: (a) => store.finishCheck(a),
    readCurrent: async () => {
      apiReads += 1;
      await readGate;
      return { members: { league_id: 1, period: { id: 2, season: 2026 } }, syncRuns: [] };
    },
    getCurrentPeriodInfo: async () => ({ periodKey: "1:2026:2", label: "Week 0", gateState: null }),
    syncFromMembers: async () => ({ changed: false, newLabel: "Week 0", periodKey: "1:2026:2", gateState: null }),
    cooldownSeconds: 60,
    now: () => new Date(clock),
  });

  const first = runInstantAdvanceCheck(
    { dynastyId: "default", source: "button", actorDiscordId: "u1" },
    makeDeps(),
  );
  const second = await runInstantAdvanceCheck(
    { dynastyId: "default", source: "mention", actorDiscordId: "u2" },
    makeDeps(),
  );

  assert.equal(second.outcome, "joined_running");
  assert.match(second.reply, /Already checking the Dynasty API/);

  resolveRead();
  const firstRes = await first;
  assert.equal(firstRes.outcome, "no_change");
  assert.equal(apiReads, 1);
  assert.equal(firstRes.startBurstWatch, true);
});

test("no change starts 60 second cooldown; trigger inside cooldown makes zero API calls and reports remaining seconds", async () => {
  let clock = 1_700_000_000_000;
  const store = new InMemoryInstantAdvanceStore(() => clock);
  let apiReads = 0;

  const deps = {
    claimCheck: (a) => store.claimCheck(a),
    finishCheck: (a) => store.finishCheck(a),
    readCurrent: async () => {
      apiReads += 1;
      return { members: { league_id: 1, period: { id: 1, season: 2026 } }, syncRuns: [] };
    },
    getCurrentPeriodInfo: async () => ({ periodKey: "1:2026:1", label: "Preseason", gateState: null }),
    syncFromMembers: async () => ({ changed: false, newLabel: "Preseason", periodKey: "1:2026:1", gateState: null }),
    cooldownSeconds: 60,
    now: () => new Date(clock),
  };

  const r1 = await runInstantAdvanceCheck({ dynastyId: "default", source: "button", actorDiscordId: "u1" }, deps);
  assert.equal(r1.outcome, "no_change");
  assert.equal(apiReads, 1);

  clock += 20_000;
  const r2 = await runInstantAdvanceCheck({ dynastyId: "default", source: "button", actorDiscordId: "u2" }, deps);
  assert.equal(r2.outcome, "cooldown");
  assert.equal(apiReads, 1);
  assert.match(r2.reply, /Try again in 40 seconds/);
});

test("changed period calls shared sync once; already waiting and already open return exact replies; API error returns error reply", async () => {
  let clock = 1_700_000_000_000;
  const store = new InMemoryInstantAdvanceStore(() => clock);
  let syncCalls = 0;

  const changedRes = await runInstantAdvanceCheck(
    { dynastyId: "default", source: "button", actorDiscordId: "u1" },
    {
      claimCheck: (a) => store.claimCheck(a),
      finishCheck: (a) => store.finishCheck(a),
      readCurrent: async () => ({ members: { league_id: 1, period: { id: 2, season: 2026 } }, syncRuns: [] }),
      getCurrentPeriodInfo: async () => ({ periodKey: "1:2026:1", label: "Preseason", gateState: null }),
      syncFromMembers: async () => {
        syncCalls += 1;
        return { changed: true, newLabel: "Week 0", periodKey: "1:2026:2", gateState: "waiting" };
      },
      cooldownSeconds: 60,
      now: () => new Date(clock),
    },
  );
  assert.equal(changedRes.outcome, "changed");
  assert.equal(syncCalls, 1);
  assert.match(changedRes.reply, /Dynasty API shows Week 0/);

  const alreadyWaiting = await runInstantAdvanceCheck(
    { dynastyId: "default", source: "mention", actorDiscordId: "u2" },
    {
      claimCheck: (a) => store.claimCheck(a),
      finishCheck: (a) => store.finishCheck(a),
      readCurrent: async () => ({ members: { league_id: 1, period: { id: 2, season: 2026 } }, syncRuns: [] }),
      getCurrentPeriodInfo: async () => ({ periodKey: "1:2026:2", label: "Week 0", gateState: "waiting" }),
      syncFromMembers: async () => ({ changed: false, newLabel: "Week 0", periodKey: "1:2026:2", gateState: "waiting" }),
      cooldownSeconds: 60,
      now: () => new Date(clock),
    },
  );
  assert.equal(alreadyWaiting.outcome, "already_detected");
  assert.match(alreadyWaiting.reply, /already detected/);

  clock += 20_000;
  const alreadyOpen = await runInstantAdvanceCheck(
    { dynastyId: "default", source: "button", actorDiscordId: "u3" },
    {
      claimCheck: (a) => store.claimCheck(a),
      finishCheck: (a) => store.finishCheck(a),
      readCurrent: async () => ({ members: { league_id: 1, period: { id: 2, season: 2026 } }, syncRuns: [] }),
      getCurrentPeriodInfo: async () => ({ periodKey: "1:2026:2", label: "Week 0", gateState: "open" }),
      syncFromMembers: async () => ({ changed: false, newLabel: "Week 0", periodKey: "1:2026:2", gateState: "open" }),
      cooldownSeconds: 60,
      now: () => new Date(clock),
    },
  );
  assert.equal(alreadyOpen.outcome, "already_open");
  assert.match(alreadyOpen.reply, /We're already in Week 0/);

  clock += 70_000;
  const errRes = await runInstantAdvanceCheck(
    { dynastyId: "default", source: "button", actorDiscordId: "u4" },
    {
      claimCheck: (a) => store.claimCheck(a),
      finishCheck: (a) => store.finishCheck(a),
      readCurrent: async () => { throw new Error("429 Too Many Requests"); },
      getCurrentPeriodInfo: async () => ({ periodKey: "1:2026:2", label: "Week 0", gateState: "open" }),
      syncFromMembers: async () => ({ changed: false, newLabel: "Week 0", periodKey: "1:2026:2", gateState: "open" }),
      cooldownSeconds: 60,
      now: () => new Date(clock),
    },
  );
  assert.equal(errRes.outcome, "error");
  assert.match(errRes.reply, /couldn't reach the Dynasty API/);
});

test("instant advance button replies ephemerally with empty allowedMentions.parse", async () => {
  const replies = [];
  const edits = [];
  const btnLoader = createTsLoader({
    "@/bot/config": { isInstantAdvanceEnabled: () => true },
    "@/bot/logger": { logError: () => {} },
    "@/bot/instantAdvance": {
      triggerInstantAdvanceCheck: async () => ({
        outcome: "no_change",
        reply: "Dynasty API still shows Week 0.",
        startBurstWatch: true,
      }),
    },
  });
  const { handleInstantAdvanceButton, buildWeekAdvancedActionRow } = btnLoader.load("bot/instantAdvanceButtons.ts");
  const row = buildWeekAdvancedActionRow("1:2026:2").toJSON();
  assert.equal(row.components[0].custom_id, "instant-advance:card:1:2026:2");
  assert.equal(row.components[0].label, "Week Advanced");

  const handled = await handleInstantAdvanceButton({
    customId: "instant-advance:status",
    user: { id: "coach-1" },
    client: {},
    reply: async (p) => replies.push(p),
    editReply: async (p) => edits.push(p),
  });
  assert.equal(handled, true);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].ephemeral, true);
  assert.deepEqual(replies[0].allowedMentions, { parse: [] });
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0].allowedMentions, { parse: [] });
});
