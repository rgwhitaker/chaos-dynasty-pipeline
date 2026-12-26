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
const rollover = loadTs("../lib/season/rollover.ts");
const elo = loadTs("../lib/elo.ts", { "@/lib/season/rollover": rollover });
const weekSchedule = loadTs("../lib/weekSchedule.ts");
const seasonLabels = loadTs("../lib/season/labels.ts", { "@/lib/weekSchedule": weekSchedule });
const seasonPhase = loadTs("../lib/season/phase.ts", {
  "@/lib/elo": elo,
  "@/lib/weekSchedule": weekSchedule,
  "./labels": seasonLabels,
});
const mode = loadTs("../lib/blitzRoom/mode.ts", {
  "@/lib/elo": elo,
  "@/lib/weekSchedule": weekSchedule,
  "@/lib/season/labels": seasonLabels,
  "@/lib/season/phase": seasonPhase,
});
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
    "discord.js": { AttachmentBuilder: class { constructor(buf, opts) { this.buf = buf; this.opts = opts; } }, MessageFlags: { SuppressEmbeds: 4 } },
    "@/bot/channels": { fetchSendableTextChannel: async () => channel },
    "@/bot/config": { getAnnounceChannelId: () => "lobby", getLeagueConfig: () => ({ dynastyId: "default" }), isOrganicPacingEnabled: () => false },
    "@/lib/season/labels": { parsePeriodKey: () => null },
    "@/lib/website/siteLinks": { siteUrl: (p = "/") => "https://example.test" + (p === "/" ? "" : p) },
    "@/bot/dynastyMembers": loadTs("./dynastyMembers.ts", { "@/lib/dynasty/coachName": loadTs("../lib/dynasty/coachName.ts") }),
    "@/bot/dynastyStatus": { getDynastyApiClient: () => ({ listSchedule: async () => ({ data: [] }), listStandings: async () => ({ data: [] }) }) },
    "@/bot/store/eloStore": { getEloStore: () => ({ loadRankings: async () => undefined }) },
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
    // Stamp posted_at with the simulated poll time, the way production stamps it with the real time.
    let simulatedNowMs = weekStart;
    store.clockMs = () => simulatedNowMs;
    const times = xposts.computeStaggeredBlitzXpostTimes({
      leagueId: 7, seasonYear: 2026, periodKey: "2026:4", slotCount: 2, weekStartedAtMs: weekStart, deadlineMs,
    });
    const run = (nowMs, extra = {}) => {
      simulatedNowMs = nowMs;
      return delivery.deliverBlitzXposts({}, {
        leagueId: 7, seasonYear: 2026, weekIndex: 4, events: [], nowMs,
        weekStartedAtMs: weekStart, deadlineMs, periodKey: "2026:4", store, ...extra,
      });
    };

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

test("buildBlitzXpostDetectionInput stays quiet in Preseason (0 completed games) and detects real upsets and Elo surges once games finish", () => {
  const { delivery } = setupDelivery();
  const snapshot = {
    response: {
      league_id: 5659488,
      period: { id: 4, season: 2026, season_text: "2026 REG Wk 2" },
      data: [
        { user_id: 1, user_name: "pc-sync-01", team_key: 100, team_name: "North Dakota State", ready_to_advance: true },
        { user_id: 2, user_name: "RibFalcon", team_key: 200, team_name: "Alabama", ready_to_advance: true },
        { user_id: 3, user_name: "Buckeye3333", team_key: 300, team_name: "Ohio State", ready_to_advance: true },
      ],
    },
    links: [
      { memberUserId: 2, teamKey: 200, displayName: "Rob", discordUserId: "d-rob" },
      { memberUserId: 3, teamKey: 300, displayName: "Kevin", discordUserId: "d-kevin" },
    ],
  };

  // Preseason: 0 completed games -> 0 candidates
  const emptyInput = delivery.buildBlitzXpostDetectionInput({
    seasonYear: 2026,
    weekIndex: 0,
    weekLabel: "Preseason",
    snapshot,
    games: [],
  });
  assert.equal(xposts.detectBlitzEvents(emptyInput).length, 0);

  // Completed Week 1 upset + 3-point heartbreaker + Elo surge (+45) + pc-sync-01 game excluded
  const liveInput = delivery.buildBlitzXpostDetectionInput({
    seasonYear: 2026,
    weekIndex: 2,
    weekLabel: "Week 1",
    snapshot,
    games: [
      {
        key: 901,
        season: 2026,
        week: 1,
        displayed_week: "Week 1",
        played: true,
        home: { team: "Alabama", team_key: 200, score: 31, user_id: 2, user_name: "RibFalcon", rank_at_game: 0 },
        away: { team: "Ohio State", team_key: 300, score: 28, user_id: 3, user_name: "Buckeye3333", rank_at_game: 1 },
      },
      {
        key: 902,
        season: 2026,
        week: 1,
        displayed_week: "Week 1",
        played: true,
        home: { team: "North Dakota State", team_key: 100, score: 70, user_id: 1, user_name: "pc-sync-01" },
        away: { team: "Georgia", team_key: 400, score: 0, user_id: 4, user_name: "HookJamORWeasel", rank_at_game: 4 },
      },
    ],
    eloData: {
      leagueId: 5659488,
      kFactor: 24,
      coaches: [],
      ratings: [
        { playerKey: "discord:d-rob", discordUserId: "d-rob", name: "Rob", rating: 1545, games: 1, wins: 1, losses: 0, ties: 0 },
        { playerKey: "discord:d-kevin", discordUserId: "d-kevin", name: "Kevin", rating: 1455, games: 1, wins: 0, losses: 1, ties: 0 },
      ],
      history: [
        { season: 2026, stage: 0, week: 1, sequence: 1, gameKey: "901", weekLabel: "Week 1", playerKey: "discord:d-rob", opponentKey: "discord:d-kevin", result: "win", winProbability: 0.5, ratingBefore: 1500, ratingAfter: 1545 },
      ],
    },
  });

  const detected = xposts.detectBlitzEvents(liveInput);
  const types = detected.map((e) => e.eventType);
  assert.ok(types.includes("major_upset"), "should detect major_upset for unranked Alabama over AP #1 Ohio State");
  assert.ok(types.includes("close_loss_robbery"), "should detect 3-point heartbreaker for Kevin");
  assert.ok(types.includes("elo_surge"), "should detect +45 Elo surge for Rob");
  assert.equal(detected.some((e) => JSON.stringify(e).includes("pc-sync-01") || JSON.stringify(e).includes("North Dakota State")), false);
});

test("Blitz X-post teaser names the personality naturally and links to /blitz-room", () => {
  const { delivery } = setupDelivery();
  const teaser = delivery.buildBlitzXpostTeaser("Rece Davis");
  assert.match(teaser, /Rece Davis/);
  assert.match(teaser, /https:\/\/example\.test\/blitz-room/);
  assert.equal(teaser.includes("-".repeat(2)), false);
  assert.equal(teaser.includes("\u2014"), false);
});
