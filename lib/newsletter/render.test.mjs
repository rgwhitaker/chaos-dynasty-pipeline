import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console, Math, Array, Object, Number, String, Boolean,
  })(mod.exports, () => ({}), mod);
  return mod.exports;
}

const { buildFallbackEditorial, renderNewsletterSections, formatFrontPageText } = loadTs("./render.ts");

function samplePacket(manyGames = false) {
  const games = manyGames
    ? Array.from({ length: 45 }, (_, i) => ({
        gameKey: i + 1,
        weekLabel: "Week 3",
        kind: "user_vs_user",
        home: { team: { teamKey: 1, teamName: "Ohio State Buckeyes", ownerName: "Rob", registered: true }, score: 35, rankAtGame: 2 },
        away: { team: { teamKey: 2, teamName: "Miami Hurricanes", ownerName: "Tony", registered: true }, score: 28, rankAtGame: 8 },
        winnerTeamKey: 1,
        margin: 7,
      }))
    : [
        {
          gameKey: 1,
          weekLabel: "Week 3",
          kind: "user_vs_user",
          home: { team: { teamKey: 1, teamName: "Ohio State", ownerName: "Rob", registered: true }, score: 21, rankAtGame: 3 },
          away: { team: { teamKey: 2, teamName: "Miami", ownerName: "Tony", registered: true }, score: 28, rankAtGame: 12 },
          winnerTeamKey: 2,
          margin: 7,
          upset: { underdogTeamKey: 2, underdogWinProbability: 0.32, basis: "elo" },
        },
      ];

  return {
    version: 1,
    leagueId: 7,
    season: 2026,
    periodId: 4,
    periodText: "2026 Wk 4",
    editionKind: "weekly",
    recap: { season: 2026, stage: 0, week: 3, weekLabel: "Week 3" },
    teams: [
      { teamKey: 1, teamName: "Ohio State", ownerName: "Rob", registered: true },
      { teamKey: 2, teamName: "Miami", ownerName: "Tony", registered: true },
    ],
    results: { games, upsets: manyGames ? [] : [games[0]], userVsCpu: [] },
    elo: {
      weekLabel: "Week 3",
      leader: { coachName: "Tony", teamName: "Miami", rating: 1540 },
      topRiser: { coachName: "Tony", ratingChange: 22, rankChange: 1 },
      rankings: [
        { rank: 1, coachName: "Tony", teamName: "Miami", rating: 1540, record: "3-1", ratingChange: 22, rankChange: 1 },
      ],
    },
    omitted: [],
    generatedAt: "2026-12-23T00:00:00Z",
  };
}

test("fallback editorial uses only packet facts and front page stays under 4000 chars", () => {
  const packet = samplePacket(false);
  const editorial = buildFallbackEditorial(packet);
  assert.match(editorial.headline, /Miami Stuns Ohio State/);
  assert.ok(editorial.headline.length <= 90);
  assert.ok(editorial.subhead.length <= 160);
  const frontPage = formatFrontPageText(packet, editorial);
  assert.ok(frontPage.length <= 4000);
});

test("sections truncate at <= 1900 chars with ellipsis and N more", () => {
  const packet = samplePacket(true);
  const editorial = buildFallbackEditorial(packet);
  const sections = renderNewsletterSections(packet, editorial);
  assert.ok(sections.results.length <= 1900);
  assert.match(sections.results, /…and \d+ more$/);
});

test("rendered scores come from packet even if editorial text is altered", () => {
  const packet = samplePacket(false);
  const alteredEditorial = {
    headline: "Altered",
    subhead: "Altered",
    sections: { results: "Wild week in the league!" },
    storylineCallouts: [],
  };
  const sections = renderNewsletterSections(packet, alteredEditorial);
  assert.match(sections.results, /#12 Miami \(Tony\) 28 @ #3 Ohio State \(Rob\) 21/);
});
