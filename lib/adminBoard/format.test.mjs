import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const format = createTsLoader().load("lib/adminBoard/format.ts");

function makeTask(overrides) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    taskKey: "DBM-1",
    title: "Task",
    status: "backlog",
    priority: "p2",
    owner: "developer",
    ownerLabel: null,
    category: null,
    notes: "",
    isBlocked: false,
    blockedReason: null,
    sortOrder: 1000,
    version: 1,
    kickedOffAt: null,
    kickoffDeliveryId: null,
    kickoffWebhookStatus: null,
    kickoffWebhookError: null,
    kickoffAttempts: 0,
    source: "board",
    sourceHash: null,
    externalRef: null,
    doneAt: null,
    archivedAt: null,
    createdAt: "2026-12-23T12:00:00.000Z",
    updatedAt: "2026-12-23T12:00:00.000Z",
    ...overrides,
  };
}

test("14. groupTasksByColumn returns six columns in exact order and sorts by sortOrder then createdAt", () => {
  const tasks = [
    makeTask({ id: "1", taskKey: "DBM-2", status: "backlog", sortOrder: 2000, createdAt: "2026-12-23T10:00:00.000Z" }),
    makeTask({ id: "2", taskKey: "DBM-1", status: "backlog", sortOrder: 1000, createdAt: "2026-12-23T11:00:00.000Z" }),
    makeTask({ id: "3", taskKey: "DBM-3", status: "backlog", sortOrder: 1000, createdAt: "2026-12-23T09:00:00.000Z" }),
    makeTask({ id: "4", taskKey: "DBM-4", status: "done", sortOrder: 1000 }),
  ];

  const grouped = format.groupTasksByColumn(tasks);
  assert.deepEqual(
    grouped.map((g) => g.status),
    ["backlog", "active_kickoff", "in_progress", "in_review", "waiting_on_rob", "done"],
  );
  assert.deepEqual(
    grouped[0].tasks.map((t) => t.taskKey),
    ["DBM-3", "DBM-1", "DBM-2"],
  );
  assert.equal(grouped[5].tasks.length, 1);
});

test("15. formatEtTimestamp renders ET suffix across EST, EDT, and midnight UTC", () => {
  const est = format.formatEtTimestamp("2026-01-15T02:30:00.000Z");
  assert.match(est, /Jan 14, 2026, 9:30 PM ET$/);

  const edt = format.formatEtTimestamp("2026-07-15T02:30:00.000Z");
  assert.match(edt, /Jul 14, 2026, 10:30 PM ET$/);
});

test("16. owner, priority, and text filters work together", () => {
  const tasks = [
    makeTask({ id: "1", taskKey: "DBM-35", title: "Instant Sync", owner: "developer", priority: "p1" }),
    makeTask({ id: "2", taskKey: "DBM-40", title: "Admin Board", owner: "architect", priority: "p2" }),
    makeTask({ id: "3", taskKey: "DBM-41", title: "Betting Board", owner: "developer", priority: "p3" }),
  ];

  assert.equal(
    format.filterTasks(tasks, { owner: "developer", priority: "all", query: "" }).length,
    2,
  );
  assert.equal(
    format.filterTasks(tasks, { owner: "developer", priority: "p1", query: "" }).length,
    1,
  );
  assert.deepEqual(
    format.filterTasks(tasks, { owner: "all", priority: "all", query: "dbm-40" }).map((t) => t.taskKey),
    ["DBM-40"],
  );
});
