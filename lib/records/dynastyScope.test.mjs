import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const scope = loader.load("lib/records/dynastyScope.ts");

test("15. Floor resolution: min(season_year) from dynasty_seasons, current season when empty, 2026 when both unavailable", async () => {
  assert.equal(scope.DYNASTY_START_FALLBACK_YEAR, 2026);

  const seen = [];
  const fromRows = await scope.resolveDynastyStartYear(2028, {
    dynastyId: "chaos",
    listSeasons: async (id) => {
      seen.push(id);
      return [{ seasonYear: 2027 }, { seasonYear: 2026 }, { seasonYear: 2028 }, { seasonYear: "bad" }, { seasonYear: 2026.5 }];
    },
  });
  assert.equal(fromRows, 2026);
  assert.deepEqual(seen, ["chaos"]);

  /* Floor never moves up past the active season */
  const capped = await scope.resolveDynastyStartYear(2026, {
    dynastyId: "chaos",
    listSeasons: async () => [{ seasonYear: 2027 }],
  });
  assert.equal(capped, 2026);

  const empty = await scope.resolveDynastyStartYear(2027, { dynastyId: "chaos", listSeasons: async () => [] });
  assert.equal(empty, 2027);

  const failed = await scope.resolveDynastyStartYear(2027, {
    dynastyId: "chaos",
    listSeasons: async () => {
      throw new Error("db down");
    },
  });
  assert.equal(failed, 2027);

  const neither = await scope.resolveDynastyStartYear(Number.NaN, { dynastyId: "chaos", listSeasons: async () => [] });
  assert.equal(neither, 2026);
});

test("isDynastySeasonYear accepts integer and 4 digit string years, rejects missing and bad values", () => {
  assert.equal(scope.isDynastySeasonYear(2026, 2026), true);
  assert.equal(scope.isDynastySeasonYear("2027", 2026), true);
  assert.equal(scope.isDynastySeasonYear(2025, 2026), false);
  assert.equal(scope.isDynastySeasonYear(undefined, 2026), false);
  assert.equal(scope.isDynastySeasonYear(null, 2026), false);
  assert.equal(scope.isDynastySeasonYear("abc", 2026), false);
  assert.equal(scope.isDynastySeasonYear(0, 2026), false);
  assert.equal(scope.isDynastySeasonYear(2026.5, 2026), false);
});
