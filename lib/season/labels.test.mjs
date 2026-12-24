import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const labels = loader.load("lib/season/labels.ts");
const phase = loader.load("lib/season/phase.ts");
const mode = loader.load("lib/blitzRoom/mode.ts");
const dashHelpers = loader.load("lib/website/dashboardHelpers.ts");
const compareHelpers = loader.load("lib/website/compareHelpers.ts");
const recordsCompute = loader.load("lib/records/compute.ts");

test("formatInGameWeekLabel returns canonical WEEK_SCHEDULE names", () => {
  assert.equal(labels.formatInGameWeekLabel(0), "Preseason Setup");
  assert.equal(labels.formatInGameWeekLabel(1), "Week 0");
  assert.equal(labels.formatInGameWeekLabel(16), "Week 15");
  assert.equal(labels.formatInGameWeekLabel(17), "Conference Championships");
  assert.equal(labels.formatInGameWeekLabel(19), "Bowl Week 2");
  assert.equal(labels.formatInGameWeekLabel(21), "National Championship");
  assert.equal(labels.formatInGameWeekLabel(30), "Offseason");
});

test("apiPeriodToScheduleIndex maps API period strings and leaves bare POST Wk unmatched", () => {
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 PRE Wk 1"), 0);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 REG Wk 1"), 1);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 Wk 5"), 5);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 Conference Championships"), 17);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 Bowl Week 1"), 18);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 Bowl Week 3"), 20);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 National Championship"), 21);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "2026 POST Wk 2"), undefined);
  assert.equal(labels.apiPeriodToScheduleIndex(2026, "POST Wk 2"), undefined);
});

test("classifySeasonPhase matches Section 3.4 for every schedule index 0..30", () => {
  assert.equal(phase.classifySeasonPhase(0, 0), "preseason");
  for (let i = 1; i <= 16; i++) {
    assert.equal(phase.classifySeasonPhase(0, i), "regular", `index ${i} should be regular`);
  }
  assert.equal(phase.classifySeasonPhase(1, 17), "conference_championship");
  for (let i = 18; i <= 22; i++) {
    assert.equal(phase.classifySeasonPhase(phase.stageIndexForScheduleIndex(i), i), "bowl_cfp", `index ${i} should be bowl_cfp`);
  }
  for (let i = 23; i <= 30; i++) {
    assert.equal(phase.classifySeasonPhase(0, i), "offseason", `index ${i} should be offseason`);
  }
});

test("stageIndexForScheduleIndex has 100% parity with lib/blitzRoom/mode.ts stageIndexForWeek", () => {
  for (let i = 0; i <= 30; i++) {
    assert.equal(
      phase.stageIndexForScheduleIndex(i),
      mode.stageIndexForWeek(i),
      `parity mismatch at index ${i}`,
    );
  }
});

test("Website and Record Book label wrappers return canonical labels including Week 0 as regular", () => {
  const fixtures = [
    ["2026 PRE Wk 1", "Preseason Setup"],
    ["Preseason", "Preseason Setup"],
    ["Week 0", "Week 0"],
    ["2026 REG Wk 1", "Week 0"],
    ["2026 REG Wk 5", "Week 4"],
    ["Conference Championships", "Conference Championships"],
    ["Bowl Week 2", "Bowl Week 2"],
    ["National Championship", "National Championship"],
    ["End of Season Recap", "End of Season Recap"],
  ];
  for (const [input, expected] of fixtures) {
    assert.equal(dashHelpers.formatInGameWeekLabel(input), expected, `website mismatch for ${input}`);
    assert.equal(recordsCompute.formatInGameWeekLabel(input), expected, `records mismatch for ${input}`);
  }
  assert.equal(compareHelpers.resolveSeasonPhase("Preseason"), "preseason");
  assert.equal(compareHelpers.resolveSeasonPhase("Week 0"), "regular");
  assert.equal(compareHelpers.resolveSeasonPhase("End of Season Recap"), "bowls_cfp");
});
