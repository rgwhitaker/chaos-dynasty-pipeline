import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const ledgerMod = loader.load("lib/ai/usageLedger.ts");

test("portal scout AI daily cap (#6): enforces per-coach limit including forceRefresh and resets next UTC day", async () => {
  const ledger = new ledgerMod.InMemoryAiUsageLedger();
  const day1 = Date.parse("2026-12-26T16:00:00Z");
  let grokCalls = 0;

  const invoke = (discordUserId, nowMs, forceRefresh = false) =>
    ledgerMod.enforceAndRecordDailyAiCap({
      ledger,
      dynastyId: "default",
      feature: "portal_scout",
      discordUserId,
      dailyLimit: 2,
      nowMs,
      metadata: { forceRefresh },
      run: async () => {
        grokCalls += 1;
        return {
          result: { picks: grokCalls },
          model: "grok-3-mini",
          promptTokens: 500,
          completionTokens: 200,
        };
      },
    });

  /* Coach A: 1 normal uncached call + 1 forceRefresh call reach the cap of 2 */
  assert.deepEqual(await invoke("coach-a", day1, false), { picks: 1 });
  assert.deepEqual(await invoke("coach-a", day1 + 60_000, true), { picks: 2 });
  assert.equal(ledger.rows.length, 2);
  assert.equal(ledger.rows[1].metadata.forceRefresh, true);

  /* Third uncached or forceRefresh call for Coach A is rejected with 429 AiDailyCapError */
  await assert.rejects(
    () => invoke("coach-a", day1 + 120_000, true),
    (err) => {
      assert.ok(err instanceof ledgerMod.AiDailyCapError);
      assert.equal(err.status, 429);
      assert.equal(err.limit, 2);
      assert.equal(err.used, 2);
      assert.equal(err.resetAt, "2026-12-27T00:00:00.000Z");
      return true;
    },
  );
  assert.equal(grokCalls, 2, "Grok must not be invoked once daily cap is reached");

  /* Coach B has an independent daily allowance */
  assert.deepEqual(await invoke("coach-b", day1 + 120_000, false), { picks: 3 });

  /* Next UTC day resets Coach A's allowance */
  const day2 = Date.parse("2026-12-27T00:05:00Z");
  assert.deepEqual(await invoke("coach-a", day2, true), { picks: 4 });
});

test("resolvePortalScoutDailyAiCap reads env override and falls back cleanly", () => {
  assert.equal(ledgerMod.resolvePortalScoutDailyAiCap({}), ledgerMod.DEFAULT_PORTAL_SCOUT_DAILY_AI_CAP);
  assert.equal(ledgerMod.resolvePortalScoutDailyAiCap({ PORTAL_SCOUT_DAILY_AI_CAP: "12" }), 12);
  assert.equal(ledgerMod.resolvePortalScoutDailyAiCap({ PORTAL_SCOUT_DAILY_AI_CAP: "0" }), ledgerMod.DEFAULT_PORTAL_SCOUT_DAILY_AI_CAP);
  assert.equal(ledgerMod.resolvePortalScoutDailyAiCap({ PORTAL_SCOUT_DAILY_AI_CAP: "abc" }), ledgerMod.DEFAULT_PORTAL_SCOUT_DAILY_AI_CAP);
});
