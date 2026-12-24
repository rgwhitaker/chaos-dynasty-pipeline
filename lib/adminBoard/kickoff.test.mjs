import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const kickoffMod = createTsLoader().load("lib/adminBoard/kickoff.ts");

function makeClaimedTask(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    taskKey: "DBM-40",
    title: "Admin Board",
    status: "active_kickoff",
    priority: "p1",
    owner: "developer",
    ownerLabel: null,
    category: "website",
    notes: "Ship tonight",
    isBlocked: false,
    blockedReason: null,
    sortOrder: 1000,
    version: 2,
    kickedOffAt: "2026-12-24T02:00:00.000Z",
    kickoffDeliveryId: "22222222-2222-4222-8222-222222222222",
    kickoffWebhookStatus: "pending",
    kickoffWebhookError: null,
    kickoffAttempts: 1,
    source: "board",
    sourceHash: null,
    externalRef: null,
    doneAt: null,
    archivedAt: null,
    createdAt: "2026-12-24T01:00:00.000Z",
    updatedAt: "2026-12-24T02:00:00.000Z",
    ...overrides,
  };
}

test("18. does not deliver when claimKickoff returns null", async () => {
  let fetchCalled = false;
  const repo = {
    async claimKickoff() {
      return null;
    },
    async recordKickoffOutcome() {
      throw new Error("should not record outcome");
    },
  };

  const result = await kickoffMod.triggerKickoffForTask({
    repo,
    taskId: "11111111-1111-4111-8111-111111111111",
    webhookConfig: { url: "https://hook.example", secret: "sec" },
    fetchImpl: async () => {
      fetchCalled = true;
      return new Response("ok", { status: 200 });
    },
  });

  assert.equal(result.claimed, false);
  assert.equal(fetchCalled, false);
});

test("19. concurrent claims result in exactly one webhook delivery", async () => {
  let alreadyClaimed = false;
  let deliveries = 0;

  const repo = {
    async claimKickoff({ deliveryId }) {
      if (alreadyClaimed) return null;
      alreadyClaimed = true;
      return makeClaimedTask({ kickoffDeliveryId: deliveryId });
    },
    async recordKickoffOutcome() {
      return makeClaimedTask({ kickoffWebhookStatus: "delivered" });
    },
  };

  const [r1, r2] = await Promise.all([
    kickoffMod.triggerKickoffForTask({
      repo,
      taskId: "11111111-1111-4111-8111-111111111111",
      webhookConfig: { url: "https://hook.example", secret: "sec" },
      fetchImpl: async () => {
        deliveries += 1;
        return new Response("ok", { status: 200 });
      },
    }),
    kickoffMod.triggerKickoffForTask({
      repo,
      taskId: "11111111-1111-4111-8111-111111111111",
      webhookConfig: { url: "https://hook.example", secret: "sec" },
      fetchImpl: async () => {
        deliveries += 1;
        return new Response("ok", { status: 200 });
      },
    }),
  ]);

  assert.equal(deliveries, 1);
  assert.equal([r1.claimed, r2.claimed].filter(Boolean).length, 1);
});

test("20. timeout, non-2xx, and missing webhook vars record failed or not_configured cleanly", async () => {
  const outcomes = [];
  const repo = {
    async claimKickoff({ deliveryId }) {
      return makeClaimedTask({ kickoffDeliveryId: deliveryId });
    },
    async recordKickoffOutcome(entry) {
      outcomes.push(entry);
      return makeClaimedTask({
        kickoffWebhookStatus: entry.status,
        kickoffWebhookError: entry.error,
      });
    },
  };

  const non2xx = await kickoffMod.triggerKickoffForTask({
    repo,
    taskId: "11111111-1111-4111-8111-111111111111",
    webhookConfig: { url: "https://hook.example", secret: "sec" },
    fetchImpl: async () => new Response("err", { status: 500 }),
  });
  assert.equal(non2xx.status, "failed");
  assert.equal(non2xx.error, "http_500");

  const timedOut = await kickoffMod.triggerKickoffForTask({
    repo,
    taskId: "11111111-1111-4111-8111-111111111111",
    webhookConfig: { url: "https://hook.example", secret: "sec" },
    fetchImpl: async () => {
      const e = new Error("timed out");
      e.name = "TimeoutError";
      throw e;
    },
  });
  assert.equal(timedOut.status, "failed");
  assert.equal(timedOut.error, "timeout");

  const notConfigured = await kickoffMod.triggerKickoffForTask({
    repo,
    taskId: "11111111-1111-4111-8111-111111111111",
    webhookConfig: { url: null, secret: null },
  });
  assert.equal(notConfigured.status, "not_configured");
  assert.equal(outcomes.length, 3);
});

test("21. retry reuses delivery id and retrigger creates a new delivery id", async () => {
  const seenDeliveryIds = [];
  const repo = {
    async claimKickoff({ deliveryId }) {
      seenDeliveryIds.push(deliveryId);
      return makeClaimedTask({ kickoffDeliveryId: deliveryId });
    },
    async recordKickoffOutcome() {
      return makeClaimedTask({ kickoffWebhookStatus: "delivered" });
    },
  };

  const retryResult = await kickoffMod.triggerKickoffForTask({
    repo,
    taskId: "11111111-1111-4111-8111-111111111111",
    retrigger: true,
    reuseDeliveryId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    webhookConfig: { url: "https://hook.example", secret: "sec" },
    fetchImpl: async () => new Response("ok", { status: 200 }),
  });
  assert.equal(retryResult.deliveryId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

  const retriggerResult = await kickoffMod.triggerKickoffForTask({
    repo,
    taskId: "11111111-1111-4111-8111-111111111111",
    retrigger: true,
    reuseDeliveryId: null,
    generateId: () => "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    webhookConfig: { url: "https://hook.example", secret: "sec" },
    fetchImpl: async () => new Response("ok", { status: 200 }),
  });
  assert.equal(retriggerResult.deliveryId, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert.deepEqual(seenDeliveryIds, [
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  ]);
});
