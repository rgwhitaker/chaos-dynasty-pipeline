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
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error,
  })(mod.exports, (name) => deps[name], mod);
  return mod.exports;
}

const personalities = loadTs("./personalities.ts");
const rotation = loadTs("./rotation.ts");
const bible = loadTs("../blitzRoom/characterBible.ts");
const validateCopy = loadTs("./validateCopy.ts", {
  "@/lib/blitzRoom/characterBible": bible,
});

test("shared registry has exactly 18 personalities: 14 cfb_media + 4 blitz_room with unique IDs and handles", () => {
  assert.equal(personalities.ALL_COMMENTARY_PERSONALITIES.length, 18);
  assert.equal(personalities.CFB_MEDIA_PERSONALITIES.length, 14);
  assert.equal(personalities.BLITZ_ROOM_PERSONALITIES.length, 4);

  const ids = new Set(personalities.ALL_COMMENTARY_PERSONALITIES.map((p) => p.id));
  const handles = new Set(personalities.ALL_COMMENTARY_PERSONALITIES.map((p) => p.handle));
  assert.equal(ids.size, 18);
  assert.equal(handles.size, 18);

  const vinny = personalities.getCommentaryPersonalityById("vinny");
  assert.equal(vinny.displayName, "Vinny Castellano");
  assert.equal(vinny.handle, "@VinnyCastellanoBlitz");
  assert.equal(vinny.monogram, "VC");
});

test("selectPersonality excludes most recent cross-feature personality and batch duplicates deterministically", () => {
  const pool = personalities.BLITZ_ROOM_PERSONALITIES;
  const first = rotation.selectPersonality({
    pool,
    recentIds: ["moe"],
    seed: "week-3-upset",
  });
  assert.notEqual(first.id, "moe");

  const repeat = rotation.selectPersonality({
    pool,
    recentIds: ["moe"],
    seed: "week-3-upset",
  });
  assert.equal(first.id, repeat.id);

  const second = rotation.selectPersonality({
    pool,
    recentIds: [first.id],
    usedIds: new Set([first.id, "moe"]),
    seed: "week-3-upset",
  });
  assert.notEqual(second.id, first.id);
  assert.notEqual(second.id, "moe");
});

test("validateCommentaryCopy normalizes dashes, blocks anti-slop, never-says, raw API labels, and pc-sync-01", () => {
  const emDash = "Rob (Alabama) " + String.fromCharCode(0x2014) + " 31 points in Week 3.";
  const norm = validateCopy.validateCommentaryCopy(emDash, {
    speakerId: "ice",
    allowedNumbers: ["31", "3"],
    requiredNames: ["Rob"],
  });
  assert.equal(norm.valid, true);
  assert.ok(!norm.text.includes(String.fromCharCode(0x2014)));

  const slop = validateCopy.validateCommentaryCopy("Buckle up, Rob won by 7 in Week 3.", {
    speakerId: "moe",
    allowedNumbers: ["7", "3"],
    requiredNames: ["Rob"],
  });
  assert.equal(slop.valid, false);
  assert.match(slop.reason, /anti-slop/i);

  const neverSays = validateCopy.validateCommentaryCopy("Rob was robbed in Week 3.", {
    speakerId: "ice",
    allowedNumbers: ["3"],
    requiredNames: ["Rob"],
  });
  assert.equal(neverSays.valid, false);
  assert.match(neverSays.reason, /never-says/i);

  const rawWeek = validateCopy.validateCommentaryCopy("Rob won in 2026 REG Wk 3.", {
    speakerId: "dev",
    allowedNumbers: ["2026", "3"],
    requiredNames: ["Rob"],
  });
  assert.equal(rawWeek.valid, false);

  const syncAcct = validateCopy.validateCommentaryCopy("pc-sync-01 lost to Rob in Week 3.", {
    speakerId: "dev",
    allowedNumbers: ["3"],
    requiredNames: ["Rob"],
  });
  assert.equal(syncAcct.valid, false);
});
