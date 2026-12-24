import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const { computeCompetitionRanks, getTeamSeasonMetricDirection } = loader.load("lib/analytics/ranking.ts");

test("seven teams with a tie produce competition ranks 1, 2, 2, 4 and shared percentiles", () => {
  const items = [
    { key: "A", value: 95 },
    { key: "B", value: 92 },
    { key: "C", value: 92 },
    { key: "D", value: 90 },
    { key: "E", value: 89 },
    { key: "F", value: 88 },
    { key: "G", value: 85 },
  ];
  const ranks = computeCompetitionRanks(items, "higher");
  assert.equal(ranks.get("A").rank, 1);
  assert.equal(ranks.get("A").percentile, 100);
  assert.equal(ranks.get("B").rank, 2);
  assert.equal(ranks.get("C").rank, 2);
  assert.equal(ranks.get("B").percentile, ranks.get("C").percentile);
  assert.equal(ranks.get("B").percentile, 66.7);
  assert.equal(ranks.get("D").rank, 4);
  assert.equal(ranks.get("G").rank, 7);
  assert.equal(ranks.get("G").percentile, 0);
  assert.equal(ranks.get("A").of, 7);
});

test("lower is better direction for points against and defensive yards", () => {
  assert.equal(getTeamSeasonMetricDirection("points_against_per_game"), "lower");
  assert.equal(getTeamSeasonMetricDirection("def_yards_per_game"), "lower");
  assert.equal(getTeamSeasonMetricDirection("sacks_allowed"), "lower");
  assert.equal(getTeamSeasonMetricDirection("off_yards_per_play"), "higher");

  const ranks = computeCompetitionRanks(
    [
      { key: "BestDef", value: 14.5 },
      { key: "MidDef", value: 21.0 },
      { key: "WorstDef", value: 34.0 },
    ],
    "lower",
  );
  assert.equal(ranks.get("BestDef").rank, 1);
  assert.equal(ranks.get("BestDef").percentile, 100);
  assert.equal(ranks.get("WorstDef").rank, 3);
  assert.equal(ranks.get("WorstDef").percentile, 0);
});

test("percentile is null when fewer than 2 valid values exist", () => {
  const ranks = computeCompetitionRanks(
    [
      { key: "Solo", value: 90 },
      { key: "NullOne", value: null },
    ],
    "higher",
  );
  assert.equal(ranks.get("Solo").rank, 1);
  assert.equal(ranks.get("Solo").percentile, null);
  assert.equal(ranks.get("Solo").of, 1);
  assert.equal(ranks.has("NullOne"), false);
});
