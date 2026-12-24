import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const scope = loader.load("lib/season/scope.ts");
const { InMemorySeasonRepository } = loader.load("lib/season/repository.ts");
const { createSeasonContextService } = loader.load("lib/season/service.ts");

const seasons = [
  {
    dynastyId: "default",
    leagueId: 5659488,
    seasonYear: 2027,
    seasonNumber: 2,
    status: "active",
    startedAt: "2027-08-01T00:00:00Z",
    completedAt: null,
    championTeamName: null,
    championCoachName: null,
  },
  {
    dynastyId: "default",
    leagueId: 5659488,
    seasonYear: 2026,
    seasonNumber: 1,
    status: "completed",
    startedAt: "2026-08-01T00:00:00Z",
    completedAt: "2027-07-01T00:00:00Z",
    championTeamName: "Alabama",
    championCoachName: "Rob",
  },
];

test("parseSeasonScopeParam handles undefined, all, valid year, and invalid/unknown values", () => {
  assert.deepEqual(scope.parseSeasonScopeParam(undefined, seasons), { scope: { mode: "active" } });
  assert.deepEqual(scope.parseSeasonScopeParam("", seasons), { scope: { mode: "active" } });
  assert.deepEqual(scope.parseSeasonScopeParam("all", seasons), { scope: { mode: "all_time" } });
  assert.deepEqual(scope.parseSeasonScopeParam("2026", seasons), {
    scope: { mode: "season", seasonYear: 2026 },
  });

  const badText = scope.parseSeasonScopeParam("abc", seasons);
  assert.deepEqual(badText.scope, { mode: "active" });
  assert.ok(badText.warning);

  const unknownYear = scope.parseSeasonScopeParam("2020", seasons);
  assert.deepEqual(unknownYear.scope, { mode: "active" });
  assert.ok(unknownYear.warning);
});

test("resolveSeasonScope returns correct season lists for active, season, unknown, and all_time", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", {
    leagueId: 5659488,
    period: { id: 1, season: 2026, season_text: "2026 PRE Wk 1" },
    effectiveWeekIndex: 0,
    apiDeadline: null,
    overrideActive: false,
    observedAt: "2026-08-01T00:00:00Z",
  });
  await svc.advanceSeasonState("default", {
    leagueId: 5659488,
    period: { id: 1, season: 2027, season_text: "2027 PRE Wk 1" },
    effectiveWeekIndex: 0,
    apiDeadline: null,
    overrideActive: false,
    observedAt: "2027-08-01T00:00:00Z",
  });

  assert.deepEqual(await svc.resolveSeasonScope("default", { mode: "active" }), {
    seasons: [2027],
    isAllTime: false,
  });
  assert.deepEqual(await svc.resolveSeasonScope("default", { mode: "season", seasonYear: 2026 }), {
    seasons: [2026],
    isAllTime: false,
  });
  assert.deepEqual(await svc.resolveSeasonScope("default", { mode: "season", seasonYear: 2020 }), {
    seasons: [],
    isAllTime: false,
    notFound: true,
  });
  assert.deepEqual(await svc.resolveSeasonScope("default", { mode: "all_time" }), {
    seasons: [2027, 2026],
    isAllTime: true,
  });
});
