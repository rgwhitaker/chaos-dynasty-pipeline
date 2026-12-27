import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const qg = loader.load("lib/blitzRoom/qualityGate.ts");
const scriptPrompt = loader.load("lib/blitzRoom/scriptPrompt.ts");
const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/week2-mislabeled-scout.json", import.meta.url), "utf8"),
);
const clone = (v) => JSON.parse(JSON.stringify(v));

test("Week 2 drafts that tag the Georgia at Texas scout as s2 pass Stage A after recovery", () => {
  for (const attempt of fixture.attempts) {
    const recovered = qg.recoverMislabeledScoutSegments(attempt, fixture.packet);
    assert.equal(recovered.turns[1].agendaSegmentId, "s2");
    assert.ok(recovered.turns.some((t) => t.agendaSegmentId === "s4"));
    assert.ok(recovered.turns.slice(4, 9).every((t) => t.agendaSegmentId === "s4"));
    const result = qg.runDeterministicQualityGate(attempt, fixture.packet);
    assert.equal(result.passed, true, JSON.stringify(result.failures));
  }
});

test("recovery does not invent coverage when the scout matchup is never discussed", () => {
  const script = clone(fixture.attempts[0]);
  script.turns = script.turns.filter((_, i) => i < 2 || i > 8);
  const result = qg.runDeterministicQualityGate(script, fixture.packet);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((f) => f.code === "agenda_coverage" && f.detail.includes("s4")));
});

test("recovery keeps the earlier required segment covered", () => {
  const script = clone(fixture.attempts[0]);
  script.turns[1].text = "Georgia at Texas is the game everyone is talking about.";
  const recovered = qg.recoverMislabeledScoutSegments(script, fixture.packet);
  assert.ok(recovered.turns.some((t) => t.agendaSegmentId === "s2"));
});

test("agenda coverage failures are structural, and revisions see the previous agendaSegmentId tags", () => {
  assert.equal(
    scriptPrompt.isSurgicalRevision([{ code: "agenda_coverage", stage: "stage_a", detail: "x" }]),
    false,
  );
  const user = scriptPrompt.buildBlitzScriptUserPrompt(
    fixture.packet,
    [{ code: "agenda_coverage", stage: "stage_a", detail: "Required non-optional agenda segment s4 (pvp_matchup_scout) is not covered by any turn." }],
    fixture.attempts[0],
  );
  assert.doesNotMatch(user, /SURGICAL EDIT MODE/);
  assert.match(user, /"agendaSegmentId":"s2"/);
});
