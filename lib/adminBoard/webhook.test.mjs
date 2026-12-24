import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const webhook = createTsLoader().load("lib/adminBoard/webhook.ts");

test("17. signBoardWebhookPayload matches the feedback intake spec vector byte for byte", () => {
  const vectorBody =
    '{"version":1,"id":"11111111-2222-4333-8444-555555555555","kind":"bug","content":"The ready button does nothing","author":{"discord_id":"223514170543308800","display_name":"Rob"},"is_commissioner":true,"triage_tier":"auto_implement_commissioner","guild_id":"1262440958897688688","channel":{"id":"700000000000000001","name":"lobby"},"message":{"id":"800000000000000001","jump_url":"https://discord.com/channels/1262440958897688688/700000000000000001/800000000000000001"},"attachment_urls":[],"submitted_at":"2026-12-23T14:00:00.000Z"}';

  const sig = webhook.signBoardWebhookPayload(vectorBody, "test_feedback_secret", 1766498400);
  assert.equal(
    sig,
    "t=1766498400,v1=3f320353e16249d4175f8d2dc0d3bf6f61eb5b28d397b4ce081d88f88a17bfbe",
  );
});
