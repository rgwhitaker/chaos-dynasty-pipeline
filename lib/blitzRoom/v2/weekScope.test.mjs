import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

const loader = createTsLoader();
const load = (name) => loader.load(join(loader.REPO_ROOT, "lib/blitzRoom/v2/" + name + ".ts"));
const facts = load("factSheet");
const live = load("live");
const writer = load("writer");
const bits = load("bits");
const special = load("specialWeek");
const real = JSON.parse(readFileSync(new URL("./fixtures/overtime-real-games.json", import.meta.url), "utf8"))[0];
const week5 = JSON.parse(readFileSync(new URL("./fixtures/week5-real-schedule.json", import.meta.url), "utf8"));

const build = (sources, episodeWeekIndex) =>
  facts.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex, sources, now: new Date() });

function game(key, week, played = true, teams = [["Clemson", 1], ["Miami", 2]]) {
  return {
    key, season: 2026, week, displayed_week: week <= 16 ? "Week " + (week - 1) : "",
    played, kind: "user_vs_user",
    away: { team: teams[0][0], team_key: teams[0][1], user_id: teams[0][1] * 10, score: played ? 31 : null },
    home: { team: teams[1][0], team_key: teams[1][1], user_id: teams[1][1] * 10, score: played ? 24 : null },
  };
}
function sourcesWith(schedule, coaches = []) {
  const sources = makeMockSources();
  sources.listSchedule = async () => schedule;
  sources.getGame = async () => null;
  sources.loadCoaches = async () => coaches;
  sources.listSeasonPvpPicks = async () => [];
  sources.listStandings = async () => [];
  return sources;
}

async function runLive(sources, weekIndex) {
  let request;
  const client = {
    async complete(req) {
      if (req.purpose === "write") request = req;
      return {
        content: req.purpose === "write" ? "TITLE: Test\n## INTRO\nMOE: Welcome back." : JSON.stringify({ fixes: [] }),
        call: { purpose: req.purpose, requestedModel: req.model, resolvedModel: req.model, promptTokens: 1, completionTokens: 1, costUsd: 0, ok: true },
      };
    },
  };
  const res = await live.runLiveV2Script({ vinny: null }, { seasonYear: 2026, weekIndex, weekLabel: "", episodeKey: "current" },
    { sources, modelClient: client, log() {}, warn() {} });
  assert.equal(res.passed, true, JSON.stringify(res.report));
  return { res, request };
}

test("Week 6 episode puts the real Week 5 Clemson at Miami game under last week, in regulation", async () => {
  const sources = sourcesWith(week5, [
    { displayName: "Tony", teamName: "Clemson", teamKey: 832438293, memberUserId: 1005453896963, gamertag: "vAutoBoard", discordUserId: null },
    { displayName: "Grice", teamName: "Miami", teamKey: 832438337, memberUserId: 2000474752, gamertag: "Dodgerblue2544", discordUserId: null },
    { displayName: "Rob", teamName: "Alabama", teamKey: 832438274, memberUserId: 169583228, gamertag: "RibFalcon", discordUserId: null },
  ]);
  sources.getGame = async (key) => key === 831914052 ? real.game : null;
  const sheet = await build(sources, 7);
  assert.deepEqual(sheet.lastPvpWeek.games.map((g) => g.gameKey), [831914052]);
  assert.equal(sheet.lastPvpWeek.games[0].overtime, false);

  const { res, request } = await runLive(sources, 7);
  const text = res.report.v2RunLog.compactFactSheet;
  const last = text.split("\n\n").find((s) => s.startsWith("Last week's human games"));
  assert.ok(last.startsWith("Last week's human games (Week 5)\n"), text);
  assert.match(last, /Clemson \(Tony\) 21, at Miami \(Grice\) 14, final in regulation\./);
  assert.match(request.user, /This episode is the Week 6 show\. Last week was Week 5\./);
  assert.deepEqual(res.report.v2RunLog.selectedBits, ["tape_room"]);
  assert.match(request.user.split("\n\nFACT SHEET\n\n")[0], /Bits\n## BIT tape_room\nWeek 5:/);
});

test("episode labels name the previous and current game weeks", async () => {
  for (const [index, previous, current] of [
    [7, "Week 5", "Week 6"],
    [17, "Week 15", "Conference Championships"],
    [18, "Conference Championships", "Bowl Week 1"],
    [23, "National Championship", "Players Leaving"],
  ]) {
    const { request } = await runLive(sourcesWith([]), index);
    assert.ok(request.user.includes("This episode is the " + current + " show. Last week was " + previous + "."), request.user);
    assert.ok(request.user.includes("Last week's human games (" + previous + ")"), request.user);
  }
});

test("running order follows the four combinations of human games", async () => {
  const cases = [
    [true, true, ["## INTRO", "## DEEP DIVE", "## PREVIEW", "## VINNY", "## CLOSE"], 1],
    [true, false, ["## INTRO", "## DEEP DIVE", "## VINNY", "## CLOSE"], 2],
    [false, true, ["## INTRO", "## PREVIEW", "## VINNY", "## CLOSE"], 2],
    [false, false, ["## INTRO", "## VINNY", "## CLOSE"], 3],
  ];
  for (const [last, current, sections, count] of cases) {
    const schedule = [...(last ? [game(1, 6)] : []), ...(current ? [game(2, 7, false)] : [])];
    const sheet = await build(sourcesWith(schedule), 7);
    const order = writer.buildRunningOrder(sheet, "week");
    const actual = order.replace(/ Skip the ## PREVIEW section\./, "").match(/## (INTRO|DEEP DIVE|PREVIEW|VINNY|CLOSE)/g);
    assert.deepEqual(actual, sections, order);
    assert.equal(bits.requestedBitCount(sheet), count);
    if (!last) {
      assert.match(order, /short welcome/);
      assert.match(order, /No deep dive\./);
      if (current) assert.match(order, /extra time for the preview/);
    }
    if (last && !current) assert.match(order, /Skip the ## PREVIEW section\./);
  }
});

test("weekly bits use only the live Tape Room and run it every week when there is data", async () => {
  const sources = makeMockSources();
  sources.loadPreviousDeliveredBits = async () => {
    throw new Error("Previous bits must not be read");
  };
  const first = await build(makeMockSources(), 5);
  assert.deepEqual(first.bits.selected.map((b) => b.id), ["tape_room"]);
  for (let episode = 0; episode < 2; episode += 1) {
    const { res, request } = await runLive(sources, 5);
    assert.deepEqual(res.report.v2RunLog.selectedBits, ["tape_room"]);
    assert.match(request.user, /## BIT tape_room/);
  }
  for (const week of [1, 2, 3, 5, 7, 17]) {
    const sheet = structuredClone(first);
    sheet.episodeWeekIndex = week;
    const selected = bits.selectBitsForSheet(sheet, "week");
    assert.deepEqual(selected.selected.map((b) => b.id), ["tape_room"]);
    assert.deepEqual(bits.selectBitsForSheet(sheet, "week"), selected);
  }
  const missing = await build(makeMockSources({ failBoxScore: true }), 5);
  assert.deepEqual(missing.bits.selected, []);
});

test("special weeks frame the show and regular weeks have no framing", async () => {
  const expected = {
    1: "Season opener week.",
    7: null,
    16: "Final week of the regular season. Conference title spots and bowl hopes are on the line.",
    17: "Conference Championship week.",
    19: "Bowl season, Bowl Week 2.",
    21: "National Championship week.",
    22: "End of season recap. Look back at the whole season.",
  };
  for (const [index, line] of Object.entries(expected)) {
    assert.equal(special.specialWeekFraming(Number(index)), line);
    const { request } = await runLive(makeMockSources(), Number(index));
    if (line) assert.ok(request.user.startsWith(line + "\n"), request.user);
    else assert.ok(request.user.split("This episode is")[0].trim().split("\n").every((l) => l.endsWith("is on a bye this week.")), request.user);
    assert.doesNotMatch(request.user, /rival/i);
  }
  const end = await build(makeMockSources(), 22);
  const text = facts.renderCompactFactSheet(end);
  assert.match(text, /Final season standings/);
  assert.match(text, /Season records\nTexas \(JPATT\): three and one/);
  assert.doesNotMatch(text, /Last week's human games/);
});

test("byes are detected only for human coaches without a game in a game week", async () => {
  const coaches = [
    { displayName: "Rob", teamName: "Alabama", teamKey: 3, memberUserId: 30, gamertag: "RibFalcon", discordUserId: null },
    { displayName: "Tony", teamName: "Clemson", teamKey: 1, memberUserId: 10, gamertag: null, discordUserId: null },
    { displayName: "pc-sync-01", teamName: "Sync", teamKey: 9, memberUserId: 90, gamertag: "pc-sync-01", discordUserId: null },
  ];
  const preview = { ...game(2, 18, false), bowl_name: "Rose Bowl" };
  const sources = sourcesWith([game(1, 17), preview], coaches);
  const sheet = await build(sources, 18);
  assert.deepEqual(sheet.weekFraming.byes, ["Rob's Alabama is on a bye this week."]);
  const { request } = await runLive(sources, 18);
  assert.ok(request.user.startsWith("Bowl season, Bowl Week 1.\nRob's Alabama is on a bye this week.\n"), request.user);
  assert.match(request.user, /Clemson \(Tony\) at Miami, Rose Bowl\. Records:/);
  assert.doesNotMatch(request.user, /RibFalcon/);

  preview.played = false;
  delete preview.bowl_name;
  assert.doesNotMatch(facts.renderCompactFactSheet(await build(sources, 18)), /Rose Bowl/);

  const cpu = { ...game(3, 18, false, [["Alabama", 3], ["Kentucky", 4]]), kind: "user_vs_cpu" };
  assert.deepEqual((await build(sourcesWith([preview, cpu], coaches), 18)).weekFraming.byes, []);
  assert.deepEqual((await build(sourcesWith([game(1, 21)], coaches), 22)).weekFraming.byes, []);
  assert.deepEqual((await build(sourcesWith([], coaches), 18)).weekFraming.byes, []);
});

test("the compact sheet excludes earlier games except head to head under this week's matchup", async () => {
  const sources = makeMockSources();
  const original = await sources.listSchedule();
  // Episode 7 follows a week with no human games, except the older mocked Week 5 game if excluded.
  const schedule = original.filter((g) => g.key !== 831914052);
  const rematch = structuredClone(original[1]);
  rematch.key = 777;
  rematch.week = 7;
  rematch.displayed_week = "Week 6";
  rematch.played = false;
  sources.listSchedule = async () => [...schedule, rematch];

  const sheet = await build(sources, 7);
  assert.equal(sheet.lastPvpWeek.weekIndex, 6);
  assert.equal(sheet.lastPvpWeek.games.length, 0);
  assert.equal("skippedWeeks" in sheet.lastPvpWeek, false);
  const text = facts.renderCompactFactSheet(sheet);
  assert.match(text, /Last week's human games \(Week 5\)\nNo human games last week\./);
  assert.doesNotMatch(text, /Earlier human games|Most recent human games/);
  const headToHead = text.split("\n").filter((l) => l.startsWith("Head to head:"));
  assert.equal(headToHead.length, 1);
  assert.match(headToHead[0], /Week 3, Texas 45 at Ohio State 42/);
  const rest = text.split("\n").filter((l) => !l.startsWith("Head to head:")).join("\n");
  assert.doesNotMatch(rest, /Week [0-4]\b|Georgia \(Derek\) 44/);
  assert.doesNotMatch(writer.buildRunningOrder(sheet, "week"), /Week 2|Week 3|earlier/);
});
