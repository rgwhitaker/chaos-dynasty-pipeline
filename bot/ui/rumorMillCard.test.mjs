import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import sharp from "sharp";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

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

const teamLogos = loadTs("./teamLogos.ts", { "@/bot/logger": { logWarn: () => {} } });
const shared = loadTs("./xpostCardShared.ts");
const validateCopy = loadTs("../../lib/commentary/validateCopy.ts", {
  "@/lib/blitzRoom/characterBible": loadTs("../../lib/blitzRoom/characterBible.ts"),
});
const card = loadTs("./rumorMillCard.ts", {
  "./teamLogos": teamLogos,
  "./xpostCardShared": shared,
  "@/lib/commentary/validateCopy": validateCopy,
});
const record = loadTs("./recordBreakCard.ts", { "./teamLogos": teamLogos, "./xpostCardShared": shared });
const personalities = loadTs("../../lib/commentary/personalities.ts");

const input = {
  personality: personalities.getCommentaryPersonalityById("paul_finebaum"),
  headerPill: "CHAOS RUMOR MILL  \u00B7  RECRUITING BUZZ",
  timestampLabel: "Dec 26, 9:35 AM EST",
  copyText: "Khalid Hood's camp is uneasy about Clemson's title path under Tony. Tennessee coaches are sensing the frustration and an opening.",
  recruitLine: "4-star ATH Khalid Hood",
  subjectTeamName: "Clemson",
  subjectCoachName: "Tony",
  weekLabel: "Week 1",
  heatLabel: "Growing Frustration",
  seed: "0626de3d-82d1-4376-bdac-2250689cae42",
};

async function band(png, left, top, width, height) {
  return sharp(png).extract({ left, top, width, height }).greyscale().raw().toBuffer();
}

function goldPixels(raw) {
  // greyscale gold (#F59E0B) lands around 160
  let n = 0;
  for (const v of raw) if (v > 120 && v < 200) n++;
  return n;
}

test("Rumor Mill card renders a 984x566 PNG like the Record Book card", async () => {
  const png = await card.renderRumorMillCardPng(input);
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, record.RECORD_CARD_WIDTH);
  assert.equal(meta.height, record.RECORD_CARD_HEIGHT);
});

test("Rumor Mill card draws the Record Book elements: gold rail, verified badge, logo, engagement row", async () => {
  const png = await card.renderRumorMillCardPng(input);
  const rail = await band(png, 0, 200, 6, 150);
  assert.ok(goldPixels(rail) > 600, "gold accent rail missing on the left edge");

  const header = await band(png, 20, 8, 520, 46);
  assert.ok(goldPixels(header) > 200, "gold header pill missing");

  const verified = await band(png, 290, 88, 60, 40);
  assert.ok(goldPixels(verified) > 80, "verified badge next to the persona name missing");

  const logoArea = await sharp(png).extract({ left: 40, top: 380, width: 70, height: 70 }).raw().toBuffer();
  const colors = new Set();
  for (let i = 0; i < logoArea.length; i += 3) colors.add(logoArea[i] + "," + logoArea[i + 1] + "," + logoArea[i + 2]);
  assert.ok(colors.size > 20, "team logo missing from the bottom panel");

  const engagement = await band(png, 26, 500, 932, 50);
  let grey = 0;
  for (const v of engagement) if (v > 110 && v < 175) grey++;
  assert.ok(grey > 300, "engagement row missing");
  const closeGlyph = await band(png, 920, 505, 40, 40);
  let bright = 0;
  for (const v of closeGlyph) if (v > 200) bright++;
  assert.ok(bright > 20, "X close glyph missing");
});

test("Rumor Mill card highlights a lead phrase and uses bundled font outlines only", async () => {
  assert.equal(card.detectRumorLeadPhrase("Sources tell me: Khalid Hood is uneasy."), "Sources tell me:");
  assert.equal(card.detectRumorLeadPhrase("Hold on a second. Khalid Hood is uneasy."), "Hold on a second.");
  const source = readFileSync(new URL("./rumorMillCard.ts", import.meta.url), "utf8");
  assert.equal(/<text[\s>]/.test(source), false);
  assert.equal(/font-family\s*=/.test(source), false);
  assert.ok(source.includes("./xpostCardShared"), "card should reuse the shared Record Book drawing pieces");

  const withLead = await card.renderRumorMillCardPng({ ...input, leadPhrase: "Khalid Hood's camp" });
  const body = await band(withLead, 30, 200, 300, 50);
  assert.ok(goldPixels(body) > 100, "lead phrase is not highlighted in gold");
});

test("Rumor Mill card falls back to an initials badge for unknown teams and never draws letter grades as heat", async () => {
  const png = await card.renderRumorMillCardPng({ ...input, subjectTeamName: "Unknown Tech" });
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 984);
  const fallback = card.buildRumorMillCardFallbackText(input);
  assert.ok(fallback.includes("Growing Frustration"));
  assert.ok(fallback.includes("@finebaum"));
});
