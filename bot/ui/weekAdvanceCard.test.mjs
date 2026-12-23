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
    `(function(exports, require, module) {${compiled}\n})`,
    { console, process, Buffer, Intl, Date, URL, Set, Map, Math },
  )(mod.exports, (name) => {
    if (name in deps) return deps[name];
    return localRequire(name);
  }, mod);
  return mod.exports;
}

const weekSchedule = loadTs("../../lib/weekSchedule.ts");
const teamLogos = loadTs("./teamLogos.ts", {
  "@/bot/logger": { logWarn: () => {} },
});
const card = loadTs("./weekAdvanceCard.ts", {
  "@/lib/weekSchedule": weekSchedule,
  "./teamLogos": teamLogos,
});

function sampleGameWeekInput(overrides = {}) {
  return {
    dynastyName: "ChaosTwo",
    previousWeek: 0,
    currentWeek: 1,
    deadline: "2026-12-26T01:00:00.000Z", // Fri, Dec 25, 8:00 PM EST
    pulseTiles: [
      { key: "TOP 25", value: "Ohio State #3 · Oregon #6", oneLine: true },
      { key: "ELO LEADER", value: "Oregon · Alonius38", sub: "1,524 Elo", teamName: "Oregon" },
      { key: "RECRUITING", value: "12 commits", sub: "across all 6 league programs" },
    ],
    bodyMode: "matchups",
    matchups: [
      { teamName: "Alabama", coachName: "RibFalcon", site: "HOME", opponentName: "Western Kentucky" },
      { teamName: "Oregon", coachName: "Alonius38", site: "HOME", opponentName: "Ohio State", opponentRank: 3, isUserVsUser: true },
      { teamName: "Clemson", coachName: "vAutoBoard", site: "HOME", opponentName: "Troy" },
      { teamName: "Ohio State", coachName: "Buckeye3333", site: "AWAY", opponentName: "Oregon", opponentRank: 6, isUserVsUser: true },
      { teamName: "Miami", coachName: "Dodgerblue2544", site: "BYE" },
      { teamName: "Georgia", coachName: "HookJamORWeasel", site: "AWAY", opponentName: "Charlotte" },
    ],
    callouts: [
      { key: "ELO #1", title: "Oregon leads", body: "Alonius38 tops the Elo table heading into Week 0.", accent: "gold", logoTeamName: "Oregon" },
      { key: "TOP MATCHUP", title: "Oregon vs #3 Ohio State", body: "The only user-vs-user game this week.", accent: "orange", logoTeamName: "Ohio State" },
      { key: "RECRUITING WATCH", title: "Recruiting News is live", body: "New commits and flips for your class.", accent: "green" },
      { key: "DAILY DRIVE", title: "Daily Drive", body: "Recaps, upsets and Elo movers after games.", accent: "blue" },
    ],
    ...overrides,
  };
}

test("renders a non-empty 1200x900 PNG for game week and non-game week", async () => {
  const gameBuf = await card.renderWeekAdvanceCard(sampleGameWeekInput());
  assert.ok(Buffer.isBuffer(gameBuf) && gameBuf.length > 10_000);
  const gameMeta = await sharp(gameBuf).metadata();
  assert.equal(gameMeta.width, 1200);
  assert.equal(gameMeta.height, 900);

  const nonGameBuf = await card.renderWeekAdvanceCard(sampleGameWeekInput({
    previousWeek: 21,
    currentWeek: 22,
    bodyMode: "programs",
    matchups: undefined,
    programs: [
      { teamName: "Alabama", coachName: "RibFalcon", recruitingSummary: "#3 class · 12 commits" },
      { teamName: "Unknown University", coachName: "TestCoach" },
    ],
    callouts: [
      { key: "THIS WEEK", title: "No games scheduled", body: "Use the time for recruiting and roster prep.", accent: "blue" },
      { key: "RECRUITING WATCH", title: "Recruiting News", body: "Updates appear after the next Dynasty sync.", accent: "green" },
    ],
  }));
  const nonGameMeta = await sharp(nonGameBuf).metadata();
  assert.equal(nonGameMeta.width, 1200);
  assert.equal(nonGameMeta.height, 900);
});

test("deadline formatting returns static Eastern time (EST/EDT) with zero countdown strings", () => {
  assert.equal(card.formatEasternDeadline("2026-12-26T01:00:00.000Z"), "Fri, Dec 25  ·  8:00 PM EST");
  assert.equal(card.formatEasternDeadline("2026-07-04T23:30:00.000Z"), "Sat, Jul 4  ·  7:30 PM EDT");
  assert.equal(card.formatEasternDeadline(undefined), undefined);

  assert.equal(card.getDeadlineCaption(1, true), "GAME WEEK ENDS");
  assert.equal(card.getDeadlineCaption(0, true), "PRESEASON ENDS");
  assert.equal(card.getDeadlineCaption(23, true), "PLAYERS LEAVING ENDS");
  assert.equal(card.getDeadlineCaption(1, false), "DEADLINE");

  const built = card.buildWeekAdvanceCardSvg(sampleGameWeekInput());
  for (const txt of built.renderedTexts) {
    assert.doesNotMatch(txt, /\bleft\b|\bremaining\b|\bin \d/i);
  }
});

test("labels use in-game names only and drop all mockup chrome", () => {
  const built = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({ previousWeek: 0, currentWeek: 1 }));
  assert.ok(built.renderedTexts.includes("PRESEASON"));
  assert.ok(built.renderedTexts.includes("WEEK 0"));

  const allText = built.renderedTexts.join(" | ");
  assert.doesNotMatch(allText, /PRE Wk|REG Wk|POST Wk|\d+:\d{4}:\d+/);
  assert.doesNotMatch(allText, /OPTION B|EXAMPLE DATA|Buttons below/i);
});

test("Slot 1 one-line PvP recap fits within 48px tile and shrinks/ellipsizes long names", () => {
  const pvpShort = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({
    previousWeek: 2,
    currentWeek: 3,
    pulseTiles: [
      { key: "LAST WEEK", value: "2 PvP games · Buckeye3333 took down Alonius38", oneLine: true },
      { key: "ELO LEADER", value: "Oregon · Alonius38", sub: "1,524 Elo", teamName: "Oregon" },
      { key: "RECRUITING", value: "12 commits", sub: "across all 6 league programs" },
    ],
  }));
  assert.deepEqual([...pvpShort.pulseTileTops], [118, 174, 230]);
  assert.ok(pvpShort.renderedTexts.includes("2 PvP games · Buckeye3333 took down Alonius38"));

  const pvpLong = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({
    previousWeek: 2,
    currentWeek: 3,
    pulseTiles: [
      {
        key: "LAST WEEK",
        value: "3 PvP games · SuperLongCoachHandleNumberOne took down AnotherExtremelyLongCoachHandle · +2 more",
        oneLine: true,
      },
    ],
  }));
  assert.deepEqual([...pvpLong.pulseTileTops], [174]);
  const slot1Text = pvpLong.renderedTexts.find((t) => t.startsWith("3 PvP games"));
  assert.ok(slot1Text && slot1Text.endsWith("…"), "Expected very long Slot 1 text to ellipsize");
});

test("League Pulse reflow handles 3, 2, 1, and 0 tiles inside y 118..278", () => {
  assert.deepEqual([...card.computePulseTileTops(3)], [118, 174, 230]);
  assert.deepEqual([...card.computePulseTileTops(1)], [174]);
  assert.deepEqual([...card.computePulseTileTops(0)], []);

  const two = card.computePulseTileTops(2);
  assert.equal(two.length, 2);
  for (const top of two) {
    assert.ok(top >= 118 && top + 48 <= 278);
  }

  const zeroBuilt = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({ pulseTiles: [] }));
  assert.ok(!zeroBuilt.renderedTexts.includes("LEAGUE PULSE"));

  const oneBuilt = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({
    pulseTiles: [{ key: "ELO LEADER", value: "Oregon · Alonius38", sub: "1,524 Elo", teamName: "Oregon" }],
  }));
  assert.deepEqual([...oneBuilt.pulseTileTops], [174]);
  assert.ok(oneBuilt.renderedTexts.includes("LEAGUE PULSE"));
});

test("missing logos fall back to initials badge without throwing", async () => {
  const built = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({
    matchups: [
      { teamName: "Imaginary Tech", coachName: "CoachX", site: "HOME", opponentName: "Fictional State" },
    ],
  }), { hasLogo: () => false });
  assert.ok(built.renderedTexts.includes("IT"));
  assert.ok(built.renderedTexts.includes("FS"));

  const png = await card.renderWeekAdvanceCard(sampleGameWeekInput({
    matchups: [
      { teamName: "Imaginary Tech", coachName: "CoachX", site: "HOME", opponentName: "Fictional State" },
    ],
    deadline: undefined,
    dynastyName: undefined,
  }));
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 900);
});

test("Daily Drive callout renders as a flat editorial note without a bordered button-like card rect", () => {
  const input = sampleGameWeekInput();
  const built = card.buildWeekAdvanceCardSvg(input, { hasLogo: () => false });
  // Expect a hairline editorial divider line for Daily Drive
  assert.match(built.svg, /<line x1="708" y1="[^"]+" x2="1156" y2="[^"]+" stroke="#273244"/);
  // Only the 3 non-Daily-Drive callouts should render rx="14" cards in the right column (x="708")
  const rightColCards = built.svg.match(/<rect x="708" y="[^"]+" width="448" height="[^"]+" rx="14"/g) ?? [];
  assert.equal(rightColCards.length, 3);
});
