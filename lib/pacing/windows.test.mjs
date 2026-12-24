import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const {
  planOrganicDrops,
  isWithinEtWakingHours,
  BLITZ_WINDOW_MIN_MS,
  BLITZ_WINDOW_MAX_MS,
  MIN_DROP_GAP_MS,
  MIN_GAP_FROM_T0_MS,
  MIN_GAP_FROM_BLITZ_MS,
  BLITZ_DEADLINE_BUFFER_MS,
  HIGHLIGHT_DEADLINE_BUFFER_MS,
} = createTsLoader().load("lib/pacing/windows.ts");

test("planned drops stay within 9:00 AM to 10:30 PM ET across EST, EDT, and DST transition days", () => {
  const testDates = [
    new Date("2026-01-15T02:00:00Z"), // Winter EST
    new Date("2026-03-07T23:00:00Z"), // Spring forward DST weekend
    new Date("2026-07-10T18:00:00Z"), // Summer EDT
    new Date("2026-10-31T23:00:00Z"), // Fall back DST weekend
  ];
  for (const openedAt of testDates) {
    const deadline = new Date(openedAt.getTime() + 72 * 3600_000);
    const plan = planOrganicDrops({
      dynastyId: "default",
      periodKey: `1:2026:${openedAt.getUTCMonth() + 1}`,
      openedAt,
      deadline,
      includeBlitzEpisode: true,
      highlightKinds: ["blitz_xpost", "record_book_alert"],
    });
    assert.equal(plan.length, 3);
    const blitz = plan.find((p) => p.kind === "blitz_episode");
    assert.ok(blitz && blitz.scheduledFor);
    const blitzMs = blitz.scheduledFor.getTime();
    assert.equal(isWithinEtWakingHours(blitz.scheduledFor), true);
    assert.ok(blitzMs >= openedAt.getTime() + BLITZ_WINDOW_MIN_MS);
    assert.ok(blitzMs <= openedAt.getTime() + BLITZ_WINDOW_MAX_MS);
    assert.ok(blitzMs <= deadline.getTime() - BLITZ_DEADLINE_BUFFER_MS);

    const scheduled = plan.filter((p) => p.scheduledFor).map((p) => p.scheduledFor.getTime());
    for (const ms of scheduled) {
      assert.equal(isWithinEtWakingHours(new Date(ms)), true);
      assert.ok(Math.abs(ms - openedAt.getTime()) >= MIN_GAP_FROM_T0_MS);
    }
    const highlights = plan.filter((p) => p.kind !== "blitz_episode" && p.scheduledFor);
    for (const h of highlights) {
      const hMs = h.scheduledFor.getTime();
      assert.ok(Math.abs(hMs - blitzMs) >= MIN_GAP_FROM_BLITZ_MS);
      assert.ok(hMs <= deadline.getTime() - HIGHLIGHT_DEADLINE_BUFFER_MS);
    }
    for (let i = 0; i < scheduled.length; i++) {
      for (let j = i + 1; j < scheduled.length; j++) {
        assert.ok(Math.abs(scheduled[i] - scheduled[j]) >= MIN_DROP_GAP_MS);
      }
    }
  }
});

test("planOrganicDrops is deterministic for identical seed and varies across periods", () => {
  const openedAt = new Date("2026-09-10T15:00:00Z");
  const deadline = new Date("2026-09-13T15:00:00Z");
  const a = planOrganicDrops({
    dynastyId: "default",
    periodKey: "1:2026:2",
    openedAt,
    deadline,
    includeBlitzEpisode: true,
    highlightKinds: ["blitz_xpost", "blitz_xpost"],
  });
  const b = planOrganicDrops({
    dynastyId: "default",
    periodKey: "1:2026:2",
    openedAt,
    deadline,
    includeBlitzEpisode: true,
    highlightKinds: ["blitz_xpost", "blitz_xpost"],
  });
  const c = planOrganicDrops({
    dynastyId: "default",
    periodKey: "1:2026:3",
    openedAt,
    deadline,
    includeBlitzEpisode: true,
    highlightKinds: ["blitz_xpost", "blitz_xpost"],
  });
  assert.deepEqual(
    a.map((x) => x.scheduledFor?.toISOString()),
    b.map((x) => x.scheduledFor?.toISOString()),
  );
  assert.notDeepEqual(
    a.map((x) => x.scheduledFor?.toISOString()),
    c.map((x) => x.scheduledFor?.toISOString()),
  );
});

test("impossible window yields no_feasible_window instead of an off-hours time", () => {
  const openedAt = new Date("2026-09-10T04:00:00Z"); // Midnight ET
  const deadline = new Date("2026-09-10T08:00:00Z"); // 4 AM ET (no waking hours at all)
  const plan = planOrganicDrops({
    dynastyId: "default",
    periodKey: "1:2026:9",
    openedAt,
    deadline,
    includeBlitzEpisode: true,
    highlightKinds: ["blitz_xpost"],
  });
  for (const item of plan) {
    assert.equal(item.scheduledFor, null);
    assert.equal(item.skipReason, "no_feasible_window");
  }
});
