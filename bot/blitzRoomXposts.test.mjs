import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
    Buffer, Promise, process, Intl,
  })(mod.exports, (name) => {
    if (name in deps) return deps[name];
    throw new Error("Unexpected dependency: " + name);
  }, mod);
  return mod.exports;
}

const personalities = loadTs("../lib/commentary/personalities.ts");
const rotation = loadTs("../lib/commentary/rotation.ts");
const elo = loadTs("../lib/elo.ts");
const weekSchedule = loadTs("../lib/weekSchedule.ts");
const mode = loadTs("../lib/blitzRoom/mode.ts", { "@/lib/elo": elo, "@/lib/weekSchedule": weekSchedule });
const xposts = loadTs("../lib/blitzRoom/xposts.ts", {
  "@/lib/commentary/personalities": personalities,
  "@/lib/commentary/rotation": rotation,
  "./mode": mode,
});
const storeMod = loadTs("./store/blitzRoomStore.ts", {
  "node:crypto": await import("node:crypto"),
  "@/lib/supabase/service": {},
});

const HOUR = 60 * 60 * 1000;
const weekStart = Date.parse("2026-12-23T18:00:00Z");

test("staggered Blitz Room X-post times are deterministic, inside the week window, and at least 12 hours apart", () => {
  const deadline = weekStart + 48 * HOUR;
  const base = { leagueId: 7, seasonYear: 2026, periodKey: "2026:4", slotCount: 2, weekStartedAtMs: weekStart, deadlineMs: deadline };
  const a = xposts.computeStaggeredBlitzXpostTimes(base);
  const b = xposts.computeStaggeredBlitzXpostTimes(base);
  assert.deepEqual(a, b);
  assert.equal(a.length, 2);
  assert.ok(a[0] >= weekStart + 6 * HOUR, "never inside the first 6 hours");
  assert.ok(a[1] <= deadline - 4 * HOUR, "never inside the last 4 hours before the deadline");
  assert.ok(a[1] - a[0] >= 12 * HOUR, "at least 12 hours apart");

  // Different weeks get different random times.
  const other = xposts.computeStaggeredBlitzXpostTimes({ ...base, periodKey: "2026:5" });
  assert.notEqual(other[0], a[0]);

  // No deadline: window is 6h to 42h after week start.
  const noDeadline = xposts.computeStaggeredBlitzXpostTimes({ ...base, deadlineMs: null });
  assert.equal(noDeadline.length, 2);
  assert.ok(noDeadline[0] >= weekStart + 6 * HOUR);
  assert.ok(noDeadline[1] <= weekStart + 42 * HOUR);
  assert.ok(noDeadline[1] - noDeadline[0] >= 12 * HOUR);

  // Championship weeks allow 3 shared slots, still 12 hours apart.
  const champ = xposts.computeStaggeredBlitzXpostTimes({ ...base, slotCount: 3, deadlineMs: weekStart + 60 * HOUR });
  assert.equal(champ.length, 3);
  assert.ok(champ[1] - champ[0] >= 12 * HOUR && champ[2] - champ[1] >= 12 * HOUR);

  // A short week that cannot fit two slots 12 hours apart drops the later slot.
  const shortWeek = xposts.computeStaggeredBlitzXpostTimes({ ...base, deadlineMs: weekStart + 20 * HOUR });
  assert.equal(shortWeek.length, 1);
});

test("staggered due check stays quiet for the first 6 hours and enforces the 12 hour gap", () => {
  const times = [weekStart + 10 * HOUR, weekStart + 30 * HOUR];
  const quiet = xposts.isStaggeredBlitzXpostDue({
    nowMs: weekStart + 2 * HOUR, weekStartedAtMs: weekStart, scheduledTimesMs: times, postedBlitzThisWeekCount: 0,
  });
  assert.equal(quiet.due, false);
  const beforeSlot = xposts.isStaggeredBlitzXpostDue({
    nowMs: weekStart + 9 * HOUR, weekStartedAtMs: weekStart, scheduledTimesMs: times, postedBlitzThisWeekCount: 0,
  });
  assert.equal(beforeSlot.due, false);
  const atSlot = xposts.isStaggeredBlitzXpostDue({
    nowMs: weekStart + 10 * HOUR, weekStartedAtMs: weekStart, scheduledTimesMs: times, postedBlitzThisWeekCount: 0,
  });
  assert.equal(atSlot.due, true);
  const gapBlocked = xposts.isStaggeredBlitzXpostDue({
    nowMs: weekStart + 31 * HOUR, weekStartedAtMs: weekStart, scheduledTimesMs: times, postedBlitzThisWeekCount: 1,
    lastBlitzXpostAtMs: weekStart + 25 * HOUR,
  });
  assert.equal(gapBlocked.due, false);
  const unknownStart = xposts.isStaggeredBlitzXpostDue({
    nowMs: weekStart + 40 * HOUR, weekStartedAtMs: null, scheduledTimesMs: times, postedBlitzThisWeekCount: 0,
  });
  assert.equal(unknownStart.due, false);
});

function setupDelivery() {
  const store = new storeMod.InMemoryBlitzRoomStore();
  const sent = [];
  const channel = { send: async (message) => { sent.push(message); return { id: "msg" + sent.length }; } };
  const delivery = loadTs("./blitzRoomXposts.ts", {
    "node:crypto": await0crypto,
    "discord.js": { AttachmentBuilder: class { constructor(buf, opts) { this.buf = buf; this.opts = opts; } } },
    "@/bot/channels": { fetchSendableTextChannel: async () => channel },
    "@/bot/config": { getAnnounceChannelId: () => "lobby" },
    "@/bot/logger": { logBot: () => {}, logError: () => {} },
    "@/bot/store/blitzRoomStore": { getBlitzRoomStore: () => store },
    "@/bot/store/readyStore": { getReadyStore: () => ({ getWeekState: async () => ({}) }) },
    "@/bot/ui/commentaryCard": {
      buildCommentaryCardFallbackText: () => "fallback",
      renderCommentaryCardPng: async () => { throw new Error("render disabled in test"); },
    },
    "@/lib/blitzRoom/mode": mode,
    "@/lib/blitzRoom/xposts": xposts,
    "@/lib/grok/blitzScript": { generateBlitzXpostCopy: async () => null },
  });
  return { store, sent, delivery };
}
const await0crypto = await import("node:crypto");

async function seedCandidates(store, count) {
  for (let i = 0; i < count; i++) {
    await store.upsertXpostCandidate({
      leagueId: 7, seasonYear: 2026, stageIndex: mode.stageIndexForWeek(4), weekIndex: 4,
      dedupeKey: "major_upset:2026:0:4:game" + i, eventType: "major_upset", eventFacts: {},
    });
  }
}

test("Blitz Room X-posts never fire on advance, post at most one per poll, and stay 12 hours apart", async () => {
  const prevEnabled = process.env.BLITZ_ROOM_ENABLED;
  process.env.BLITZ_ROOM_ENABLED = "true";
  delete process.env.XAI_API_KEY;
  try {
    const { store, sent, delivery } = setupDelivery();
    await seedCandidates(store, 3);
    const deadlineMs = weekStart + 48 * HOUR;
    const times = xposts.computeStaggeredBlitzXpostTimes({
      leagueId: 7, seasonYear: 2026, periodKey: "2026:4", slotCount: 2, weekStartedAtMs: weekStart, deadlineMs,
    });
    const run = (nowMs, extra = {}) => delivery.deliverBlitzXposts({}, {
      leagueId: 7, seasonYear: 2026, weekIndex: 4, events: [], nowMs,
      weekStartedAtMs: weekStart, deadlineMs, periodKey: "2026:4", store, ...extra,
    });

    // Right on advance and through the first 6 hours: silent, even with pending candidates.
    assert.equal((await run(weekStart + 60_000)).posted, 0);
    assert.equal((await run(weekStart + 5 * HOUR)).posted, 0);
    assert.equal(sent.length, 0);

    // Poll every 5 minutes across the week and record when posts happen.
    const postTimes = [];
    for (let t = weekStart; t <= deadlineMs; t += 5 * 60_000) {
      const result = await run(t);
      assert.ok(result.posted <= 1, "at most one X-post per poll cycle");
      if (result.posted === 1) postTimes.push(t);
    }
    assert.equal(postTimes.length, 2, "shared weekly cap of 2 Blitz posts when Record Book posted none");
    assert.ok(postTimes[0] >= times[0] && postTimes[0] < times[0] + 5 * 60_000);
    assert.ok(postTimes[0] >= weekStart + 6 * HOUR);
    assert.ok(postTimes[1] - postTimes[0] >= 12 * HOUR);
    assert.equal(sent.length, 2);
  } finally {
    if (prevEnabled === undefined) delete process.env.BLITZ_ROOM_ENABLED;
    else process.env.BLITZ_ROOM_ENABLED = prevEnabled;
  }
});

test("Record Book alerts still count toward the shared weekly cap for staggered Blitz Room X-posts", async () => {
  const prevEnabled = process.env.BLITZ_ROOM_ENABLED;
  process.env.BLITZ_ROOM_ENABLED = "true";
  try {
    const { store, sent, delivery } = setupDelivery();
    await seedCandidates(store, 3);
    store.recordBookPostedByWeek.set([7, 2026, mode.formatBlitzWeekLabel(4)].join(":"), 2);
    const result = await delivery.deliverBlitzXposts({}, {
      leagueId: 7, seasonYear: 2026, weekIndex: 4, events: [], nowMs: weekStart + 40 * HOUR,
      weekStartedAtMs: weekStart, deadlineMs: weekStart + 48 * HOUR, periodKey: "2026:4", store,
    });
    assert.equal(result.posted, 0);
    assert.equal(result.suppressedCap, 3);
    assert.equal(sent.length, 0);
  } finally {
    if (prevEnabled === undefined) delete process.env.BLITZ_ROOM_ENABLED;
    else process.env.BLITZ_ROOM_ENABLED = prevEnabled;
  }
});
