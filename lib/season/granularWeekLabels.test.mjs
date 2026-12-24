import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const labels = loader.load("lib/season/labels.ts");
const schedule = loader.load("lib/weekSchedule.ts");
const weekSync = loader.load("bot/dynastyWeekSync.ts");
const strip = loader.load("lib/website/granularWeekStrip.ts");

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

function assertGranular(value, context) {
  if (/preseason/i.test(value)) {
    assert.equal(value, "Preseason Setup", context + ': "' + value + '" must be exactly Preseason Setup');
  }
  assert.doesNotMatch(value, /regular season/i, context + ': "' + value + '" must not say Regular Season');
  assert.doesNotMatch(value, /^pre\b/i, context + ': "' + value + '" must not be raw PRE');
}

test("1. formatGranularWeekLabel returns granular CFB 27 display labels for every schedule index", () => {
  assert.equal(labels.PRE_WEEK_ZERO_DISPLAY_LABEL, "Preseason Setup");
  assert.equal(labels.formatGranularWeekLabel(0), "Preseason Setup");
  for (let i = 1; i <= 16; i++) {
    assert.equal(labels.formatGranularWeekLabel(i), "Week " + (i - 1), "index " + i);
  }
  assert.equal(labels.formatGranularWeekLabel(17), "Conference Championships");
  assert.equal(labels.formatGranularWeekLabel(18), "Bowl Week 1");
  assert.equal(labels.formatGranularWeekLabel(19), "Bowl Week 2");
  assert.equal(labels.formatGranularWeekLabel(20), "Bowl Week 3");
  assert.equal(labels.formatGranularWeekLabel(21), "National Championship");
  for (let i = 22; i <= 30; i++) {
    assert.equal(labels.formatGranularWeekLabel(i), schedule.getWeekName(i), "index " + i + " keeps its schedule name");
  }
  for (let i = 0; i <= 30; i++) assertGranular(labels.formatInGameWeekLabel(i), "index " + i);
  /* Internal schedule names stay unchanged for matching. */
  assert.equal(schedule.getWeekName(0), "Preseason");
});

test("1b. formatGranularWeekLabelFromRaw maps PRE variants to Preseason Setup and API weeks to in game weeks", () => {
  for (const raw of ["2026 PRE Wk 1", "PRE", "Preseason", "2026 PRESEASON WEEK 2", "", null, undefined, "Preseason Setup"]) {
    assert.equal(labels.formatGranularWeekLabelFromRaw(raw), "Preseason Setup", String(raw));
  }
  assert.equal(labels.formatGranularWeekLabelFromRaw("2026 Wk 1"), "Week 0");
  assert.equal(labels.formatGranularWeekLabelFromRaw("2026 REG Wk 1"), "Week 0");
  assert.equal(labels.formatGranularWeekLabelFromRaw("Week 0"), "Week 0");
  assert.equal(labels.formatGranularWeekLabelFromRaw("", 1), "Week 0");
  assert.equal(labels.formatGranularWeekLabelFromRaw("", 0), "Preseason Setup");
  assert.equal(labels.formatGranularWeekLabelFromRaw("2026 Conference Championships"), "Conference Championships");
  assert.equal(labels.formatGranularWeekLabelFromRaw("2026 Bowl Week 2"), "Bowl Week 2");
  for (const raw of ["2026 PRE Wk 1", "Preseason", "", "2026 Wk 1", "2026 REG Wk 5", "Week 7"]) {
    assertGranular(labels.formatGranularWeekLabelFromRaw(raw), String(raw));
  }
});

test("3. getApiPeriodDisplayName returns granular labels for PRE and regular API periods", () => {
  assert.equal(weekSync.getApiPeriodDisplayName({ season: 2026, season_text: "2026 PRE Wk 1" }), "Preseason Setup");
  assert.equal(weekSync.getApiPeriodDisplayName({ season: 2026, season_text: "2026 Wk 1" }), "Week 0");
  assert.equal(weekSync.getApiPeriodDisplayName({ season: 2027, season_text: "2027 Preseason Bowl" }), "Preseason Setup");
  assert.equal(weekSync.getApiPeriodDisplayName({ season: 2027, season_text: "2027 Offseason X" }), "2027 Offseason X");
});

test("4. Season context labels: active index 1 is Week 0 and active index 0 is Preseason Setup", () => {
  assert.equal(labels.formatInGameWeekLabel(1), "Week 0");
  assert.equal(labels.formatInGameWeekLabel(0), "Preseason Setup");
  const service = read("lib/season/service.ts");
  assert.match(service, /formatInGameWeekLabel\(effectiveWeekIndex\)/);
});

test("5. Website surfaces use live granular nav labels and no stale Preseason copy", () => {
  const nav = read("components/SiteNav.tsx");
  assert.doesNotMatch(nav, /weekLabel = "Preseason"/);
  assert.match(nav, /\{weekLabel \? \(/);

  for (const page of ["app/depth-chart/page.tsx", "app/commissioner/page.tsx"]) {
    const src = read(page);
    assert.doesNotMatch(src, /<SiteNav \/>/, page + " must not render SiteNav without a label");
    const calls = src.match(/<SiteNav [^>]*>/g) ?? [];
    assert.ok(calls.length > 0);
    for (const call of calls) assert.match(call, /weekLabel=\{nav\.weekLabel\}/, page + ": " + call);
    assert.match(src, /loadNavMeta\(\)/);
  }

  const home = read("app/page.tsx");
  assert.doesNotMatch(home, /SEASON_PHASES/);
  assert.doesNotMatch(home, /Preseason/);
  assert.doesNotMatch(home, /Regular Season/);
  const chips = strip.buildGranularWeekStrip("Week 0");
  assert.deepEqual(
    chips.map((c) => [c.label, c.state]),
    [["Preseason Setup", "done"], ["Week 0", "current"], ["Week 1", "upcoming"]],
  );
  assert.equal(strip.buildGranularWeekStrip("Preseason").find((c) => c.state === "current").label, "Preseason Setup");
  for (const chip of chips) assertGranular(chip.label, "home strip");

  const blitz = read("app/blitz-room/page.tsx");
  assert.doesNotMatch(blitz, /preseason: "Preseason"/);
  assert.doesNotMatch(blitz, /regular: "Regular"/);
  assert.match(blitz, /formatGranularWeekLabelFromRaw\(ep\.weekLabel\)/);

  const newsletter = read("app/newsletter/page.tsx");
  assert.doesNotMatch(newsletter, /currently in Preseason/);
  assert.doesNotMatch(newsletter, /Preseason Notice/);

  for (const file of [
    "components/ScheduleClient.tsx",
    "app/schedule/page.tsx",
    "app/teams/[slug]/page.tsx",
    "app/recruiting/page.tsx",
    "components/RostersClient.tsx",
    "app/standings/page.tsx",
    "components/RecordsClient.tsx",
  ]) {
    assert.doesNotMatch(read(file), /Preseason/, file + " still shows Preseason");
  }
});

test("6. Discord display surfaces route index 0 through the granular label", () => {
  for (const file of [
    "bot/weekAnnouncementDelivery.ts",
    "bot/ui/weekAdvanceCard.ts",
    "bot/weekAdvanceCardData.ts",
    "bot/weekAdvanceButtons.ts",
    "bot/dynastyAdvanceNotifications.ts",
    "bot/commissionerOverrideButtons.ts",
    "bot/commissionerOverrideChat.ts",
    "bot/store/supabaseReadyStore.ts",
    "bot/store/readyStore.ts",
    "bot/ui/extractedDataMessage.ts",
    "bot/ui/dynastyMembers.ts",
    "lib/blitzRoom/packet.ts",
  ]) {
    const src = read(file);
    assert.match(src, /function displayWeekName\(/, file + " missing granular display helper");
    assert.match(src, /"Preseason Setup"/, file + " missing Preseason Setup");
  }
  const card = read("bot/ui/weekAdvanceCard.ts");
  assert.match(card, /PRESEASON SETUP ENDS/);
  assert.doesNotMatch(card, /"PRESEASON ENDS"/);
});

test("Record Book fallback: missing displayed_week uses game.week, the 1 based API week that equals the schedule index", () => {
  const records = loader.load("lib/records/compute.ts");
  /* Live schedule probe: API week 1 is "Week 0", API week 5 is "Week 4". */
  assert.equal(records.formatInGameWeekLabel(undefined, 1), "Week 0");
  assert.equal(records.formatInGameWeekLabel("", 5), "Week 4");
  assert.equal(records.formatInGameWeekLabel("   ", 16), "Week 15");
  assert.equal(records.formatInGameWeekLabel(undefined, 0), "Preseason Setup");
  assert.equal(records.formatInGameWeekLabel(undefined, undefined), "Preseason Setup");
  assert.equal(records.formatInGameWeekLabel("Week 5", 6), "Week 5");
});
