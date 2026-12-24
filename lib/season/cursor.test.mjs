import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const { InMemorySeasonRepository } = loader.load("lib/season/repository.ts");
const { createSeasonContextService } = loader.load("lib/season/service.ts");

function snap(season, id, seasonText, effectiveWeekIndex) {
  return {
    leagueId: 5659488,
    period: { id, season, season_text: seasonText },
    effectiveWeekIndex,
    apiDeadline: null,
    overrideActive: false,
    observedAt: "2026-09-01T00:00:00Z",
  };
}

test("current and previous cursors resolve mid-season and across season boundary", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2026, 4, "2026 REG Wk 4", 4));
  await svc.advanceSeasonState("default", snap(2026, 5, "2026 REG Wk 5", 5));

  const curr = await svc.resolveWeekCursor("default", "current");
  assert.equal(curr.seasonYear, 2026);
  assert.equal(curr.weekIndex, 5);
  assert.equal(curr.label, "Week 4");
  assert.equal(curr.isCurrentWeek, true);

  const prev = await svc.resolveWeekCursor("default", "previous");
  assert.equal(prev.seasonYear, 2026);
  assert.equal(prev.weekIndex, 4);
  assert.equal(prev.label, "Week 3");
  assert.equal(prev.crossedSeasonBoundary, false);

  /* Rollover to 2027 Preseason */
  await svc.advanceSeasonState("default", snap(2027, 1, "2027 PRE Wk 1", 0));

  /* Inject rejected and observed transitions to ensure previous skips them */
  await svc.advanceSeasonState("default", snap(2026, 9, "2026 REG Wk 9", 9));
  await svc.advanceSeasonState("default", snap(2027, 2, "2027 POST Wk 2", 0));

  const prevAcross = await svc.resolveWeekCursor("default", "previous");
  assert.equal(prevAcross.seasonYear, 2026);
  assert.equal(prevAcross.weekIndex, 5);
  assert.equal(prevAcross.label, "Week 4");
  assert.equal(prevAcross.crossedSeasonBoundary, true);
  assert.equal(prevAcross.isActiveSeason, false);
});

test("next cursor does not wrap silently past end of season", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2026, 30, "2026 Offseason", 30));
  const next = await svc.resolveWeekCursor("default", "next");
  assert.equal(next.weekIndex, 30);
  assert.equal(next.atEndOfSeason, true);
});

test("explicit historical cursor validates weekIndex range and stageIndex match", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });
  await svc.advanceSeasonState("default", snap(2027, 1, "2027 PRE Wk 1", 0));

  const ccg = await svc.resolveWeekCursor("default", { seasonYear: 2026, weekIndex: 17 });
  assert.equal(ccg.label, "Conference Championships");
  assert.equal(ccg.stageIndex, 1);
  assert.equal(ccg.phase, "conference_championship");
  assert.equal(ccg.crossedSeasonBoundary, true);

  await assert.rejects(
    () => svc.resolveWeekCursor("default", { seasonYear: 2026, stageIndex: 0, weekIndex: 17 }),
    /Mismatched stageIndex/,
  );

  await assert.rejects(
    () => svc.resolveWeekCursor("default", { seasonYear: 2026, weekIndex: 99 }),
    /Invalid weekIndex/,
  );
});
