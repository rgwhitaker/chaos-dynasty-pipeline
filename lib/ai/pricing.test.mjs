import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const load = (name) => loader.load(name.startsWith("@/") ? name.slice(2) : name);
const pricing = load("@/lib/ai/pricing");

test("cached input is billed at the cached rate", () => {
  const result = pricing.computeTextCost("grok-4.7", {
    promptTokens: 1000,
    completionTokens: 100,
    cachedTokens: 400,
  });
  const expected = ((600 * 2) + (400 * 0.5) + (100 * 6)) / 1_000_000;
  assert.equal(result.costStatus, "estimated");
  assert.equal(result.costUsd, Number(expected.toFixed(6)));
});

test("separate reasoning is added and included reasoning is not counted twice", () => {
  const separate = pricing.computeTextCost("grok-4.3", {
    promptTokens: 100,
    completionTokens: 50,
    reasoningTokens: 20,
    totalTokens: 170,
  });
  assert.equal(separate.extraReasoningTokens, 20);
  const included = pricing.computeTextCost("grok-4.3", {
    promptTokens: 100,
    completionTokens: 50,
    reasoningTokens: 20,
    totalTokens: 150,
  });
  assert.equal(included.extraReasoningTokens, 0);
});

test("long context doubles token rates at 200000 prompt tokens", () => {
  const below = pricing.computeTextCost("grok-4.5", { promptTokens: 199_999, completionTokens: 0 });
  const at = pricing.computeTextCost("grok-4.5", { promptTokens: 200_000, completionTokens: 0 });
  assert.equal(below.costUsd, Number(((199_999 * 2) / 1_000_000).toFixed(6)));
  assert.equal(at.costUsd, Number(((200_000 * 4) / 1_000_000).toFixed(6)));
});

test("aliases and retired grok-3 use the listed rates", () => {
  assert.deepEqual(pricing.resolveTextRates("grok-4.7-latest"), pricing.resolveTextRates("grok-4.7"));
  assert.deepEqual(pricing.resolveTextRates("grok-3-latest"), pricing.resolveTextRates("grok-4.3"));
  assert.deepEqual(pricing.resolveTextRates("grok-3"), pricing.resolveTextRates("grok-4.3"));
});

test("unknown models and missing usage are unknown with zero cost", () => {
  assert.equal(pricing.computeTextCost("grok-2-vision-latest", { promptTokens: 10, completionTokens: 2 }).costStatus, "unknown");
  assert.equal(pricing.computeTextCost("grok-4.3", null).costUsd, 0);
  assert.equal(pricing.computeTextCost("grok-4.3", { promptTokens: 10 }).costStatus, "unknown");
});

test("image and character prices", () => {
  assert.equal(pricing.computeImageCost("grok-imagine-image", 1).costUsd, 0.02);
  assert.equal(pricing.computeImageCost("grok-imagine-image-2.0", 1, 2).costUsd, 0.06);
  assert.equal(pricing.computeTtsCost("xai-tts", 1_000_000).costUsd, 15);
  assert.equal(pricing.computeTtsCost("eleven_multilingual_v2", 1000).costUsd, 0.08);
  assert.equal(pricing.computeTtsCost("google_chirp3", 1_000_000).costUsd, 30);
});

test("stored cost is a snapshot of the table at write time", () => {
  const before = pricing.computeTextCost("grok-4.3", { promptTokens: 1000, completionTokens: 1000 }).costUsd;
  assert.equal(before, 0.00375);
  assert.equal(pricing.PRICING_VERSION, "2027-01-02");
});
