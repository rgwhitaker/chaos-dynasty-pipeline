import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createTsLoader } from "./testLoader.mjs";

const retention = createTsLoader().load("lib/season/storageRetention.ts");

function roster(id, periodKey, seasonYear, weekIndex, capturedAt) {
  return {
    id,
    dynastyId: "default",
    periodKey,
    seasonYear,
    weekIndex,
    capturedAt,
    storageBucket: "dynasty-period-snapshots",
    storagePath: "default/" + seasonYear + "/" + periodKey + "/rosters-all.json.gz",
    storedBytes: 100,
  };
}

test("roster prune keeps the newest 2 periods plus each season's last period", () => {
  const objects = [
    roster(1, "2025-close", 2025, 20, "2025-12-01T00:00:00Z"),
    roster(2, "2025-early", 2025, 2, "2025-09-01T00:00:00Z"),
    roster(3, "2026-null", 2026, null, "2026-12-24T00:00:00Z"),
    roster(4, "2026-old", 2026, 4, "2026-12-27T00:00:00Z"),
    roster(5, "2026-mid", 2026, 6, "2026-12-29T00:00:00Z"),
    roster(6, "2026-prev", 2026, 7, "2026-12-31T00:00:00Z"),
    roster(7, "2026-new", 2026, 8, "2027-01-01T00:00:00Z"),
  ];
  const plan = retention.planRosterRetention(objects);
  assert.deepEqual(plan.keep.map((o) => o.periodKey).sort(), ["2025-close", "2026-new", "2026-prev"]);
  assert.deepEqual(plan.prune.map((o) => o.periodKey).sort(), ["2025-early", "2026-mid", "2026-null", "2026-old"]);
});

test("roster prune failure does not throw", async () => {
  const warnings = [];
  const result = await retention.pruneFullRosterStorage({
    dynastyId: "default",
    listObjects: async () => {
      throw new Error("list failed");
    },
    deleteObject: async () => {},
    deleteIndexRow: async () => {},
    logger: { warn: (message) => warnings.push(message) },
  });
  assert.equal(result.failed, true);
  assert.equal(warnings.length, 1);
});

test("snapshot prune keeps small endpoints and the newest 3 periods", () => {
  const endpoints = ["recruits", "rosters", "player-stats", "team-stats", "awards-weekly", "standings"];
  const periods = [
    ["2025-close", 2025, 20],
    ["p1", 2026, 1],
    ["p2", 2026, 2],
    ["p3", 2026, 3],
    ["p4", 2026, 4],
    ["p5", 2026, 5],
  ];
  const rows = [];
  let id = 1;
  for (const [periodKey, seasonYear, weekIndex] of periods) {
    for (const endpoint of endpoints) {
      rows.push({
        id: id++,
        dynastyId: "default",
        periodKey,
        seasonYear,
        weekIndex,
        capturedAt: "2026-01-01T00:00:00Z",
        endpoint,
        scope: "all",
        storedBytes: 10,
      });
    }
  }
  const plan = retention.planSnapshotThinning(rows);
  const pruned = plan.prune.map((r) => r.periodKey + ":" + r.endpoint).sort();
  assert.deepEqual(pruned, ["p1:recruits", "p1:rosters", "p2:recruits", "p2:rosters"]);
  assert.ok(plan.keep.some((r) => r.periodKey === "p1" && r.endpoint === "player-stats"));
  assert.ok(plan.keep.some((r) => r.periodKey === "2025-close" && r.endpoint === "recruits"));
  assert.equal(plan.keep.filter((r) => ["p3", "p4", "p5"].includes(r.periodKey)).length, 18);
});

test("speech encode args are mono, 40k and 32 kHz", () => {
  const source = readFileSync(new URL("../blitzRoom/audio.ts", import.meta.url), "utf8");
  assert.match(source, /SPEECH_ENCODE_ARGS[\s\S]*"-ac",\s*"1"[\s\S]*"-ar",\s*"32000"[\s\S]*"-b:a",\s*"40k"/);
  assert.doesNotMatch(source, /episode-64k/);
  assert.doesNotMatch(source, /"96k"/);
});
