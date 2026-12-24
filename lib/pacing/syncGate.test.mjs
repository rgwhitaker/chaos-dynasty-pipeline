import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const { evaluateGate, computeGateBackoffSeconds } = createTsLoader().load("lib/pacing/syncGate.ts");

function makeGate(overrides = {}) {
  return {
    id: "gate-1",
    dynastyId: "default",
    periodKey: "1:2026:2",
    transitionId: 42,
    seasonYear: 2026,
    weekIndex: 1,
    phase: "regular",
    apiPeriodId: 2,
    periodFirstSeenAt: "2026-09-10T12:00:00.000Z",
    detectedAt: "2026-09-10T12:01:00.000Z",
    detectedBy: "poll",
    state: "waiting",
    deadlineAt: "2026-09-10T12:21:00.000Z",
    checkCount: 0,
    nextCheckAt: "2026-09-10T12:01:00.000Z",
    weeklySyncStartedAt: null,
    weeklySyncFinishedAt: null,
    readinessReport: null,
    lastSyncError: null,
    openedAt: null,
    degradedAt: null,
    commissionerAlertedAt: null,
    lobbyCardPostedAt: null,
    statusCardUpdatedAt: null,
    dropsPlannedAt: null,
    fanoutCompletedAt: null,
    ...overrides,
  };
}

test("gate stays waiting when only a light sync run exists or weekly run started before period_first_seen_at", () => {
  const gate = makeGate();
  const obs = {
    syncRuns: [
      { kind: "light", status: "ok", started_at: "2026-09-10T12:02:00.000Z", finished_at: "2026-09-10T12:02:10.000Z", trigger: "scheduled" },
      { kind: "weekly", status: "ok", started_at: "2026-09-10T11:50:00.000Z", finished_at: "2026-09-10T11:55:00.000Z", trigger: "scheduled" },
    ],
    snapshotPeriodId: 2,
    scheduleGameCount: 10,
    rosterPeriodByTeamKey: new Map([[101, 2]]),
    expectedUserTeamKeys: [101],
  };
  const res = evaluateGate(gate, obs, new Date("2026-09-10T12:03:00.000Z"));
  assert.equal(res.nextState, "waiting");
  assert.equal(res.ready, false);
  assert.equal(res.report.weeklySyncOk, false);
});

test("gate stays waiting when weekly sync is ok but a team roster period_id is older", () => {
  const gate = makeGate();
  const obs = {
    syncRuns: [
      { kind: "weekly", status: "ok", started_at: "2026-09-10T12:02:00.000Z", finished_at: "2026-09-10T12:04:00.000Z", trigger: "scheduled" },
    ],
    snapshotPeriodId: 2,
    scheduleGameCount: 10,
    rosterPeriodByTeamKey: new Map([[101, 2], [102, 1]]),
    expectedUserTeamKeys: [101, 102],
  };
  const res = evaluateGate(gate, obs, new Date("2026-09-10T12:05:00.000Z"));
  assert.equal(res.nextState, "waiting");
  assert.equal(res.report.weeklySyncOk, true);
  assert.equal(res.report.rostersReady, false);
  assert.deepEqual(res.report.outdatedRosterTeamKeys, [102]);
});

test("gate opens when weekly sync and all readiness checks pass", () => {
  const gate = makeGate();
  const obs = {
    syncRuns: [
      { kind: "weekly", status: "ok", started_at: "2026-09-10T12:02:00.000Z", finished_at: "2026-09-10T12:04:00.000Z", trigger: "scheduled" },
    ],
    snapshotPeriodId: 2,
    scheduleGameCount: 12,
    rosterPeriodByTeamKey: new Map([[101, 2], [102, 2]]),
    expectedUserTeamKeys: [101, 102],
  };
  const res = evaluateGate(gate, obs, new Date("2026-09-10T12:05:00.000Z"));
  assert.equal(res.nextState, "open");
  assert.equal(res.ready, true);
});

test("non-game week skips schedule check", () => {
  const gate = makeGate({ weekIndex: 0, phase: "preseason" });
  const obs = {
    syncRuns: [
      { kind: "weekly", status: "ok", started_at: "2026-09-10T12:02:00.000Z", finished_at: "2026-09-10T12:04:00.000Z", trigger: "scheduled" },
    ],
    snapshotPeriodId: 2,
    scheduleGameCount: 0,
    scheduleNotSynced: true,
    rosterPeriodByTeamKey: new Map([[101, 2]]),
    expectedUserTeamKeys: [101],
  };
  const res = evaluateGate(gate, obs, new Date("2026-09-10T12:05:00.000Z"));
  assert.equal(res.nextState, "open");
  assert.equal(res.report.scheduleSkipped, true);
});

test("ceiling transitions waiting gate to released_degraded and later readiness transitions it to open", () => {
  const gate = makeGate();
  const notReadyObs = {
    syncRuns: [],
    snapshotPeriodId: 2,
    scheduleGameCount: 0,
    rosterPeriodByTeamKey: new Map(),
    expectedUserTeamKeys: [101],
  };
  const degraded = evaluateGate(gate, notReadyObs, new Date("2026-09-10T12:22:00.000Z"));
  assert.equal(degraded.nextState, "released_degraded");
  assert.equal(degraded.hitCeiling, true);

  const readyObs = {
    syncRuns: [
      { kind: "weekly", status: "ok", started_at: "2026-09-10T12:30:00.000Z", finished_at: "2026-09-10T12:32:00.000Z", trigger: "scheduled" },
    ],
    snapshotPeriodId: 2,
    scheduleGameCount: 8,
    rosterPeriodByTeamKey: new Map([[101, 2]]),
    expectedUserTeamKeys: [101],
  };
  const recovered = evaluateGate({ ...gate, state: "released_degraded" }, readyObs, new Date("2026-09-10T12:35:00.000Z"));
  assert.equal(recovered.nextState, "open");
  assert.equal(recovered.ready, true);
});

test("backoff schedule steps 15s -> 30s after 5 min -> 60s after 10 min", () => {
  const detectedAt = "2026-09-10T12:00:00.000Z";
  assert.equal(computeGateBackoffSeconds(detectedAt, new Date("2026-09-10T12:02:00.000Z"), 15), 15);
  assert.equal(computeGateBackoffSeconds(detectedAt, new Date("2026-09-10T12:06:00.000Z"), 15), 30);
  assert.equal(computeGateBackoffSeconds(detectedAt, new Date("2026-09-10T12:12:00.000Z"), 15), 60);
});
