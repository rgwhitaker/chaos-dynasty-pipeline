import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const load = (name) => loader.load(name.startsWith("@/") ? name.slice(2) : name);
const metering = load("@/lib/ai/metering");

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("metered text call records one estimated row", async () => {
  const rows = [];
  metering.setAiUsageSinkForTests(async (row) => { rows.push(row); });
  const response = await metering.meteredFetch(
    { feature: "discord_chat", periodKey: "5659488:2026:5275" },
    { kind: "text", provider: "xai", requestedModel: "grok-3-latest" },
    async () => jsonResponse(200, {
      model: "grok-4.3",
      choices: [{ message: { content: "hi" } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100, cost_in_usd_ticks: 20_000_000_000 },
    }),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, "hi");
  await metering.flushAiUsage();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].feature, "discord_chat");
  assert.equal(rows[0].period_key, "5659488:2026:5275");
  assert.equal(rows[0].model, "grok-4.3");
  assert.equal(rows[0].counts_toward_cap, false);
  assert.equal(rows[0].provider_cost_usd, 2);
  metering.setAiUsageSinkForTests(undefined);
});

test("HTTP failure without usage is failed and zero cost", async () => {
  const rows = [];
  metering.setAiUsageSinkForTests(async (row) => { rows.push(row); });
  await metering.meteredFetch(
    { feature: "avatars" },
    { kind: "image_edit", provider: "xai", requestedModel: "grok-imagine-image", inputImages: 1 },
    async () => jsonResponse(500, { error: "nope" }),
  );
  await metering.flushAiUsage();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "error");
  assert.equal(rows[0].cost_status, "failed");
  assert.equal(rows[0].estimated_cost_usd, 0);
  metering.setAiUsageSinkForTests(undefined);
});

test("timeouts are unknown and ledger failures do not change the provider result", async () => {
  metering.setAiUsageSinkForTests(async () => { throw Object.assign(new Error("down"), { code: "08006" }); });
  await assert.rejects(
    () => metering.meteredFetch(
      { feature: "blitz_tts" },
      { kind: "tts", provider: "xai", requestedModel: "xai-tts", characters: 4 },
      async () => { const error = new Error("timed out"); error.name = "TimeoutError"; throw error; },
    ),
    /timed out/,
  );
  const rows = [];
  metering.setAiUsageSinkForTests((row) => { rows.push(row); return { error: { code: "23505" } }; });
  const ok = await metering.meteredFetch(
    { feature: "daily_drive" },
    { kind: "text", provider: "xai", requestedModel: "grok-4.3" },
    async () => jsonResponse(200, { usage: { prompt_tokens: 1, completion_tokens: 1 } }),
  );
  assert.equal(ok.status, 200);
  await metering.flushAiUsage();
  metering.setAiUsageSinkForTests(undefined);
});

test("stream records the latest usage once and missing usage is unknown", async () => {
  const rows = [];
  metering.setAiUsageSinkForTests(async (row) => { rows.push(row); });
  await metering.withMeteredStream(
    { feature: "blitz_script" },
    { kind: "text", provider: "xai", requestedModel: "grok-4.7-latest" },
    async (capture) => {
      capture.capture({ model: "grok-4.7", usage: { prompt_tokens: 10, completion_tokens: 2 } });
      capture.capture({ model: "grok-4.7", usage: { prompt_tokens: 20, completion_tokens: 4 } });
      return "done";
    },
  );
  await metering.withMeteredStream(
    { feature: "blitz_script" },
    { kind: "text", provider: "xai", requestedModel: "grok-4.7-latest" },
    async () => "cut off",
  );
  await metering.flushAiUsage();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].prompt_tokens, 20);
  assert.equal(rows[1].cost_status, "unknown");
  metering.setAiUsageSinkForTests(undefined);
});

test("scope supplies period unless the explicit context sets it, and concurrent scopes stay separate", async () => {
  const rows = [];
  metering.setAiUsageSinkForTests(async (row) => { rows.push(row); });
  await Promise.all([
    metering.withAiUsageScope({ periodKey: "a", dynastyId: "d1" }, () => metering.meteredFetch(
      { feature: "portal_scout" },
      { kind: "text", provider: "xai", requestedModel: "grok-4.3" },
      async () => jsonResponse(200, { usage: { prompt_tokens: 1, completion_tokens: 1 } }),
    )),
    metering.withAiUsageScope({ periodKey: "b", dynastyId: "d2" }, () => metering.meteredFetch(
      { feature: "portal_scout", periodKey: "explicit" },
      { kind: "text", provider: "xai", requestedModel: "grok-4.3" },
      async () => jsonResponse(200, { usage: { prompt_tokens: 1, completion_tokens: 1 } }),
    )),
  ]);
  await metering.flushAiUsage();
  const periods = rows.map((row) => row.period_key).sort();
  assert.deepEqual(periods, ["a", "explicit"]);
  metering.setAiUsageSinkForTests(undefined);
});

test("offline mode writes nothing", async () => {
  const rows = [];
  metering.setAiUsageSinkForTests(async (row) => { rows.push(row); });
  metering.setAiUsageOfflineCheck(() => true);
  await metering.meteredFetch(
    { feature: "blitz_script" },
    { kind: "text", provider: "xai", requestedModel: "grok-4.3" },
    async () => jsonResponse(200, { usage: { prompt_tokens: 1, completion_tokens: 1 } }),
  );
  await metering.flushAiUsage();
  assert.equal(rows.length, 0);
  metering.setAiUsageOfflineCheck(null);
  metering.setAiUsageSinkForTests(undefined);
});

test("hanging ledger does not delay the provider result", async () => {
  metering.setAiUsageSinkForTests(() => new Promise(() => {}));
  const started = Date.now();
  const response = await metering.meteredFetch(
    { feature: "rumor_mill" },
    { kind: "text", provider: "xai", requestedModel: "grok-4.3" },
    async () => jsonResponse(200, { usage: { prompt_tokens: 1, completion_tokens: 1 } }),
  );
  assert.equal(response.status, 200);
  assert.ok(Date.now() - started < 500);
  metering.setAiUsageSinkForTests(undefined);
});
