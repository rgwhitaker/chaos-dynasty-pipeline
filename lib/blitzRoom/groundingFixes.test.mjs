import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const packetMod = loader.load("lib/blitzRoom/packet.ts");
const qg = loader.load("lib/blitzRoom/qualityGate.ts");
const cc = loader.load("lib/blitzRoom/continuityCritic.ts");
const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/week1-untagged-script.json", import.meta.url), "utf8"),
);

function rebuiltPacket() {
  const packet = JSON.parse(JSON.stringify(fixture.packet));
  const rest = { ...packet };
  delete rest.allowedNumbers;
  delete rest.allowedNames;
  packet.allowedNumbers = packetMod.collectAllowedNumbers(rest);
  return packet;
}

test("collectAllowedNumbers includes CPU spotlight edgePoints and scouting spokenFact decimals", () => {
  const packet = rebuiltPacket();
  const edge = fixture.packet.vinny.cpuSpotlight?.line?.edgePoints;
  assert.equal(typeof edge, "number");
  assert.ok(packet.allowedNumbers.includes(String(edge)), "edgePoints " + edge + " missing");
  for (const m of fixture.packet.scouting.matchups) {
    for (const c of m.comparisons) {
      for (const n of String(c.spokenFact ?? "").match(/\d+(?:\.\d+)?/g) ?? []) {
        assert.ok(packet.allowedNumbers.includes(n), "spokenFact number " + n + " missing");
      }
    }
  }
  assert.ok(!packet.allowedNumbers.includes("6.7"), "invented numbers stay ungrounded");
});

test("Vinny citing the real CPU spotlight edge passes the deterministic number check", () => {
  const packet = rebuiltPacket();
  const edge = String(packet.vinny.cpuSpotlight.line.edgePoints);
  const script = JSON.parse(JSON.stringify(fixture.script));
  const vinnyTurn = script.turns.find((t) => t.speaker === "vinny");
  vinnyTurn.text = vinnyTurn.text + " That edge sits at " + edge + " points.";
  const result = qg.runDeterministicQualityGate(script, packet);
  assert.ok(!result.failures.some((f) => f.code === "ungrounded_number"), JSON.stringify(result.failures));
});

test("known packet players include scouting names and the critic receives them", () => {
  const packet = rebuiltPacket();
  const known = new Set(cc.collectCriticKnownPlayerNames(packet));
  for (const n of ["Talyn Taylor", "Craig Dandridge", "London Humphreys", "Ryan Wingo"]) {
    assert.ok(known.has(n), n + " missing from known players");
  }
  const { systemPrompt, userPrompt } = cc.buildContinuityCriticPrompt(fixture.script, packet);
  assert.match(userPrompt, /Known packet players/);
  for (const n of ["Talyn Taylor", "Craig Dandridge", "London Humphreys", "Ryan Wingo"]) {
    assert.ok(userPrompt.includes(n), n + " missing from critic context");
  }
  assert.match(systemPrompt, /must never be treated as ungrounded/);
});

test("Dev citing two sided unit speed averages without player names is not an orphan stat", () => {
  const packet = rebuiltPacket();
  const script = JSON.parse(JSON.stringify(fixture.script));
  const devTurn = script.turns.find((t) => t.speaker === "dev");
  devTurn.text = "Give me a sec. Georgia wide receivers average 92.7 speed against Texas corners at 92.0.";
  const ok = qg.runDeterministicQualityGate(script, packet);
  assert.ok(!ok.failures.some((f) => f.code === "orphan_dev_stat"), JSON.stringify(ok.failures));

  devTurn.text = "Give me a sec. The receivers average 92.7 speed.";
  const orphan = qg.runDeterministicQualityGate(script, packet);
  assert.ok(orphan.failures.some((f) => f.code === "orphan_dev_stat"), "one sided unit stat should still fail");
});
