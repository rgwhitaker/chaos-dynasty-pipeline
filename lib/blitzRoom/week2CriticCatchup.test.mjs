import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const qg = loader.load("lib/blitzRoom/qualityGate.ts");
const critic = loader.load("lib/blitzRoom/continuityCritic.ts");
const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/week2-recap-mention-and-order.json", import.meta.url), "utf8"),
);
const clone = (v) => JSON.parse(JSON.stringify(v));

test("a recap that names both scout teams in passing does not block scout recovery", () => {
  const recovered = qg.recoverMislabeledScoutSegments(fixture.attempts[0], fixture.packet);
  assert.equal(recovered.turns[1].agendaSegmentId, "s2");
  assert.ok(recovered.turns.some((t) => t.agendaSegmentId === "s4"));
  const result = qg.runDeterministicQualityGate(fixture.attempts[0], fixture.packet);
  assert.ok(!result.failures.some((f) => f.code === "agenda_coverage"), JSON.stringify(result.failures));
});

test("rounds turns that return to the recap id after the scout are put back in agenda order", () => {
  const result = qg.runDeterministicQualityGate(fixture.attempts[1], fixture.packet);
  assert.equal(result.passed, true, JSON.stringify(result.failures));
  assert.equal(qg.runDeterministicQualityGate(fixture.attempts[2], fixture.packet).passed, true);
});

test("order repair does not invent coverage for a scout that is never tagged or discussed", () => {
  const script = clone(fixture.attempts[1]);
  script.turns = script.turns.filter((t) => t.agendaSegmentId !== "s4");
  for (const t of script.turns) {
    if (t.segment === "rounds") t.text = t.text.replace(/Georgia/g, "Oregon").replace(/Texas/g, "Rutgers");
  }
  const result = qg.runDeterministicQualityGate(script, fixture.packet);
  assert.equal(result.passed, false);
  assert.ok(result.failures.some((f) => f.code === "agenda_coverage" && f.detail.includes("s4")), JSON.stringify(result.failures));
});

const criticFail = JSON.stringify({
  passed: false,
  toneFidelity: [{ speaker: "vinny", turnIndex: 10, issue: "Vinny corner is a single monologue turn" }],
  banterQuality: [],
  callbackAccuracy: [],
});
const criticPass = JSON.stringify({ passed: true, toneFidelity: [], banterQuality: [], callbackAccuracy: [] });

test("critic gets its revisions when earlier attempts were spent on Stage A failures", async () => {
  const good = fixture.attempts[2];
  const bad = fixture.attempts[0];
  let criticCalls = 0;
  const result = await critic.runScriptWithQualityGate({
    packet: fixture.packet,
    generateScript: async (attempt) => (attempt === 1 ? bad : good),
    callCritic: async () => {
      criticCalls += 1;
      return criticCalls < 3 ? criticFail : criticPass;
    },
  });
  assert.equal(result.passed, true, JSON.stringify(result.report.attempts.map((a) => a.failures)));
  assert.equal(criticCalls, 3);
  assert.equal(result.report.attempts.length, 4);
});

test("catch up stops after 3 critic evaluations and never exceeds 5 attempts", async () => {
  const good = fixture.attempts[2];
  const bad = fixture.attempts[0];
  let gen = 0;
  const result = await critic.runScriptWithQualityGate({
    packet: fixture.packet,
    generateScript: async (attempt) => {
      gen = attempt;
      return attempt === 1 ? bad : good;
    },
    callCritic: async () => criticFail,
  });
  assert.equal(result.passed, false);
  assert.equal(gen, 4);
});

test("scripts that keep failing Stage A still stop after 3 attempts", async () => {
  let gen = 0;
  const result = await critic.runScriptWithQualityGate({
    packet: fixture.packet,
    generateScript: async (attempt) => {
      gen = attempt;
      return fixture.attempts[0];
    },
    callCritic: async () => criticPass,
  });
  assert.equal(result.passed, false);
  assert.equal(gen, 3);
});
