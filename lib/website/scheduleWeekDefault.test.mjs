import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTsModule(relativePath, mocks = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console, Intl, Date })(
    exports,
    (name) => {
      if (name in mocks) return mocks[name];
      throw new Error(`Unexpected import in ${relativePath}: ${name}`);
    },
  );
  return exports;
}

const weekScheduleExports = loadTsModule("../weekSchedule.ts");
const { resolveScheduleDefaultWeek, matchScheduleWeek } = loadTsModule("./scheduleWeekDefault.ts", {
  "@/lib/weekSchedule": weekScheduleExports,
});

const season = [
  "Week 0", "Week 1", "Week 2", "Week 3", "Week 4", "Week 5", "Week 6",
  "Week 7", "Week 8", "Week 9", "Week 10", "Week 11", "Week 12", "Week 13",
];

test("schedule opens on the current in-game week", () => {
  assert.equal(resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1" }), "Week 1");
  assert.equal(resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 0" }), "Week 0");
  assert.equal(resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 13" }), "Week 13");
});

test("an explicit URL week wins over the current week", () => {
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: "Week 4" }),
    "Week 4",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: "week-6" }),
    "Week 6",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: "9" }),
    "Week 9",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: ["Week 2", "Week 3"] }),
    "Week 2",
  );
});

test("an unknown or empty URL week falls back to the current week", () => {
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: "Week 99" }),
    "Week 1",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: "nonsense" }),
    "Week 1",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: "" }),
    "Week 1",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: "Week 1", requestedWeek: "Conference Championships" }),
    "Week 1",
  );
});

test("falls back to the nearest week with games when the current week has none", () => {
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: ["Week 0", "Week 1"], currentWeekLabel: "Week 3" }),
    "Week 1",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: ["Week 5", "Week 6"], currentWeekLabel: "Week 2" }),
    "Week 5",
  );
  // Tie between Week 2 and Week 4 when current is Week 3: the earlier week wins.
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: ["Week 2", "Week 4"], currentWeekLabel: "Week 3" }),
    "Week 2",
  );
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: ["Week 0", "Week 1"], currentWeekLabel: "Conference Championships" }),
    "Week 1",
  );
});

test("preseason and missing labels fall back sensibly", () => {
  assert.equal(
    resolveScheduleDefaultWeek({ weeks: ["Week 0", "Week 1"], currentWeekLabel: "Preseason Setup" }),
    "Week 0",
  );
  assert.equal(resolveScheduleDefaultWeek({ weeks: season, currentWeekLabel: null }), "Week 0");
  assert.equal(resolveScheduleDefaultWeek({ weeks: [], currentWeekLabel: "Week 1" }), "Week 1");
  assert.equal(resolveScheduleDefaultWeek({ weeks: [], currentWeekLabel: undefined }), "Week 0");
});

test("postseason labels match by name", () => {
  const weeks = ["Week 13", "Conference Championships", "Bowl Week 1"];
  assert.equal(
    resolveScheduleDefaultWeek({ weeks, currentWeekLabel: "Conference Championships" }),
    "Conference Championships",
  );
  assert.equal(matchScheduleWeek(weeks, "bowl-week-1"), "Bowl Week 1");
  assert.equal(matchScheduleWeek(weeks, "Week 40"), undefined);
});

test("schedule page and client use the resolved default week", () => {
  const page = readFileSync(new URL("../../app/schedule/page.tsx", import.meta.url), "utf8");
  const client = readFileSync(new URL("../../components/ScheduleClient.tsx", import.meta.url), "utf8");
  assert.match(page, /resolveScheduleDefaultWeek\(/);
  assert.match(page, /currentWeekLabel: nav\.weekLabel/);
  assert.match(page, /requestedWeek: params\.week/);
  assert.match(page, /initialWeek=\{initialWeek\}/);
  assert.match(client, /initialWeek && weeks\.includes\(initialWeek\)/);
  assert.match(client, /setSelectedWeek\(wk\)/);
});
