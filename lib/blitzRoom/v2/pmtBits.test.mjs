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
const liveBits = load("liveBits");
const screenplay = load("screenplay");
const store = load("rushmoreStore");

function game(key, week, played = true) {
  return {
    key, season: 2026, week, displayed_week: week <= 16 ? "Week " + (week - 1) : "",
    played, kind: "user_vs_user",
    away: { team: "Clemson", team_key: 1, user_id: 10, score: played ? 31 : null },
    home: { team: "Miami", team_key: 2, user_id: 20, score: played ? 24 : null },
  };
}

function sourcesWith(schedule) {
  const sources = makeMockSources();
  sources.listSchedule = async () => schedule;
  sources.getGame = async () => null;
  sources.loadCoaches = async () => [
    { displayName: "Tony", teamName: "Clemson", teamKey: 1, memberUserId: 10, gamertag: "t", discordUserId: null },
    { displayName: "Grice", teamName: "Miami", teamKey: 2, memberUserId: 20, gamertag: "g", discordUserId: null },
  ];
  sources.listSeasonPvpPicks = async () => [];
  sources.listStandings = async () => [
    { team_key: 1, name: "Clemson", conference: "ACC", conference_record: "2-0", points_for: 80, points_against: 40 },
    { team_key: 2, name: "Miami", conference: "ACC", conference_record: "1-1", points_for: 60, points_against: 55 },
  ];
  sources.listRushmoreResults = async () => [];
  sources.listPickemPicks = async () => [];
  sources.loadDynastyHistory = async () => null;
  return sources;
}

const build = (sources, episodeWeekIndex) =>
  facts.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex, sources, now: new Date() });

test("running order covers the three PvP cases and alternates the bit by week index", async () => {
  const both = await build(sourcesWith([game(1, 6), game(2, 7, false)]), 7);
  const bothOrder = writer.buildRunningOrder(both, "week");
  assert.match(bothOrder, /## DEEP DIVE/);
  assert.match(bothOrder, /## PREVIEW/);
  assert.doesNotMatch(bothOrder, /season segment/);
  assert.equal((bothOrder.match(/## BIT /g) ?? []).length, 1);

  const one = await build(sourcesWith([game(2, 7, false)]), 7);
  const oneOrder = writer.buildRunningOrder(one, "week");
  assert.doesNotMatch(oneOrder, /## DEEP DIVE/);
  assert.match(oneOrder, /## PREVIEW/);
  assert.match(oneOrder, /season segment/);
  assert.equal((oneOrder.match(/## BIT /g) ?? []).length, 1);

  const neither = await build(sourcesWith([]), 7);
  const neitherOrder = writer.buildRunningOrder(neither, "week");
  assert.doesNotMatch(neitherOrder, /## DEEP DIVE/);
  assert.doesNotMatch(neitherOrder.replace(/ Skip the ## PREVIEW section\./, ""), /## PREVIEW/);
  assert.match(neitherOrder, /season segment/);
  assert.match(neitherOrder, /## BIT hot_seat_cool_throne/);
  assert.match(neitherOrder, /## BIT mount_rushmore/);

  const even = await build(sourcesWith([game(1, 5), game(2, 6, false)]), 6);
  const odd = await build(sourcesWith([game(1, 6), game(2, 7, false)]), 7);
  assert.deepEqual(even.liveBits.selected, ["hot_seat_cool_throne"]);
  assert.deepEqual(odd.liveBits.selected, ["mount_rushmore"]);
  assert.match(writer.buildRunningOrder(even, "week"), /## BIT hot_seat_cool_throne/);
  assert.match(writer.buildRunningOrder(odd, "week"), /## BIT mount_rushmore/);
});

test("Rushmore lottery is deterministic per episode key", () => {
  const a = liveBits.rushmoreLotteryOrder("2026:7");
  const b = liveBits.rushmoreLotteryOrder("2026:7");
  assert.deepEqual(a, b);
  assert.deepEqual([...a].sort(), ["ICE", "MOE", "VINNY"]);
  const orders = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((key) => liveBits.rushmoreLotteryOrder(key).join(",")));
  assert.ok(orders.size > 1);
});

test("Rushmore topics do not repeat until the list runs out", () => {
  const used = [];
  const seen = [];
  for (let i = 0; i < liveBits.RUSHMORE_TOPICS.length; i += 1) {
    const topic = liveBits.nextRushmoreTopic(used);
    assert.ok(!seen.includes(topic.title), topic.title);
    seen.push(topic.title);
    used.push(topic.title);
  }
  assert.equal(new Set(seen).size, liveBits.RUSHMORE_TOPICS.length);
  const again = liveBits.nextRushmoreTopic(used);
  assert.equal(again.title, liveBits.RUSHMORE_TOPICS[0].title);
});

test("RUSHMORE_WINNER is parsed and stripped, and a missing tag stores null without blocking", async () => {
  const tagged = liveBits.extractRushmoreWinner("TITLE: Test\n## INTRO\nMOE: Hello.\nRUSHMORE_WINNER: ICE\n");
  assert.equal(tagged.winner, "ICE");
  assert.doesNotMatch(tagged.text, /RUSHMORE_WINNER/);
  const parsed = screenplay.parseScreenplay(tagged.text);
  assert.ok(parsed.script);

  const invalid = liveBits.extractRushmoreWinner("MOE: Hello.\nRUSHMORE_WINNER: DEV\n");
  assert.equal(invalid.winner, null);
  assert.doesNotMatch(invalid.text, /RUSHMORE_WINNER/);

  const missing = liveBits.extractRushmoreWinner("MOE: Hello.\n");
  assert.equal(missing.winner, null);

  async function run(content) {
    const client = {
      async complete(req) {
        return {
          content: req.purpose === "write" ? content : JSON.stringify({ fixes: [] }),
          call: { purpose: req.purpose, requestedModel: req.model, resolvedModel: req.model, promptTokens: 1, completionTokens: 1, costUsd: 0, ok: true },
        };
      },
    };
    return live.runLiveV2Script(
      { vinny: null },
      { seasonYear: 2026, weekIndex: 7, weekLabel: "", episodeKey: "rush-7" },
      { sources: sourcesWith([game(1, 6), game(2, 7, false)]), modelClient: client, log() {}, warn() {} },
    );
  }

  const withTag = await run("TITLE: Test\n## INTRO\nMOE: Welcome back.\n## BIT mount_rushmore\nDEV: Ice wins.\nRUSHMORE_WINNER: ICE\n");
  assert.equal(withTag.passed, true, JSON.stringify(withTag.report));
  assert.equal(withTag.report.v2RunLog.rushmore.winner, "ICE");
  assert.doesNotMatch(JSON.stringify(withTag.script), /RUSHMORE_WINNER/);
  assert.deepEqual(store.rushmoreFromReport(withTag.report).winner, "ICE");

  const without = await run("TITLE: Test\n## INTRO\nMOE: Welcome back.\n");
  assert.equal(without.passed, true, JSON.stringify(without.report));
  assert.equal(without.report.v2RunLog.rushmore.winner, null);
  assert.equal(store.rushmoreFromReport(without.report).winner, null);
});

test("season and dynasty section includes records and streaks", async () => {
  const sheet = await build(sourcesWith([game(1, 6), game(2, 7, false)]), 7);
  const text = facts.renderCompactFactSheet(sheet);
  const season = text.split("\n\n").find((section) => section.startsWith("Season and dynasty"));
  assert.ok(season, text);
  assert.match(season, /record /);
  assert.match(season, /straight|no streak/);
  assert.match(season, /Tony/);
  assert.match(season, /First season of the dynasty\./);
  assert.ok(season.trim().split(/\s+/).length <= 300);
});

test("tape_room is absent from the live path", async () => {
  const sheet = await build(sourcesWith([game(1, 6), game(2, 7, false)]), 7);
  const text = facts.renderCompactFactSheet(sheet);
  const order = writer.buildRunningOrder(sheet, "week");
  const brief = readFileSync(join(loader.REPO_ROOT, "lib/blitzRoom/v2/brief.md"), "utf8");
  const example2 = readFileSync(join(loader.REPO_ROOT, "lib/blitzRoom/v2/examples/example2.md"), "utf8");
  for (const value of [text, order, brief, example2, JSON.stringify(sheet.liveBits.selected)]) {
    assert.doesNotMatch(value, /tape_room|Tape Room/);
  }
});

test("migration 20261231000041 creates dynasty_blitz_rushmore and schema.sql matches it", () => {
  const sql = readFileSync(join(loader.REPO_ROOT, "supabase/migrations/20261231000041_blitz_rushmore.sql"), "utf8");
  const schema = readFileSync(join(loader.REPO_ROOT, "supabase/schema.sql"), "utf8");
  assert.match(sql, /create table if not exists public\.dynasty_blitz_rushmore/);
  assert.match(sql, /episode_id uuid references public\.dynasty_blitz_episodes/);
  assert.match(sql, /league_id text/);
  assert.match(sql, /lottery_order text\[\]/);
  assert.match(sql, /winner text null/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.dynasty_blitz_rushmore from anon, authenticated/);
  assert.match(sql, /grant select, insert, update, delete on table public\.dynasty_blitz_rushmore to service_role/);
  assert.ok(schema.includes(sql));
});

test("Rushmore standings handle zero rows and log a failed read while continuing with zeros", async () => {
  const cases = [
    ["empty", async () => [], false],
    ["rejected", async () => { throw new Error("rushmore read failed"); }, true],
    ["recorded database error", async () => [], true],
  ];
  for (const [name, reader, fails] of cases) {
    const sources = sourcesWith([game(1, 6), game(2, 7, false)]);
    sources.sourceErrors = [];
    const warnings = [];
    let request;
    sources.listRushmoreResults = async function () {
      if (name === "recorded database error") {
        sources.sourceErrors.push({ source: "supabase:dynasty_blitz_rushmore", error: "rushmore read failed" });
      }
      return reader();
    };
    const client = {
      async complete(req) {
        if (req.purpose === "write") request = req;
        return {
          content: req.purpose === "write" ? "TITLE: Test\n## INTRO\nMOE: Welcome back." : JSON.stringify({ fixes: [] }),
          call: { purpose: req.purpose, requestedModel: req.model, resolvedModel: req.model, promptTokens: 1, completionTokens: 1, costUsd: 0, ok: true },
        };
      },
    };
    const res = await live.runLiveV2Script(
      { vinny: null },
      { seasonYear: 2026, weekIndex: 7, weekLabel: "", episodeKey: "rush-7" },
      { sources, modelClient: client, log() {}, warn(...args) { warnings.push(args.join(" ")); } },
    );
    assert.equal(res.passed, true, name + ": " + JSON.stringify(res.report));
    assert.match(request.user, /Running standings: MOE 0, ICE 0, VINNY 0\./, name);
    assert.equal(res.report.v2RunLog.rushmore.topic, liveBits.RUSHMORE_TOPICS[0].title, name);
    const logged = warnings.some((w) => /rushmore/i.test(w) && w.includes("rushmore read failed"));
    assert.equal(logged, fails, name + ": " + JSON.stringify(warnings));
  }
});
