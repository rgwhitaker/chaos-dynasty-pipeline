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
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const lines = loadTs("./lines.ts");

test("computeTeamStrength blends OVR early season and uses pure Elo after 3 rated games", () => {
  const early = lines.computeTeamStrength({ elo: 1500, ratedGames: 1, ovr: 90, leagueMeanUserOvr: 85 });
  assert.equal(early, 1520);

  const veteran = lines.computeTeamStrength({ elo: 1620, ratedGames: 5, ovr: 82, leagueMeanUserOvr: 85 });
  assert.equal(veteran, 1620);

  const unrated = lines.computeTeamStrength({ elo: null, ratedGames: 0, ovr: 85, leagueMeanUserOvr: 85 });
  assert.equal(unrated, 1500);
});

test("computePvpSpread enforces half-point hook, home field, and clamp [-28.5, 28.5]", () => {
  const even = lines.computePvpSpread(1500, 1500);
  assert.equal(even.spreadHome, -2.5);

  const blowout = lines.computePvpSpread(2500, 1000);
  assert.equal(blowout.spreadHome, -28.5);

  const dog = lines.computePvpSpread(1000, 2500);
  assert.equal(dog.spreadHome, 28.5);
});

test("computePvpOverUnder returns null without signal, dynamic ratings_and_speed for PvP, and team PPG when available", () => {
  const noSignal = lines.computePvpOverUnder({
    homeGamesPlayed: 0,
    awayGamesPlayed: 0,
    homePointsForPerGame: null,
    homePointsAgainstPerGame: null,
    awayPointsForPerGame: null,
    awayPointsAgainstPerGame: null,
    leagueCompletedGames: 0,
    leagueAvgTotalPoints: null,
    offHome: 85,
    offAway: 85,
    defHome: 85,
    defAway: 85,
  });
  assert.equal(noSignal.overUnder, null);
  assert.equal(noSignal.totalBasis, "none");

  const dynamicPvp = lines.computePvpOverUnder({
    homeGamesPlayed: 0,
    awayGamesPlayed: 0,
    homePointsForPerGame: null,
    homePointsAgainstPerGame: null,
    awayPointsForPerGame: null,
    awayPointsAgainstPerGame: null,
    leagueCompletedGames: 0,
    leagueAvgTotalPoints: null,
    offHome: 95,
    offAway: 94,
    defHome: 88,
    defAway: 87,
    speedMismatchBoost: 3,
    allowRatingsAndSpeedFallback: true,
  });
  assert.equal(dynamicPvp.totalBasis, "ratings_and_speed");
  assert.ok(dynamicPvp.overUnder !== null && dynamicPvp.overUnder !== 54.5);

  const highScoring = lines.computePvpOverUnder({
    homeGamesPlayed: 3,
    awayGamesPlayed: 3,
    homePointsForPerGame: 38,
    homePointsAgainstPerGame: 28,
    awayPointsForPerGame: 36,
    awayPointsAgainstPerGame: 30,
    leagueCompletedGames: 20,
    leagueAvgTotalPoints: 55,
    offHome: 95,
    offAway: 95,
    defHome: 75,
    defAway: 75,
  });
  assert.ok(highScoring.overUnder > 65 && highScoring.overUnder <= 80.5);
  assert.ok(!Number.isInteger(highScoring.overUnder));
});

test("gradePvpPick grades win, loss, push, void, blown cover, and season record excludes voids", () => {
  const win = lines.gradePvpPick(
    { spreadHome: -6.5, overUnder: 55.5, pickedSide: "home", pickedOu: "over" },
    { played: true, homeScore: 35, awayScore: 24 },
  );
  assert.equal(win.ats, "win");
  assert.equal(win.ou, "win");
  assert.equal(win.blownCoverBy, 4.5);

  const loss = lines.gradePvpPick(
    { spreadHome: -6.5, overUnder: 55.5, pickedSide: "home", pickedOu: "over" },
    { played: true, homeScore: 20, awayScore: 24 },
  );
  assert.equal(loss.ats, "loss");
  assert.equal(loss.ou, "loss");
  assert.equal(loss.blownCoverBy, 10.5);

  const push = lines.gradePvpPick(
    { spreadHome: -3, overUnder: 50, pickedSide: "home", pickedOu: "over" },
    { played: true, homeScore: 26, awayScore: 23 },
  );
  assert.equal(push.ats, "push");

  const voided = lines.gradePvpPick(
    { spreadHome: -3.5, overUnder: 52.5, pickedSide: "home", pickedOu: "under" },
    { played: false, homeScore: 0, awayScore: 0 },
  );
  assert.equal(voided.ats, "void");
  assert.equal(voided.ou, "void");

  const rec = lines.computeSeasonRecord([
    { atsResult: "win", ouResult: "win" },
    { atsResult: "loss", ouResult: "push" },
    { atsResult: "void", ouResult: "void" },
  ]);
  assert.equal(rec.ats, "1-1-0");
  assert.equal(rec.ou, "1-0-1");
});
