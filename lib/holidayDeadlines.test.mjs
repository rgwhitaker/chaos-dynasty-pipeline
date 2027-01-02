import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "./season/testLoader.mjs";

const loader = createTsLoader();
const holidays = loader.load("lib/holidays.ts");
const schedule = loader.load("lib/weekSchedule.ts");
const projection = loader.load("lib/deadlineProjection.ts");
const derive = schedule;
const effective = loader.load("bot/effectiveDeadline.ts");

/* Build an instant from ET wall clock by searching the offset. */
function et(text) {
  const guess = Date.parse(text + ":00Z");
  for (const offset of [5, 4]) {
    const ms = guess + offset * 3600_000;
    const label = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date(ms));
    const get = (t) => label.find((p) => p.type === t).value;
    const got = get("year") + "-" + get("month") + "-" + get("day") + "T" + get("hour") + ":" + get("minute");
    if (got === text) return new Date(ms);
  }
  throw new Error("bad ET time " + text);
}
const iso = (text) => et(text).toISOString();

function windowFor(year, name) {
  return holidays.holidayWindows(year).find((w) => w.name === name);
}

test("Easter dates for 2027 and 2028", () => {
  assert.equal(windowFor(2027, "Easter").startDate, "2027-03-28");
  assert.equal(windowFor(2028, "Easter").startDate, "2028-04-16");
});

test("Thanksgiving, Memorial Day and Labor Day for 2027", () => {
  assert.equal(windowFor(2027, "Thanksgiving").startDate, "2027-11-25");
  assert.equal(windowFor(2027, "Memorial Day").startDate, "2027-05-31");
  assert.equal(windowFor(2027, "Labor Day").startDate, "2027-09-06");
  assert.equal(windowFor(2027, "Christmas").startDate, "2027-12-24");
  assert.equal(windowFor(2027, "Christmas").endDate, "2027-12-25");
  assert.equal(windowFor(2027, "New Year").startDate, "2026-12-31");
  assert.equal(windowFor(2027, "New Year").endDate, "2027-01-01");
});

const gameWeek = schedule.getWeekByIndex(2);
const shortWeek = schedule.WEEK_SCHEDULE.find((w) => w.defaultDurationHours === 24);

test("a 48 hour window starting Dec 23 at 8 PM ET ends Dec 27 at 8 PM ET", () => {
  assert.equal(gameWeek.defaultDurationHours, 48);
  const out = schedule.calculateDeadline(gameWeek, undefined, et("2026-12-23T20:00"));
  assert.equal(out, iso("2026-12-27T20:00"));
  const detail = schedule.calculateDeadlineWithHolidays(gameWeek, undefined, et("2026-12-23T20:00"));
  assert.deepEqual(detail.holidays, ["Christmas"]);
});

test("a window long enough to cross two holidays pauses for both", () => {
  const start = et("2026-12-23T20:00");
  const base = new Date(start.getTime() + 8 * 24 * 3600_000).toISOString();
  const out = holidays.applyHolidayAdjustment(base, start.toISOString());
  assert.deepEqual(out.holidays, ["Christmas", "New Year"]);
  assert.equal(out.iso, iso("2027-01-04T20:00"));
  assert.equal(holidays.formatHolidayNames(out.holidays), "Christmas, New Year");
});

test("a window that starts inside a holiday starts counting when the holiday ends", () => {
  const start = et("2026-12-25T10:00");
  const base = new Date(start.getTime() + 24 * 3600_000).toISOString();
  const out = holidays.applyHolidayAdjustment(base, start.toISOString());
  assert.equal(out.iso, iso("2026-12-27T00:00"));
  assert.deepEqual(out.holidays, ["Christmas"]);
});

test("a window that touches no holiday stays unchanged", () => {
  const start = et("2027-02-02T20:00");
  const out = schedule.calculateDeadline(gameWeek, undefined, start);
  assert.equal(out, new Date(start.getTime() + 48 * 3600_000).toISOString());
  assert.equal(shortWeek.defaultDurationHours, 24);
});

test("DST boundaries use real ET midnights", () => {
  /* Spring forward March 14 2027: that day is 23 hours. */
  const spring = holidays.holidayWindows(2027);
  const march14 = holidays.etMidnightMs(2027, 3, 14);
  const march15 = holidays.etMidnightMs(2027, 3, 15);
  assert.equal(march15 - march14, 23 * 3600_000);
  const nov6 = holidays.etMidnightMs(2027, 11, 6);
  const nov7 = holidays.etMidnightMs(2027, 11, 7);
  const nov8 = holidays.etMidnightMs(2027, 11, 8);
  assert.equal(nov7 - nov6, 24 * 3600_000);
  assert.equal(nov8 - nov7, 25 * 3600_000);
  assert.ok(spring.length === 7);

  /* A window across the spring change with no holiday keeps absolute hours. */
  const start = et("2027-03-13T20:00");
  assert.equal(
    schedule.calculateDeadline(gameWeek, undefined, start),
    new Date(start.getTime() + 48 * 3600_000).toISOString(),
  );
  /* Thanksgiving 2027 is after the fall change; the day is still one full ET day. */
  const tg = windowFor(2027, "Thanksgiving");
  assert.equal(tg.endMs - tg.startMs, 24 * 3600_000);
  const tgStart = et("2027-11-24T20:00");
  const tgOut = schedule.calculateDeadlineWithHolidays(gameWeek, undefined, tgStart);
  assert.equal(tgOut.iso, iso("2027-11-27T20:00"));
  assert.deepEqual(tgOut.holidays, ["Thanksgiving"]);
});

test("an override still wins over the holiday adjusted calendar deadline", () => {
  const stored = iso("2026-12-27T20:00");
  const override = effective.resolveEffectiveDeadline({
    week: { isGameWeek: true, deadline: iso("2026-12-24T12:00"), overrideDeadlineSet: true },
  });
  assert.equal(override.kind, "deadline");
  assert.equal(override.source, "commissioner");
  assert.equal(override.iso, iso("2026-12-24T12:00"));
  const calendar = effective.resolveEffectiveDeadline({
    week: { isGameWeek: true, deadline: stored },
  });
  assert.equal(calendar.iso, stored);
  assert.equal(
    derive.deriveHolidayName({
      weekNumber: 2,
      deadline: stored,
      advancedAt: iso("2026-12-23T20:00"),
      overrideDeadlineSet: true,
    }),
    null,
  );
  assert.equal(
    derive.deriveHolidayName({ weekNumber: 2, deadline: stored, advancedAt: iso("2026-12-23T20:00") }),
    "Christmas",
  );
});

test("projection labels use CFB 27 names", () => {
  const rows = projection.projectDeadlines({
    fromWeekIndex: 0,
    currentStartIso: iso("2027-02-01T20:00"),
  });
  assert.equal(rows.length, 6);
  assert.equal(rows[0].label, "Preseason Setup");
  assert.equal(rows[1].label, "Week 0");
  assert.equal(rows[2].label, "Week 1");
  for (let i = 1; i < rows.length; i += 1) {
    assert.equal(rows[i].startIso, rows[i - 1].deadlineIso);
  }
  const text = projection.formatProjectedDeadlines(rows);
  assert.match(text, /Upcoming deadlines \(estimated\)/);
});

test("projection applies holidays and stops at the end of the schedule", () => {
  const rows = projection.projectDeadlines({
    fromWeekIndex: 2,
    currentStartIso: iso("2026-12-23T20:00"),
  });
  assert.equal(rows[0].deadlineIso, iso("2026-12-27T20:00"));
  assert.deepEqual(rows[0].holidays, ["Christmas"]);
  const tail = projection.projectDeadlines({ fromWeekIndex: schedule.LAST_WEEK_INDEX, currentStartIso: iso("2027-02-01T20:00") });
  assert.equal(tail.length, 1);
});

test("holiday reason line matches the post format", () => {
  assert.equal(
    holidays.holidayReasonLine("Thanksgiving", iso("2027-11-27T20:00")),
    "Clock paused for Thanksgiving. Deadline is now Sat 8:00 PM ET.",
  );
  assert.equal(holidays.holidayReasonLine(null, iso("2027-11-27T20:00")), null);
});

test("dash scan", () => {
  const files = [
    "lib/holidays.ts",
    "lib/deadlineProjection.ts",
    "bot/deadlineButtons.ts",
    "components/UpcomingDeadlines.tsx",
    "lib/holidayDeadlines.test.mjs",
  ];
  for (const file of files) {
    const text = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.equal(text.replace(/var[(]\-\-[A-Za-z0-9_-]+[)]/g, "").includes("-" + "-"), false, file);
    assert.equal(text.includes(String.fromCharCode(0x2014)), false, file);
    assert.equal(text.includes(String.fromCharCode(0x2013)), false, file);
  }
});
