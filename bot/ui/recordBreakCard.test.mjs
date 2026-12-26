import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import sharp from "sharp";

function loadTs(relPath, deps = {}) {
  const fullUrl = new URL(relPath, import.meta.url);
  const localRequire = createRequire(fullUrl);
  const source = readFileSync(fullUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(
    "(function(exports, require, module) {" + compiled + "\n})",
    { console, process, Buffer, Intl, Date, URL, Set, Map, Math },
  )(mod.exports, (name) => (name in deps ? deps[name] : localRequire(name)), mod);
  return mod.exports;
}

const teamLogos = loadTs("./teamLogos.ts", {
  "@/bot/logger": { logWarn: () => {} },
});
const commentaryPersonalitiesMod = loadTs("../../lib/commentary/personalities.ts");
const personasMod = loadTs("../../lib/records/personas.ts", {
  "./types": loadTs("../../lib/records/types.ts"),
  "@/lib/commentary/personalities": commentaryPersonalitiesMod,
});
const cardMod = loadTs("./recordBreakCard.ts", {
  "./teamLogos": teamLogos,
  "./xpostCardShared": loadTs("./xpostCardShared.ts"),
});

test("renders valid 984x566 PNG for broken record with two team logos", async () => {
  const png = await cardMod.renderRecordBreakCardPng({
    eventId: "evt-broken-1",
    eventKind: "broken",
    priorityTier: 1,
    persona: personasMod.BROADCAST_PERSONAS[0],
    timestampLabel: "8:40 AM ET",
    broadcastCopy:
      "BOOM! Rob and Alabama just went NUCLEAR with 7 straight PvP wins after taking down Kevin and Ohio State 31-24 in Week 9, breaking the old mark of 6 straight PvP wins.",
    leadPhrase: "BOOM!",
    newDisplayValue: "7 Straight PvP Wins",
    holderDisplayName: "Rob",
    holderTeamName: "Alabama",
    previousDisplayValue: "6",
    previousHolderDisplayName: "Kevin",
    previousTeamName: "Ohio State",
  });

  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 984);
  assert.equal(meta.height, 566);
  assert.ok(png.length > 10_000);
});

test("renders valid 984x566 PNG for Historic Debut with single logo and no previous holder", async () => {
  const png = await cardMod.renderRecordBreakCardPng({
    eventId: "evt-debut-1",
    eventKind: "established",
    priorityTier: 1,
    persona: personasMod.BROADCAST_PERSONAS[1],
    timestampLabel: "Just now",
    broadcastCopy:
      "HISTORY MADE. Al and Georgia just set the Chaos Dynasty Peak Elo Rating benchmark at 1,625 Elo in Week 6.",
    leadPhrase: "HISTORY MADE.",
    newDisplayValue: "1,625 Elo",
    holderDisplayName: "Al",
    holderTeamName: "Georgia",
  });

  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 984);
  assert.equal(meta.height, 566);
});
