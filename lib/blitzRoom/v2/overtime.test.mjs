import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";
import { makeMockSources } from "./testMockSources.mjs";

const loader = createTsLoader();
const boxScore = loader.load(join(loader.REPO_ROOT, "lib/blitzRoom/v2/boxScore.ts"));
const facts = loader.load(join(loader.REPO_ROOT, "lib/blitzRoom/v2/factSheet.ts"));
const live = loader.load(join(loader.REPO_ROOT, "lib/blitzRoom/v2/live.ts"));
const fixtures = JSON.parse(readFileSync(new URL("./fixtures/overtime-real-games.json", import.meta.url), "utf8"));

for (const [i, expected] of [[0, "final in regulation"], [1, "in overtime"]]) {
  const { game, schedule } = fixtures[i];
  test("real game " + game.key + " " + game.away.team + " at " + game.home.team + " is " + expected, async () => {
    const box = boxScore.normalizeGameBoxScore(game.box_score, game.home.team_key, game.home.team, game.away.team_key, game.away.team, []);
    assert.equal(box.overtime, expected === "in overtime");

    const sources = makeMockSources();
    sources.listSchedule = async () => [schedule];
    sources.getGame = async () => game;
    const episode = { seasonYear: 2026, weekIndex: game.week + 1, weekLabel: "Next", episodeKey: "test" };
    let user = "";
    const client = {
      async complete(req) {
        if (req.purpose === "write") user = req.user;
        return {
          content: req.purpose === "write" ? "TITLE: Test\n## INTRO\nMOE: Welcome back." : JSON.stringify({ fixes: [] }),
          call: { purpose: req.purpose, requestedModel: req.model, resolvedModel: req.model, promptTokens: 1, completionTokens: 1, costUsd: 0, ok: true },
        };
      },
    };
    const res = await live.runLiveV2Script({ vinny: null }, episode, { sources, modelClient: client, log() {}, warn() {} });
    assert.equal(res.passed, true, JSON.stringify(res.report));
    const compact = res.report.v2RunLog.compactFactSheet;
    assert.ok(compact.includes(game.home.score + ", " + expected + ". Records after:"), compact);
    assert.equal(user.split("\n\nFACT SHEET\n\n")[1], compact);

    const missing = makeMockSources();
    missing.listSchedule = async () => [schedule];
    missing.getGame = async () => ({ ...game, box_score: null });
    const sheet = await facts.buildFactSheet({ mode: "week", seasonYear: 2026, episodeWeekIndex: game.week + 1, sources: missing, now: new Date() });
    assert.equal(sheet.lastPvpWeek.games[0].overtime, expected === "in overtime");
  });
}
