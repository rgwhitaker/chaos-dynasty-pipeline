import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const { InMemorySeasonRepository } = loader.load("lib/season/repository.ts");
const { createSeasonContextService } = loader.load("lib/season/service.ts");

function snap(season, id, seasonText, effectiveWeekIndex, extra = {}) {
  return {
    leagueId: 5659488,
    period: { id, season, season_text: seasonText },
    effectiveWeekIndex,
    apiDeadline: "2026-09-01T00:00:00Z",
    overrideActive: false,
    observedAt: "2026-08-30T12:00:00Z",
    ...extra,
  };
}

test("initial_sync creates season, pointer, and logs transition without event", async () => {
  const repo = new InMemorySeasonRepository();
  const events = [];
  const svc = createSeasonContextService({ repository: repo, onTransition: (e) => events.push(e) });

  const res = await svc.advanceSeasonState("default", snap(2026, 1, "2026 PRE Wk 1", 0));
  assert.equal(res.changed, true);
  assert.equal(res.outcome, "initial_sync");
  assert.equal(res.event, null);
  assert.equal(events.length, 0);

  const ctx = await svc.getActiveSeasonContext("default");
  assert.equal(ctx.seasonYear, 2026);
  assert.equal(ctx.seasonNumber, 1);
  assert.equal(ctx.weekIndex, 0);
  assert.equal(ctx.weekLabel, "Preseason Setup");
  assert.equal(ctx.phase, "preseason");
});

test("normal week_advance and stage_change emit events", async () => {
  const repo = new InMemorySeasonRepository();
  const events = [];
  const svc = createSeasonContextService({ repository: repo, onTransition: (e) => events.push(e) });

  await svc.advanceSeasonState("default", snap(2026, 4, "2026 REG Wk 4", 4)); /* Week 3 (idx 4) */
  const adv = await svc.advanceSeasonState("default", snap(2026, 5, "2026 REG Wk 5", 5)); /* Week 4 (idx 5) */
  assert.equal(adv.changed, true);
  assert.equal(adv.outcome, "week_advance");
  assert.equal(adv.event.to.label, "Week 4");
  assert.equal(events.length, 1);

  await svc.advanceSeasonState("default", snap(2026, 16, "2026 REG Wk 16", 16)); /* Week 15 (idx 16) */
  const ccg = await svc.advanceSeasonState("default", snap(2026, 17, "2026 Conference Championships", 17));
  assert.equal(ccg.changed, true);
  assert.equal(ccg.outcome, "stage_change");
  assert.equal(ccg.event.to.stageIndex, 1);
  assert.equal(ccg.event.to.phase, "conference_championship");
});

test("no_op on repeated period and PRE Wk 1 -> PRE Wk 2", async () => {
  const repo = new InMemorySeasonRepository();
  const events = [];
  const svc = createSeasonContextService({ repository: repo, onTransition: (e) => events.push(e) });

  await svc.advanceSeasonState("default", snap(2026, 1, "2026 PRE Wk 1", 0));
  const same = await svc.advanceSeasonState("default", snap(2026, 1, "2026 PRE Wk 1", 0));
  assert.equal(same.changed, false);
  assert.equal(same.outcome, "no_op");

  const pre2 = await svc.advanceSeasonState("default", snap(2026, 2, "2026 PRE Wk 2", 0));
  assert.equal(pre2.changed, false);
  assert.equal(pre2.outcome, "no_op");
  assert.equal(events.length, 0);
});

test("same-index rollover 2026 Preseason -> 2027 Preseason is season_rollover, not no_op", async () => {
  const repo = new InMemorySeasonRepository();
  const events = [];
  const svc = createSeasonContextService({ repository: repo, onTransition: (e) => events.push(e) });

  await svc.advanceSeasonState("default", snap(2026, 1, "2026 PRE Wk 1", 0));
  const roll = await svc.advanceSeasonState("default", snap(2027, 1, "2027 PRE Wk 1", 0), {
    closeSeasonPayload: {
      championTeamName: "Alabama",
      championCoachName: "Rob",
      finalEloSnapshotJson: [{ name: "Rob", rating: 1620, rank: 1 }],
      summaryJson: { deliveredEpisodeCount: 15 },
    },
  });
  assert.equal(roll.changed, true);
  assert.equal(roll.outcome, "season_rollover");
  assert.equal(roll.event.isSeasonRollover, true);
  assert.equal(events.length, 1);

  const seasons = await svc.listSeasons("default");
  assert.equal(seasons.length, 2);
  assert.equal(seasons[0].seasonYear, 2027);
  assert.equal(seasons[0].seasonNumber, 2);
  assert.equal(seasons[0].status, "active");
  assert.equal(seasons[1].seasonYear, 2026);
  assert.equal(seasons[1].status, "completed");
  assert.equal(seasons[1].championTeamName, "Alabama");
});

test("backwards regression is rejected unless commissioner passes forceReset", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2027, 3, "2027 REG Wk 3", 3));
  const rejected = await svc.advanceSeasonState("default", snap(2026, 15, "2026 REG Wk 15", 15));
  assert.equal(rejected.outcome, "regression_rejected");
  assert.equal(rejected.event, null);

  const ctxAfterReject = await svc.getActiveSeasonContext("default");
  assert.equal(ctxAfterReject.seasonYear, 2027);
  assert.equal(ctxAfterReject.weekIndex, 3);

  const forced = await svc.advanceSeasonState(
    "default",
    snap(2026, 15, "2026 REG Wk 15", 15),
    { forceReset: true, actorDiscordId: "rob-123", reason: "EA sync rollback" },
  );
  assert.equal(forced.changed, true);
  assert.equal(forced.outcome, "commissioner_force_reset");
  const ctxAfterForce = await svc.getActiveSeasonContext("default");
  assert.equal(ctxAfterForce.seasonYear, 2026);
  assert.equal(ctxAfterForce.weekIndex, 15);
});

test("multi-week skip records skipped_week_indexes [4, 5] for Week 2 -> Week 5", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2026, 3, "2026 REG Wk 3", 3)); /* Week 2 = idx 3 */
  const skip = await svc.advanceSeasonState("default", snap(2026, 6, "2026 REG Wk 6", 6)); /* Week 5 = idx 6 */
  assert.equal(skip.outcome, "week_skip");
  assert.deepEqual(skip.event.skippedWeekIndexes, [4, 5]);
});

test("skip across rollover 2026 National Championship -> 2027 Week 0 records skipped indexes", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2026, 21, "2026 National Championship", 21));
  const roll = await svc.advanceSeasonState("default", snap(2027, 2, "2027 REG Wk 1", 1));
  assert.equal(roll.outcome, "season_rollover");
  assert.equal(roll.event.isSeasonRollover, true);
  assert.equal(roll.event.to.label, "Week 0");
  assert.ok(roll.event.skippedWeekIndexes.includes(22));
  assert.ok(roll.event.skippedWeekIndexes.includes(30));
  assert.ok(roll.event.skippedWeekIndexes.includes(0));
});

test("unresolved label bare POST Wk 2 sets last_resolved = false and preserves pointer", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2026, 17, "2026 Conference Championships", 17));
  const obs = await svc.advanceSeasonState("default", snap(2026, 18, "2026 POST Wk 2", 17));
  assert.equal(obs.outcome, "unresolved_label");
  assert.equal(obs.event, null);

  const ctx = await svc.getActiveSeasonContext("default");
  assert.equal(ctx.weekIndex, 17);
  assert.equal(ctx.lastResolved, false);
});

test("commissioner week override within bound period records commissioner_week_change", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2026, 5, "2026 REG Wk 5", 5));
  const ovr = await svc.advanceSeasonState(
    "default",
    snap(2026, 5, "2026 REG Wk 5", 6, { overrideActive: true }),
  );
  assert.equal(ovr.changed, true);
  assert.equal(ovr.outcome, "commissioner_week_change");
  assert.equal(ovr.event.to.weekIndex, 6);
});

test("idempotency: replaying exact same transition snapshot does not insert a duplicate row", async () => {
  const repo = new InMemorySeasonRepository();
  const svc = createSeasonContextService({ repository: repo });

  await svc.advanceSeasonState("default", snap(2026, 1, "2026 PRE Wk 1", 0));
  const first = await svc.advanceSeasonState("default", snap(2026, 2, "2026 REG Wk 1", 1));
  assert.equal(first.changed, true);

  const transitionsBefore = await repo.listTransitions("default");
  const replay = await svc.advanceSeasonState("default", snap(2026, 2, "2026 REG Wk 1", 1));
  assert.equal(replay.changed, false);
  const transitionsAfter = await repo.listTransitions("default");
  assert.equal(transitionsAfter.length, transitionsBefore.length);
});
