import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const qg = createTsLoader().load("lib/blitzRoom/qualityGate.ts");
const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/week1-untagged-script.json", import.meta.url), "utf8"),
);

test("Week 1 script without agendaSegmentId gets ids inferred and passes the deterministic gate", () => {
  assert.ok(fixture.script.turns.every((t) => !t.agendaSegmentId));
  const inferred = qg.inferMissingAgendaSegmentIds(fixture.script, fixture.packet);
  const ids = inferred.turns.filter((t) => t.segment !== "disclosure").map((t) => t.agendaSegmentId);
  assert.deepEqual(ids, ["s1", "s2", "s3", "s3", "s3", "s3", "s4", "s4", "s4", "s4", "s4", "s4", "s4", "s5", "s5", "s5"]);
  const result = qg.runDeterministicQualityGate(fixture.script, fixture.packet);
  assert.equal(result.passed, true, JSON.stringify(result.failures));
});

test("inference leaves a script that already tags any turn untouched", () => {
  const script = JSON.parse(JSON.stringify(fixture.script));
  script.turns[0].agendaSegmentId = "s1";
  const inferred = qg.inferMissingAgendaSegmentIds(script, fixture.packet);
  assert.equal(inferred.turns[1].agendaSegmentId, undefined);
  const result = qg.runDeterministicQualityGate(script, fixture.packet);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((f) => f.code === "agenda_coverage"));
});

test("inference does not invent coverage for a segment the script never reaches", () => {
  const script = JSON.parse(JSON.stringify(fixture.script));
  script.turns = script.turns.filter((t) => t.segment !== "vinny");
  const inferred = qg.inferMissingAgendaSegmentIds(script, fixture.packet);
  assert.ok(!inferred.turns.some((t) => t.agendaSegmentId === "s4"));
  const result = qg.runDeterministicQualityGate(script, fixture.packet);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((f) => f.code === "agenda_coverage" && f.detail.includes("s4")));
});
