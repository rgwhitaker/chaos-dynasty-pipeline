import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext("(function(exports, require, module) {" + compiled + "\n})", {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, structuredClone,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const typesMod = loadTs("./types.ts");
const commentaryPersonalitiesMod = loadTs("../commentary/personalities.ts");
const personasMod = loadTs("./personas.ts", { "./types": typesMod, "@/lib/commentary/personalities": commentaryPersonalitiesMod });

test("all 14 CFB personalities have exact real names, handles, and zero parody suffixes", () => {
  assert.equal(personasMod.BROADCAST_PERSONAS.length, 14);
  const expectedNames = [
    "Pat McAfee",
    "Rece Davis",
    "Kirk Herbstreit",
    "Lee Corso",
    "Desmond Howard",
    "Nick Saban",
    "Urban Meyer",
    "Joel Klatt",
    "Mel Kiper Jr.",
    "Todd McShay",
    "Paul Finebaum",
    "Josh Pate",
    "Pete Thamel",
    "Bruce Feldman",
  ];
  assert.deepEqual(
    Array.from(personasMod.BROADCAST_PERSONAS.map((p) => p.displayName)),
    expectedNames,
  );

  for (const cat of typesMod.RECORD_CATEGORIES) {
    const pool = personasMod.CATEGORY_PERSONA_AFFINITY[cat];
    assert.ok(Array.isArray(pool) && pool.length >= 3, "Category missing affinity pool: " + cat);
  }
});

test("anti-repeat rotation never repeats lastPersonaId or duplicates within a weekly burst", () => {
  const used = new Set();
  const p1 = personasMod.selectPersonaForRecord({
    category: "streaks",
    seed: "evt-1",
    lastPersonaId: "pat_mcafee",
    usedPersonaIds: used,
  });
  assert.notEqual(p1.id, "pat_mcafee");
  used.add(p1.id);

  const p2 = personasMod.selectPersonaForRecord({
    category: "streaks",
    seed: "evt-2",
    lastPersonaId: "pat_mcafee",
    usedPersonaIds: used,
  });
  assert.notEqual(p2.id, "pat_mcafee");
  assert.notEqual(p2.id, p1.id);
});

test("numeric grounding validator rejects hallucinated stats, raw API strings, and em dashes", () => {
  const ctx = {
    eventKind: "broken",
    recordLabel: "Longest PvP Win Streak",
    newValue: 7,
    newDisplayValue: "7 Straight PvP Wins",
    previousValue: 6,
    previousDisplayValue: "6 Straight PvP Wins",
    holderDisplayName: "Rob",
    holderTeamName: "Alabama",
    previousHolderDisplayName: "Kevin",
    previousTeamName: "Ohio State",
    weekLabel: "Week 9",
    season: 2026,
  };

  assert.equal(
    personasMod.validateRecordCopy(
      "BOOM! Rob and Alabama just hit 7 straight PvP wins in Week 9, breaking the old mark of 6.",
      ctx,
    ).valid,
    true,
  );

  /* Raw API period string rejected */
  assert.equal(
    personasMod.validateRecordCopy(
      "BOOM! Rob and Alabama just hit 7 straight PvP wins in 2026 REG Wk 9, breaking 6.",
      ctx,
    ).valid,
    false,
  );

  /* Missing previous value rejected */
  assert.equal(
    personasMod.validateRecordCopy(
      "BOOM! Rob and Alabama just hit 7 straight PvP wins in Week 9!",
      ctx,
    ).valid,
    false,
  );

  /* Em dash rejected */
  assert.equal(
    personasMod.validateRecordCopy(
      "BOOM! Rob and Alabama \u2014 7 straight PvP wins, snapping 6.",
      ctx,
    ).valid,
    false,
  );

  /* Fallback copy always passes validation */
  const fb = personasMod.buildFallbackRecordCopy(personasMod.BROADCAST_PERSONAS[0], ctx);
  assert.equal(personasMod.validateRecordCopy(fb.text, ctx).valid, true);
});
