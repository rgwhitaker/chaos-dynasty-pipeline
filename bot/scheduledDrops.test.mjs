import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../lib/season/testLoader.mjs";

const loader = createTsLoader({
  "@/lib/supabase/service": {
    hasSupabaseServiceCredentials: () => false,
    getSupabaseServiceClient: () => { throw new Error("not used"); },
  },
  "@/bot/blitzRoom": {
    enqueueBlitzEpisode: async () => true,
    processBlitzEpisodes: async () => ({ processed: 1 }),
  },
  "@/bot/blitzRoomXposts": {
    deliverOneBlitzXpostDrop: async () => ({ posted: true, channelId: "lobby", messageId: "m1" }),
  },
  "@/bot/records": {
    deliverOneRecordBookAlertDrop: async () => ({ posted: true, channelId: "lobby", messageId: "m2" }),
  },
  "@/bot/seasonContext": {
    getSeasonContextService: () => ({
      getActiveSeasonContext: async () => ({ apiPeriodKey: "1:2026:2" }),
    }),
  },
  "@/bot/store/readyStore": {
    getReadyStore: () => ({ getWeekState: async () => ({ apiPeriodKey: "1:2026:2" }) }),
  },
  "@/bot/logger": { logBot: () => {}, logError: () => {} },
});

const { InMemoryScheduledDropStore, SCHEDULED_DROP_COLUMNS } = loader.load("bot/store/scheduledDropStore.ts");
const { processScheduledDrops } = loader.load("bot/scheduledDrops.ts");
const { buildPlannedDrops } = loader.load("lib/pacing/dropPlanner.ts");

test("atomic claim returns one row, concurrent claims never double-claim, and expired lease returns to scheduled", async () => {
  let clock = new Date("2026-09-10T16:00:00Z");
  const store = new InMemoryScheduledDropStore(() => clock);
  await store.insertPlannedDrops([
    {
      dynastyId: "default",
      periodKey: "1:2026:2",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 1,
      phase: "regular",
      kind: "blitz_episode",
      slot: 0,
      sourceRef: null,
      scheduledFor: "2026-09-10T15:30:00Z",
      status: "scheduled",
    },
  ]);

  const [c1, c2] = await Promise.all([
    store.claimDueDrop("default", "tok-1", "1:2026:2"),
    store.claimDueDrop("default", "tok-2", "1:2026:2"),
  ]);
  assert.ok((c1 && !c2) || (!c1 && c2));

  // Advance past 15-minute lease
  clock = new Date("2026-09-10T16:16:00Z");
  const reclaimed = await store.claimDueDrop("default", "tok-3", "1:2026:2");
  assert.ok(reclaimed);
  assert.equal(reclaimed.claimToken, "tok-3");
});

test("3 failed attempts transition drop to terminal failed; late beyond 6h becomes skipped_stale", async () => {
  let clock = new Date("2026-09-10T16:00:00Z");
  const store = new InMemoryScheduledDropStore(() => clock);
  await store.insertPlannedDrops([
    {
      dynastyId: "default",
      periodKey: "1:2026:2",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 1,
      phase: "regular",
      kind: "blitz_xpost",
      slot: 0,
      sourceRef: null,
      scheduledFor: "2026-09-10T15:00:00Z",
      status: "scheduled",
    },
    {
      dynastyId: "default",
      periodKey: "1:2026:2",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 1,
      phase: "regular",
      kind: "record_book_alert",
      slot: 0,
      sourceRef: null,
      scheduledFor: "2026-09-10T09:00:00Z", // 7h late
      status: "scheduled",
    },
  ]);

  const staleCount = await store.markStaleDrops("default", new Date(clock.getTime() - 6 * 3600_000).toISOString());
  assert.equal(staleCount, 1);

  for (let attempt = 1; attempt <= 3; attempt++) {
    const claimed = await store.claimDueDrop("default", "tok-" + attempt, "1:2026:2");
    assert.ok(claimed);
    await store.finishDrop({ id: claimed.id, claimToken: "tok-" + attempt, status: "failed", error: "boom" });
    clock = new Date(clock.getTime() + 11 * 60_000);
  }
  const drops = await store.listDropsForPeriod("default", "1:2026:2");
  const failedRow = drops.find((d) => d.kind === "blitz_xpost");
  const staleRow = drops.find((d) => d.kind === "record_book_alert");
  assert.equal(failedRow.status, "failed");
  assert.equal(failedRow.attempts, 3);
  assert.equal(staleRow.status, "skipped_stale");
});

test("early advance cancels prior period drops even when due; blitz_episode calls enqueueBlitzEpisode once", async () => {
  const clock = new Date("2026-09-10T20:00:00Z");
  const store = new InMemoryScheduledDropStore(() => clock);
  await store.insertPlannedDrops([
    {
      dynastyId: "default",
      periodKey: "1:2026:1",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 1,
      phase: "regular",
      kind: "blitz_xpost",
      slot: 0,
      sourceRef: null,
      scheduledFor: "2026-09-10T18:00:00Z",
      status: "scheduled",
    },
    {
      dynastyId: "default",
      periodKey: "1:2026:2",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 2,
      phase: "regular",
      kind: "blitz_episode",
      slot: 0,
      sourceRef: null,
      scheduledFor: "2026-09-10T19:00:00Z",
      status: "scheduled",
    },
  ]);

  let enqueueCalls = 0;
  let workerCalls = 0;
  const res = await processScheduledDrops({}, {
    dropStore: store,
    getCurrentPeriodKey: async () => "1:2026:2",
    enqueueEpisode: async () => { enqueueCalls += 1; return true; },
    runBlitzWorker: async () => { workerCalls += 1; },
    now: () => clock,
  });

  assert.equal(res.dispatched, 1);
  assert.equal(enqueueCalls, 1);
  assert.equal(workerCalls, 1);
  const oldDrops = await store.listDropsForPeriod("default", "1:2026:1");
  assert.equal(oldDrops[0].status, "canceled_early_advance");
});

test("shared weekly cap limits Record Book + Blitz X-posts to 2 per week and preseason/offseason plan 0 drops", () => {
  const regularPlan = buildPlannedDrops({
    dynastyId: "default",
    periodKey: "1:2026:2",
    gateId: "g1",
    seasonYear: 2026,
    weekIndex: 1,
    phase: "regular",
    openedAt: new Date("2026-09-10T15:00:00Z"),
    deadline: new Date("2026-09-13T15:00:00Z"),
    recordBookPostedCount: 1,
    blitzXpostsPostedCount: 0,
    pendingRecordBookCount: 2,
  });
  const highlights = regularPlan.filter((d) => d.kind !== "blitz_episode");
  assert.equal(highlights.length, 2); // 1 remaining non-rumor + 1 reserved rumor_mill slot

  const preseasonPlan = buildPlannedDrops({
    dynastyId: "default",
    periodKey: "1:2026:0",
    gateId: "g0",
    seasonYear: 2026,
    weekIndex: 0,
    phase: "preseason",
    openedAt: new Date("2026-09-10T15:00:00Z"),
    deadline: null,
    recordBookPostedCount: 0,
    blitzXpostsPostedCount: 0,
    pendingRecordBookCount: 1,
  });
  assert.equal(preseasonPlan.length, 0);
});

test("SCHEDULED_DROP_COLUMNS only selects real columns defined in migration 20261223000020", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261223000020_instant_sync_and_organic_pacing.sql", import.meta.url),
    "utf8",
  );
  for (const col of SCHEDULED_DROP_COLUMNS.split(",").map((c) => c.trim())) {
    assert.match(sql, new RegExp("\\b" + col + "\\b"), `Missing column ${col} in 000020 migration`);
  }
});

test("blitz_episode planned at gate release is due immediately at 2 AM ET while X-post drops stay paced into waking hours", () => {
  const twoAmEt = new Date("2026-12-24T07:00:00Z"); // 2:00 AM EST
  const plan = buildPlannedDrops({
    dynastyId: "default",
    periodKey: "5659488:2026:4340",
    gateId: "g1",
    seasonYear: 2026,
    weekIndex: 2,
    phase: "regular",
    openedAt: twoAmEt,
    now: twoAmEt,
    deadline: null,
    recordBookPostedCount: 0,
    blitzXpostsPostedCount: 0,
    pendingRecordBookCount: 1,
    pendingBlitzXpostCount: 1,
  });
  const blitz = plan.find((d) => d.kind === "blitz_episode");
  assert.ok(blitz);
  assert.equal(blitz.status, "scheduled");
  assert.equal(Date.parse(blitz.scheduledFor), twoAmEt.getTime());
  const xposts = plan.filter((d) => d.kind !== "blitz_episode");
  assert.equal(xposts.length, 3); // 1 record_book_alert + 1 blitz_xpost + 1 rumor_mill
  for (const x of xposts) {
    assert.equal(x.status, "scheduled");
    const ms = Date.parse(x.scheduledFor);
    assert.ok(ms >= twoAmEt.getTime() + 3 * 3600_000);
    const etHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(new Date(ms)));
    assert.ok(etHour >= 9 && etHour <= 22, "X-post stays in ET waking hours");
  }
});

test("blitz_episode scheduled overnight is dispatched without any waking-hours block", async () => {
  const twoAmEt = new Date("2026-12-24T07:00:00Z");
  const store = new InMemoryScheduledDropStore(() => twoAmEt);
  await store.insertPlannedDrops([
    {
      dynastyId: "default",
      periodKey: "5659488:2026:4340",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 2,
      phase: "regular",
      kind: "blitz_episode",
      slot: 0,
      sourceRef: null,
      scheduledFor: twoAmEt.toISOString(),
      status: "scheduled",
    },
    {
      dynastyId: "default",
      periodKey: "5659488:2026:4340",
      gateId: null,
      seasonYear: 2026,
      weekIndex: 2,
      phase: "regular",
      kind: "blitz_xpost",
      slot: 0,
      sourceRef: null,
      scheduledFor: "2026-12-24T15:00:00Z",
      status: "scheduled",
    },
  ]);
  let enqueueCalls = 0;
  const res = await processScheduledDrops({}, {
    dropStore: store,
    getCurrentPeriodKey: async () => "5659488:2026:4340",
    enqueueEpisode: async () => { enqueueCalls += 1; return true; },
    runBlitzWorker: async () => {},
    now: () => twoAmEt,
  });
  assert.equal(res.dispatched, 1);
  assert.equal(enqueueCalls, 1);
  const drops = await store.listDropsForPeriod("default", "5659488:2026:4340");
  assert.equal(drops.find((d) => d.kind === "blitz_episode").status, "posted");
  assert.equal(drops.find((d) => d.kind === "blitz_xpost").status, "scheduled");
});
