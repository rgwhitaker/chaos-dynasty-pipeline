import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("./compareHelpers.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
  throw new Error(`Unexpected import: ${name}`);
});

test("computeEloWinProbability is symmetric, 50/50 when equal, and sums to 100", () => {
  const even = exports.computeEloWinProbability(1500, 1500);
  assert.equal(even.probA, 50);
  assert.equal(even.probB, 50);

  const fav = exports.computeEloWinProbability(1600, 1400);
  const rev = exports.computeEloWinProbability(1400, 1600);
  assert.equal(fav.probA + fav.probB, 100);
  assert.equal(fav.probA, rev.probB);
  assert.ok(fav.probA > 70 && fav.probA < 80);
});

test("resolveSeasonPhase maps Preseason, Regular Season, Conf Champs, Bowls & CFP, and Offseason", () => {
  assert.equal(exports.resolveSeasonPhase("Preseason"), "preseason");
  assert.equal(exports.resolveSeasonPhase("Week 0"), "preseason");
  assert.equal(exports.resolveSeasonPhase(""), "preseason");
  assert.equal(exports.resolveSeasonPhase("Week 1"), "regular");
  assert.equal(exports.resolveSeasonPhase("Week 12"), "regular");
  assert.equal(exports.resolveSeasonPhase("Conference Championships"), "conf_champs");
  assert.equal(exports.resolveSeasonPhase("Bowl Week 2"), "bowls_cfp");
  assert.equal(exports.resolveSeasonPhase("National Championship"), "bowls_cfp");
  assert.equal(exports.resolveSeasonPhase("Players Leaving"), "offseason");
  assert.equal(exports.resolveSeasonPhase("Transfer Portal Week 1"), "offseason");
});

test("resolveSelectedPair defaults to top two coaches, normalizes miami-fl, and prevents self-compare", () => {
  const coaches = [
    { teamSlug: "ohio-state" },
    { teamSlug: "oregon" },
    { teamSlug: "miami" },
    { teamSlug: "alabama" },
  ];
  assert.deepEqual({ ...exports.resolveSelectedPair(coaches) }, { slugA: "ohio-state", slugB: "oregon" });
  assert.deepEqual({ ...exports.resolveSelectedPair(coaches, "miami-fl", "alabama") }, {
    slugA: "miami",
    slugB: "alabama",
  });
  assert.deepEqual({ ...exports.resolveSelectedPair(coaches, "alabama", "alabama") }, {
    slugA: "alabama",
    slugB: "ohio-state",
  });
});

test("buildHeadToHeadMatrix aggregates wins/losses symmetrically, deduplicates, and excludes pc-sync-01", () => {
  const coaches = [
    { memberUserId: 2, teamKey: 200, teamSlug: "alabama" },
    { memberUserId: 3, teamKey: 300, teamSlug: "ohio-state" },
    { memberUserId: 4, teamKey: 400, teamSlug: "oregon" },
  ];
  const { matrix, totalMeetings } = exports.buildHeadToHeadMatrix({
    coaches,
    games: [
      {
        gameKey: "g1",
        season: 2026,
        weekLabel: "Week 1",
        played: true,
        homeTeamKey: 200,
        homeMemberUserId: 2,
        homeScore: 31,
        awayTeamKey: 300,
        awayMemberUserId: 3,
        awayScore: 28,
        homeEloSwing: 14,
      },
      // Duplicate key should be ignored
      {
        gameKey: "g1",
        season: 2026,
        weekLabel: "Week 1",
        played: true,
        homeTeamKey: 200,
        homeMemberUserId: 2,
        homeScore: 31,
        awayTeamKey: 300,
        awayMemberUserId: 3,
        awayScore: 28,
      },
      // Unplayed game should be ignored
      {
        gameKey: "g2",
        season: 2026,
        weekLabel: "Week 2",
        played: false,
        homeTeamKey: 200,
        awayTeamKey: 400,
      },
      // pc-sync-01 game must be strictly excluded
      {
        gameKey: "g3",
        season: 2026,
        weekLabel: "Week 1",
        played: true,
        homeTeamKey: 100,
        homeUserName: "pc-sync-01",
        homeScore: 70,
        awayTeamKey: 200,
        awayMemberUserId: 2,
        awayScore: 0,
      },
    ],
  });

  assert.equal(totalMeetings, 1);
  assert.equal(matrix["alabama"]["ohio-state"].wins, 1);
  assert.equal(matrix["alabama"]["ohio-state"].losses, 0);
  assert.equal(matrix["alabama"]["ohio-state"].meetings[0].eloSwingA, 14);
  assert.equal(matrix["ohio-state"]["alabama"].wins, 0);
  assert.equal(matrix["ohio-state"]["alabama"].losses, 1);
  assert.equal(matrix["ohio-state"]["alabama"].meetings[0].eloSwingA, -14);
  assert.equal(matrix["alabama"]["oregon"].wins, 0);
});
