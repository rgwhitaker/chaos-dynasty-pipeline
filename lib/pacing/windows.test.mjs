import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const {
  planOrganicDrops,
  isWithinEtWakingHours,
  MIN_DROP_GAP_MS,
  MIN_GAP_FROM_T0_MS,
  MIN_GAP_FROM_BLITZ_MS,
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
    assert.equal(blitzMs, openedAt.getTime()); // Blitz episode is immediate, no time gate

    const scheduled = plan.filter((p) => p.kind !== "blitz_episode" && p.scheduledFor).map((p) => p.scheduledFor.getTime());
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
  const blitz = plan.find((p) => p.kind === "blitz_episode");
  assert.equal(blitz.scheduledFor.getTime(), openedAt.getTime()); // Blitz still runs immediately overnight
  for (const item of plan.filter((p) => p.kind !== "blitz_episode")) {
    assert.equal(item.scheduledFor, null);
    assert.equal(item.skipReason, "no_feasible_window");
  }
});

test("blitz_episode is scheduled for now with zero delay even at 2 AM ET and during degraded recovery", () => {
  const twoAmEt = new Date("2026-12-24T07:00:00Z"); // 2:00 AM EST
  assert.equal(isWithinEtWakingHours(twoAmEt), false);
  const plan = planOrganicDrops({
    dynastyId: "default",
    periodKey: "5659488:2026:4340",
    openedAt: twoAmEt,
    deadline: null,
    includeBlitzEpisode: true,
    highlightKinds: ["record_book_alert", "blitz_xpost"],
  });
  const blitz = plan.find((p) => p.kind === "blitz_episode");
  assert.equal(blitz.scheduledFor.getTime(), twoAmEt.getTime());
  assert.equal(blitz.status, undefined);
  for (const h of plan.filter((p) => p.kind !== "blitz_episode")) {
    assert.ok(h.scheduledFor, "highlights still get a paced slot");
    assert.equal(isWithinEtWakingHours(h.scheduledFor), true);
    assert.ok(h.scheduledFor.getTime() >= twoAmEt.getTime() + MIN_GAP_FROM_T0_MS);
    assert.ok(h.scheduledFor.getTime() - blitz.scheduledFor.getTime() >= MIN_GAP_FROM_BLITZ_MS);
  }

  const openedAt = new Date("2026-12-24T14:29:00Z");
  const later = new Date("2026-12-24T20:00:00Z");
  const recovered = planOrganicDrops({
    dynastyId: "default",
    periodKey: "5659488:2026:4340",
    openedAt,
    now: later,
    deadline: null,
    includeBlitzEpisode: true,
    highlightKinds: [],
  });
  assert.equal(recovered[0].scheduledFor.getTime(), later.getTime());
});
