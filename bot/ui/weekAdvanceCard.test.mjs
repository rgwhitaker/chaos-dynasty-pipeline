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
    previousWeek: 1,
    currentWeek: 2,
    deadline: "2026-12-26T01:00:00.000Z", // Fri, Dec 25, 8:00 PM EST
    pulseTiles: [
      { key: "LAST WEEK", value: "1 PvP game · Kevin took down Al", oneLine: true },
      { key: "ELO LEADER", value: "Ohio State · Kevin", sub: "1,524 Elo", teamName: "Ohio State" },
      { key: "RECRUITING", value: "12 commits", sub: "across all 6 league programs" },
    ],
    bodyMode: "matchups",
    matchups: [
      { teamName: "Ohio State", coachName: "Kevin", elo: 1524, eloPosition: 1, site: "HOME", opponentName: "Akron" },
      { teamName: "Oregon", coachName: "Al", elo: 1476, eloPosition: 2, site: "HOME", opponentName: "Texas", opponentRank: 7, isUserVsUser: true, opponentCoachName: "JPATT" },
      { teamName: "Georgia", coachName: "Derek", elo: 1500, eloPosition: 3, site: "AWAY", opponentName: "Alabama", opponentRank: 13, isUserVsUser: true, opponentCoachName: "Rob" },
      { teamName: "Miami", coachName: "Grice", elo: 1500, eloPosition: 4, site: "BYE" },
      { teamName: "Alabama", coachName: "Rob", elo: 1500, eloPosition: 5, site: "HOME", opponentName: "Georgia", opponentRank: 4, isUserVsUser: true, opponentCoachName: "Derek" },
      { teamName: "Clemson", coachName: "Tony", elo: 1500, eloPosition: 6, site: "HOME", opponentName: "Troy" },
    ],
    callouts: [
      { key: "ELO #1", title: "Ohio State leads", body: "Kevin tops the Elo table heading into Week 1.", accent: "gold", logoTeamName: "Ohio State" },
      { key: "TOP MATCHUP", title: "Oregon vs #7 Texas", body: "2 user-vs-user games this week.", accent: "orange", logoTeamName: "Texas" },
      { key: "RECRUITING WATCH", title: "Recruiting News is live", body: "New commits and flips for your class.", accent: "green" },
      { key: "DAILY DRIVE", title: "Daily Drive", body: "Recaps, upsets and Elo movers after games.", accent: "blue", variant: "note" },
    ],
    ...overrides,
  };
}

test("renders 1200x960 Option C PNG for 6-coach and 7-coach layouts, and expands height cleanly for 8+ coaches", async () => {
  // 6-coach game week -> 1200x960
  const game6Buf = await card.renderWeekAdvanceCard(sampleGameWeekInput());
  assert.ok(Buffer.isBuffer(game6Buf) && game6Buf.length > 10_000);
  const game6Meta = await sharp(game6Buf).metadata();
  assert.equal(game6Meta.width, 1200);
  assert.equal(game6Meta.height, 960);

  // 7-coach game week -> 1200x960 with all 7 teams rendered (no .slice(0, 6) truncation)
  const sevenMatchups = [
    ...sampleGameWeekInput().matchups,
    { teamName: "Texas", coachName: "JPATT", elo: 1500, eloPosition: 7, site: "AWAY", opponentName: "Oregon", opponentRank: 2, isUserVsUser: true, opponentCoachName: "Al" },
  ];
  const built7 = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({ matchups: sevenMatchups }));
  assert.equal(built7.height, 960);
  for (const row of sevenMatchups) {
    assert.ok(built7.renderedTexts.includes(row.teamName), `Expected ${row.teamName} to render`);
  }
  assert.ok(built7.renderedTexts.includes("ELO #1"));
  assert.ok(built7.renderedTexts.includes("ELO #7"));

  // 8-coach game week -> expands to 1200x1090 with all 8 teams rendered
  const eightMatchups = [
    ...sevenMatchups,
    { teamName: "Notre Dame", coachName: "Coach8", elo: 1480, eloPosition: 8, site: "AWAY", opponentName: "Michigan", opponentRank: 9 },
  ];
  const built8 = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({ matchups: eightMatchups }));
  assert.equal(built8.height, 1090);
  assert.ok(built8.renderedTexts.includes("Notre Dame"));
  assert.ok(built8.renderedTexts.includes("ELO #8"));
  const game8Buf = await card.renderWeekAdvanceCard(sampleGameWeekInput({ matchups: eightMatchups }));
  const game8Meta = await sharp(game8Buf).metadata();
  assert.equal(game8Meta.width, 1200);
  assert.equal(game8Meta.height, 1090);
});

test("dual-mode Preseason YOUR PROGRAMS renders AP rank, OVR, and unambiguous ELO pills with full non-truncated subtitle", async () => {
  const built = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({
    previousWeek: 0,
    currentWeek: 0,
    bodyMode: "programs",
    matchups: undefined,
    programs: [
      { teamName: "Ohio State", coachName: "Kevin", apRank: 1, overall: 94, elo: 1500, eloPosition: 1 },
      { teamName: "Oregon", coachName: "Al", apRank: 2, overall: 91, elo: 1500, eloPosition: 2 },
      { teamName: "Georgia", coachName: "Derek", apRank: 4, overall: 96, elo: 1500, eloPosition: 3 },
      { teamName: "Miami", coachName: "Grice", apRank: 6, overall: 89, elo: 1500, eloPosition: 4 },
      { teamName: "Alabama", coachName: "Rob", apRank: 13, overall: 92, elo: 1500, eloPosition: 5 },
      { teamName: "Clemson", coachName: "Tony", apRank: undefined, overall: 87, elo: 1500, eloPosition: 6 },
    ],
    callouts: [
      { key: "ELO #1", title: "Ohio State leads", body: "Kevin tops the Elo table heading into Preseason.", accent: "gold", logoTeamName: "Ohio State" },
      { key: "THIS WEEK", title: "No games scheduled", body: "Use the time for recruiting and roster prep.", accent: "blue" },
      { key: "RECRUITING WATCH", title: "Recruiting News", body: "Updates appear after the next Dynasty sync.", accent: "green" },
      { key: "DAILY DRIVE", title: "Daily Drive", body: "Recaps, upsets and Elo movers after games.", accent: "blue", variant: "note" },
    ],
  }));

  assert.equal(built.height, 960);
  assert.ok(built.renderedTexts.includes("YOUR PROGRAMS"));
  assert.ok(built.renderedTexts.includes("No games this week. Recruiting and roster moves continue."));
  assert.ok(built.renderedTexts.includes("PRESEASON SETUP ENDS"));
  assert.ok(built.renderedTexts.includes("#1"));
  assert.ok(built.renderedTexts.includes("94 OVR"));
  assert.ok(built.renderedTexts.includes("1,500 ELO"));
  assert.ok(built.renderedTexts.includes("NR"));
  assert.ok(built.renderedTexts.includes("Kevin tops the Elo table heading into Preseason."));
  for (const txt of built.renderedTexts) {
    assert.doesNotMatch(txt, /REC\s*[-—]/i);
  }
});

test("deadline formatting returns static Eastern time (EST/EDT) with zero countdown strings", () => {
  assert.equal(card.formatEasternDeadline("2026-12-26T01:00:00.000Z"), "Fri, Dec 25  ·  8:00 PM EST");
  assert.equal(card.formatEasternDeadline("2026-07-04T23:30:00.000Z"), "Sat, Jul 4  ·  7:30 PM EDT");
  assert.equal(card.formatEasternDeadline(undefined), undefined);

  assert.equal(card.getDeadlineCaption(1, true), "GAME WEEK ENDS");
  assert.equal(card.getDeadlineCaption(0, true), "PRESEASON SETUP ENDS");
  assert.equal(card.getDeadlineCaption(23, true), "PLAYERS LEAVING ENDS");
  assert.equal(card.getDeadlineCaption(1, false), "DEADLINE");

  const built = card.buildWeekAdvanceCardSvg(sampleGameWeekInput());
  for (const txt of built.renderedTexts) {
    assert.doesNotMatch(txt, /\bleft\b|\bremaining\b|\bin \d/i);
  }
});

test("labels use in-game names only and drop all mockup chrome", () => {
  const built = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({ previousWeek: 0, currentWeek: 1 }));
  assert.ok(built.renderedTexts.includes("PRESEASON SETUP"));
  assert.ok(built.renderedTexts.includes("WEEK 0"));

  const allText = built.renderedTexts.join(" | ");
  assert.doesNotMatch(allText, /PRE Wk|REG Wk|POST Wk|\d+:\d{4}:\d+/);
  assert.doesNotMatch(allText, /OPTION B|OPTION C|EXAMPLE DATA|SIMULATED|Buttons below/i);
});

test("Slot 1 one-line PvP recap fits within 48px tile and shrinks/ellipsizes long names", () => {
  const pvpShort = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({
    previousWeek: 2,
    currentWeek: 3,
    pulseTiles: [
      { key: "LAST WEEK", value: "2 PvP games · Kevin took down Al", oneLine: true },
      { key: "ELO LEADER", value: "Oregon · Al", sub: "1,524 Elo", teamName: "Oregon" },
      { key: "RECRUITING", value: "12 commits", sub: "across all 6 league programs" },
    ],
  }));
  assert.deepEqual([...pvpShort.pulseTileTops], [118, 174, 230]);
  assert.ok(pvpShort.renderedTexts.includes("2 PvP games · Kevin took down Al"));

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
    pulseTiles: [{ key: "ELO LEADER", value: "Oregon · Al", sub: "1,524 Elo", teamName: "Oregon" }],
  }));
  assert.deepEqual([...oneBuilt.pulseTileTops], [174]);
  assert.ok(oneBuilt.renderedTexts.includes("LEAGUE PULSE"));
});

test("missing logos fall back to initials badge without throwing", async () => {
  const built = card.buildWeekAdvanceCardSvg(sampleGameWeekInput({
    matchups: [
      { teamName: "Imaginary Tech", coachName: "CoachX", elo: 1500, site: "HOME", opponentName: "Fictional State" },
    ],
  }), { hasLogo: () => false });
  assert.ok(built.renderedTexts.includes("IT"));
  assert.ok(built.renderedTexts.includes("FS"));

  const png = await card.renderWeekAdvanceCard(sampleGameWeekInput({
    matchups: [
      { teamName: "Imaginary Tech", coachName: "CoachX", elo: 1500, site: "HOME", opponentName: "Fictional State" },
    ],
    deadline: undefined,
    dynastyName: undefined,
  }));
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, built.height);
});

test("What's New renders 3-across strip and Daily Drive renders as a flat full-width editorial note", () => {
  const input = sampleGameWeekInput();
  const built = card.buildWeekAdvanceCardSvg(input, { hasLogo: () => false });
  // Expect full-width hairline editorial divider line for Daily Drive (x=44..1156)
  assert.match(built.svg, /<line x1="44" y1="908" x2="1156" y2="908" stroke="#273244"/);
  // Expect 3 horizontal strip cards at y="790" height="104" width="360"
  const stripCards = built.svg.match(/<rect x="[^"]+" y="790" width="360" height="104" rx="14"/g) ?? [];
  assert.equal(stripCards.length, 3);
  // Expect featured ELO #1 gold card
  assert.match(built.svg, /<rect x="44" y="368" width="1112" height="104" rx="16" fill="url\(#feat\)"/);
  // Expect USER vs USER · JPATT tag in PvP matchup
  assert.ok(built.renderedTexts.includes("USER vs USER · JPATT"));
});
