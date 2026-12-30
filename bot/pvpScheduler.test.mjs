import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  fixture, at, START, HOME, AWAY, COMMISSIONER, discordError,
} from "../lib/pvpScheduler/testFixture.mjs";

beforeEach(() => {
  delete process.env.PVP_SCHEDULER_ENABLED;
  delete process.env.PVP_SCHEDULER_SKIP_PERIOD_KEY;
});

const REQUEST = /is live\. You have a PvP game/;
const REMINDER = /^Reminder:/;
const MINUTE = 60000;

async function scheduled() {
  const f = fixture();
  await f.tick();
  assert.equal((await f.submit(HOME, [5])).ok, true);
  assert.equal((await f.submit(AWAY, [5])).ok, true);
  assert.equal(f.row().status, "scheduled");
  return f;
}

test("21. concurrent ticks create one row and send one request DM per side", async () => {
  const f = fixture();
  await Promise.all([f.tick(), f.tick()]);
  await Promise.all([f.tick(), f.fast()]);
  assert.equal(f.db.pvp_game_schedules.length, 1);
  assert.equal(f.dmsTo(HOME, REQUEST).length, 1);
  assert.equal(f.dmsTo(AWAY, REQUEST).length, 1);
  const button = f.dms[0].components[0].toJSON().components[0];
  assert.equal(button.label, "Set my availability");
  assert.match(button.url, /\/pvp-schedule\/1001$/);
  assert.equal(f.lobby.length, 0);
});

test("22. restarting after a send does not resend requests", async () => {
  const f = fixture();
  await f.tick();
  f.restart();
  await f.tick();
  await f.fast();
  assert.equal(f.dms.length, 2);
  assert.equal(f.db.pvp_game_schedules.length, 1);
});

test("23. request claims block until ten minutes old and then recover", async () => {
  const f = fixture();
  await f.tick();
  Object.assign(f.row(), {
    home_request_sent_at: null,
    home_request_claimed_at: START,
    home_request_attempts: 1,
  });
  f.dms.length = 0;
  f.restart();
  f.now += 9 * MINUTE;
  await f.tick();
  assert.equal(f.dms.length, 0);
  f.now += 1 * MINUTE + 1;
  await Promise.all([f.tick(), f.fast()]);
  assert.equal(f.dmsTo(HOME, REQUEST).length, 1);
  assert.equal(f.row().home_request_attempts, 2);
  assert.equal(f.row().home_request_claimed_at, null);
});

test("24. closed DMs fail permanently and transient errors stop after five attempts", async () => {
  const f = fixture();
  f.dmErrors.set(HOME, [discordError(50007)]);
  f.dmErrors.set(AWAY, Array.from({ length: 8 }, () => new Error("temporary")));
  for (let i = 0; i < 8; i++) {
    await f.tick();
    await f.fast();
  }
  assert.equal(f.row().home_request_failed, true);
  assert.equal(f.row().home_request_attempts, 1);
  assert.equal(f.row().away_request_attempts, 5);
  assert.equal(f.dms.length, 0);
  assert.equal(f.lobby.length, 0);
  const panel = f.view.commissionerGame(f.row(), f.week.apiPeriodKey);
  assert.equal(panel.home.requestDelivery, "failed");
  assert.equal(panel.away.requestDelivery, "failed");

  const unknown = fixture();
  unknown.dmErrors.set(HOME, [discordError(10013)]);
  await unknown.tick();
  await unknown.tick();
  assert.equal(unknown.row().home_request_failed, true);
  assert.equal(unknown.row().home_request_attempts, 1);
});

test("26. reminders are sent once per side within 65 minutes and recover stale claims", async () => {
  const f = await scheduled();
  f.now = Date.parse(at(5)) - 66 * MINUTE;
  await f.fast();
  assert.equal(f.dmsTo(HOME, REMINDER).length, 0);

  f.now = Date.parse(at(5)) - 65 * MINUTE;
  await Promise.all([f.fast(), f.fast()]);
  assert.equal(f.dmsTo(HOME, REMINDER).length, 1);
  assert.equal(f.dmsTo(AWAY, REMINDER).length, 1);
  f.restart();
  await f.fast();
  assert.equal(f.dmsTo(HOME, REMINDER).length, 1);

  const stale = await scheduled();
  stale.now = Date.parse(at(5)) - 60 * MINUTE;
  Object.assign(stale.row(), {
    home_reminder_claimed_at: new Date(stale.now).toISOString(),
    home_reminder_attempts: 1,
  });
  await stale.fast();
  assert.equal(stale.dmsTo(HOME, REMINDER).length, 0);
  stale.now += 11 * MINUTE;
  await stale.fast();
  assert.equal(stale.dmsTo(HOME, REMINDER).length, 1);

  const late = await scheduled();
  late.now = Date.parse(at(5));
  await late.fast();
  late.now += MINUTE;
  await late.fast();
  assert.equal(late.dms.filter((d) => REMINDER.test(d.content)).length, 0);
  assert.equal(late.row().status, "scheduled");
});

test("27. played games close and clear availability", async () => {
  const f = fixture();
  await f.tick();
  await f.submit(HOME, [2]);
  f.schedule.data[0].played = true;
  await f.fast();
  assert.equal(f.row().status, "closed");
  assert.equal(f.row().close_reason, "played");
  assert.equal(f.row().home_availability_mask, null);
  assert.equal(f.row().away_availability_mask, null);
  assert.ok(f.row().home_submitted_at);
});

test("28. period changes close rows and stop reminders", async () => {
  const f = await scheduled();
  f.now = Date.parse(at(5)) - 30 * MINUTE;
  f.setPeriod(8);
  f.schedule.data = [];
  await f.fast();
  assert.equal(f.row().status, "closed");
  assert.equal(f.row().close_reason, "period_advanced");
  assert.equal(f.dms.filter((d) => REMINDER.test(d.content)).length, 0);

  const g = fixture();
  await g.tick();
  g.setPeriod(8);
  g.schedule.data = [];
  await g.tick();
  assert.equal(g.row().close_reason, "period_advanced");
});

test("29. a passed window closes only unscheduled rows", async () => {
  const f = fixture();
  await f.tick();
  const s = await scheduled();
  for (const x of [f, s]) {
    x.now = Date.parse(at(48)) + 1;
    await x.fast();
  }
  assert.equal(f.row().status, "closed");
  assert.equal(f.row().close_reason, "window_passed");
  assert.equal(s.row().status, "scheduled");
});

test("30. an earlier deadline flags a scheduled game and alerts commissioners once", async () => {
  const f = await scheduled();
  f.early = new Date(Date.parse(at(5)) + 30 * MINUTE).toISOString();
  f.earlyAnnounced = true;
  await f.fast();
  await f.fast();
  assert.equal(f.row().status, "scheduled");
  assert.equal(f.row().deadline_risk, true);
  const alerts = f.dmsTo(COMMISSIONER, /advance deadline/);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].content, /Week 6/);
  f.earlyAnnounced = false;
  await f.fast();
  assert.equal(f.row().deadline_risk, false);
});

test("31. the period recorded at migration creates no rows and sends no DMs", async () => {
  const f = fixture();
  f.setPeriod(6);
  f.schedule.data = [f.game()];
  assert.equal(f.week.apiPeriodKey, "5659488:2026:5009");
  await f.tick();
  await f.fast();
  assert.equal(f.db.pvp_game_schedules.length, 0);
  assert.equal(f.dms.length, 0);
  assert.equal(f.lobby.length, 0);
});

function eligibility(f, periodKey, seasonYear, weekIndex) {
  const w = f.load("lib/pvpScheduler/window.ts");
  return w.isPeriodEligible(f.db.pvp_scheduler_settings[0] ?? null, { periodKey, seasonYear, weekIndex });
}

test("32. earlier or equal weeks in the same season are skipped", () => {
  const f = fixture();
  assert.equal(eligibility(f, "5659488:2026:1", 2026, 5), false);
  assert.equal(eligibility(f, "5659488:2026:2", 2026, 6), false);
  assert.equal(eligibility(f, "5659488:2026:3", 2025, 10), false);
});

test("33. the next period is eligible", async () => {
  const f = fixture();
  assert.equal(eligibility(f, f.week.apiPeriodKey, 2026, 7), true);
  await f.tick();
  assert.equal(f.row().status, "requested");
  process.env.PVP_SCHEDULER_SKIP_PERIOD_KEY = f.week.apiPeriodKey;
  try {
    assert.equal(eligibility(f, f.week.apiPeriodKey, 2026, 7), false);
  } finally {
    delete process.env.PVP_SCHEDULER_SKIP_PERIOD_KEY;
  }
});

test("34. missing settings or a null skip key fail closed", async () => {
  const missing = fixture();
  missing.db.pvp_scheduler_settings.length = 0;
  const unset = fixture();
  unset.db.pvp_scheduler_settings[0].skip_period_key = null;
  const disabled = fixture();
  disabled.db.pvp_scheduler_settings[0].enabled = false;
  for (const f of [missing, unset, disabled]) {
    assert.equal(eligibility(f, f.week.apiPeriodKey, 2026, 7), false);
    await f.tick();
    await f.fast();
    assert.equal(f.db.pvp_game_schedules.length, 0);
    assert.equal(f.dms.length, 0);
  }
});

test("35. the environment kill switch disables scheduling and pending deliveries", async () => {
  try {
    for (const value of ["false", "0", "off"]) {
      process.env.PVP_SCHEDULER_ENABLED = value;
      const f = fixture();
      assert.equal(eligibility(f, f.week.apiPeriodKey, 2026, 7), false);
      await f.tick();
      assert.equal(f.db.pvp_game_schedules.length, 0);
      assert.equal(f.dms.length, 0);
    }
    delete process.env.PVP_SCHEDULER_ENABLED;
    const f = await scheduled();
    process.env.PVP_SCHEDULER_ENABLED = "false";
    f.now = Date.parse(at(5)) - 30 * MINUTE;
    await f.fast();
    assert.equal(f.dmsTo(HOME, REMINDER).length, 0);
    assert.equal((await f.view.buildGridView(f.ctx, f.row(), HOME)).enabled, false);
  } finally {
    delete process.env.PVP_SCHEDULER_ENABLED;
  }
});

test("36. the next season is eligible even at an earlier week index", async () => {
  const f = fixture();
  f.setPeriod(1, 2027);
  f.schedule.data = [f.game()];
  assert.equal(eligibility(f, f.week.apiPeriodKey, 2027, 1), true);
  await f.tick();
  assert.equal(f.row().season_year, 2027);
  assert.equal(f.dms.length, 2);
});

test("lifecycle extras: no window creates a closed row, and pruning keeps time zones", async () => {
  const none = fixture();
  none.week.deadline = new Date(Date.parse(START) + 30 * MINUTE).toISOString();
  await none.tick();
  assert.equal(none.row().status, "closed");
  assert.equal(none.row().close_reason, "no_window");
  assert.equal(none.dms.length, 0);

  const f = await scheduled();
  f.schedule.data[0].played = true;
  await f.fast();
  f.row().home_request_claimed_at = START;
  f.db.pvp_game_schedules.push({ ...f.row(), game_key: 999, season_year: 2024 });
  f.setPeriod(8);
  f.schedule.data = [];
  await f.tick();
  assert.equal(f.row().home_request_claimed_at, null);
  assert.equal(f.row(999), undefined);
  assert.equal(f.db.coach_timezones.length, 2);
});


const CHANGE = /^Time change for your /;

async function editable() {
  const f = fixture();
  await f.tick();
  assert.equal((await f.submit(HOME, [3, 5, 7, 26, 28], "America/New_York")).ok, true);
  assert.equal((await f.submit(AWAY, [3, 5, 7, 26, 28], "America/Los_Angeles")).ok, true);
  assert.equal(f.row().scheduled_at, at(3));
  assert.equal(f.row().backup_at, at(26));
  f.dms.length = 0;
  return f;
}
async function flush(f) {
  f.now += 2 * MINUTE;
  await f.fast();
}
function edit(f, who, indexes) {
  f.now += 1000;
  return f.submit(who, indexes, who === HOME ? "America/New_York" : "America/Los_Angeles");
}

test("46. removing the matched block before kickoff rematches and clears reminders", async () => {
  const f = await editable();
  Object.assign(f.row(), {
    home_reminder_sent_at: START, home_reminder_attempts: 1,
    away_reminder_claimed_at: START, away_reminder_attempts: 1,
  });
  assert.equal((await edit(f, HOME, [5, 7, 28])).ok, true);
  assert.equal(f.row().scheduled_at, at(5));
  assert.equal(f.row().backup_at, at(28));
  assert.equal(f.row().previous_scheduled_at, at(3));
  assert.equal(f.row().result_version, 2);
  assert.equal(f.row().reschedule_count, 1);
  assert.equal(f.row().notify_not_before, new Date(f.now + 2 * MINUTE).toISOString());
  for (const side of ["home", "away"]) {
    assert.equal(f.row()[side + "_reminder_sent_at"], null);
    assert.equal(f.row()[side + "_reminder_claimed_at"], null);
    assert.equal(f.row()[side + "_reminder_attempts"], 0);
  }

  const grid = await f.view.buildGridView(f.ctx, f.row(), HOME);
  assert.equal(grid.editable, true);
  assert.ok(grid.blocks.length > 0);
  assert.deepEqual(grid.selectedBlocks, [at(5), at(7), at(28)]);
});

test("47. an edit preserving primary and backup saves silently", async () => {
  const f = await editable();
  f.row().home_reminder_sent_at = START;
  assert.equal((await edit(f, HOME, [3, 7, 26])).ok, true);
  await flush(f);
  assert.equal(f.row().result_version, 1);
  assert.equal(f.row().reschedule_count, 0);
  assert.equal(f.row().home_reminder_sent_at, START);
  assert.equal(f.dms.length, 0);
  assert.equal(f.edits.length, 0);
  assert.equal(f.row().home_availability_mask, Number(f.load("lib/pvpScheduler/matching.ts").maskFromIndexes([3, 7, 26])));
});

test("48. several edits within the quiet period produce one final change DM per coach", async () => {
  const f = await editable();
  await edit(f, HOME, [5, 7, 26]);
  f.now += 30 * 1000;
  await edit(f, HOME, [7, 26, 28]);
  f.now += 30 * 1000;
  await edit(f, HOME, [5, 7, 28]);
  f.now += 119 * 1000;
  await f.fast();
  assert.equal(f.dms.length, 0);
  assert.equal(f.edits.length, 0);
  f.now += 1000;
  await Promise.all([f.fast(), f.tick()]);
  await f.fast();

  assert.equal(f.dmsTo(HOME, CHANGE).length, 1);
  assert.equal(f.dmsTo(AWAY, CHANGE).length, 1);
  assert.match(f.dmsTo(HOME, CHANGE)[0].content, /Rob updated their availability, so the new time is Wed 5 PM EST, replacing Wed 3 PM EST\./);
  assert.match(f.dmsTo(AWAY, CHANGE)[0].content, /the new time is Wed 2 PM PST, replacing Wed 12 PM PST\./);
  assert.equal(f.lobby.length, 1);
  assert.equal(f.edits.length, 1);
  assert.equal(f.edits[0].id, "lobby1");
  assert.match(f.edits[0].content, /^Updated: /);
  assert.deepEqual(f.edits[0].allowedMentions, { parse: [] });
  assert.equal(f.row().notified_version, f.row().result_version);
});

test("49. editing back to the announced time sends nothing", async () => {
  const f = await editable();
  await edit(f, HOME, [5, 26]);
  await edit(f, HOME, [3, 5, 26]);
  assert.equal(f.row().result_version, 3);
  await flush(f);
  assert.equal(f.dms.length, 0);
  assert.equal(f.edits.length, 0);
  assert.equal(f.lobby.length, 1);
  assert.equal(f.row().notified_version, f.row().result_version);
});

test("49b. quiet period suppression compares the durable announced columns after a restart", async () => {
  const f = await editable();
  assert.equal(f.row().announced_status, "scheduled");
  assert.equal(f.row().announced_scheduled_at, at(3));
  assert.equal(f.row().announced_backup_at, at(26));

  await edit(f, HOME, [5, 28]);
  await edit(f, AWAY, [3, 5, 7, 26, 28]);
  await edit(f, HOME, [3, 5, 26]);
  assert.equal(f.row().announced_scheduled_at, at(3));
  f.restart();
  await flush(f);
  assert.equal(f.dms.length, 0);
  assert.equal(f.edits.length, 0);
  assert.equal(f.row().notified_version, f.row().result_version);

  const g = await editable();
  await edit(g, HOME, [5, 28]);
  await edit(g, HOME, [3, 5, 26]);
  /* Stored announcement differs even though the row returned to its original time. */
  g.row().announced_scheduled_at = at(7);
  g.row().previous_scheduled_at = at(5);
  g.restart();
  await flush(g);
  assert.equal(g.dmsTo(HOME, CHANGE).length, 1);
  assert.match(g.dmsTo(HOME, CHANGE)[0].content, /Rob updated their availability, so the new time is Wed 3 PM EST, replacing Wed 7 PM EST/);
  assert.equal(g.row().announced_scheduled_at, at(3));
  assert.equal(g.row().announced_backup_at, at(26));
});

test("50. removing all overlap sends prefixed near misses and edits the lobby", async () => {
  const f = await editable();
  f.row().home_reminder_sent_at = START;
  f.row().away_reminder_sent_at = START;
  await edit(f, AWAY, [10, 12]);
  assert.equal(f.row().status, "no_overlap");
  assert.equal(f.row().scheduled_at, null);
  assert.equal(f.row().backup_at, null);
  assert.equal(f.row().previous_scheduled_at, at(3));
  assert.equal(f.row().home_reminder_sent_at, null);
  assert.equal(f.row().away_reminder_sent_at, null);
  assert.equal(f.dms.length, 0);
  await flush(f);
  await f.fast();
  for (const id of [HOME, AWAY]) {
    const dms = f.dmsTo(id);
    assert.equal(dms.length, 1);
    assert.match(dms[0].content, /^Al updated their availability and your old time no longer works\. No shared 1 hour block yet/);
    assert.match(dms[0].content, /You picked/);
  }
  assert.equal(f.dmsTo(COMMISSIONER).length, 1);
  assert.equal(f.lobby.length, 1);
  assert.equal(f.edits[0].content, "Week 6 PvP: Al (Alabama) at Rob (Ohio State) is being rescheduled.");
  assert.deepEqual(f.edits[0].allowedMentions, { parse: [] });

  f.now = Date.parse(at(3)) - 60 * MINUTE;
  await f.fast();
  assert.equal(f.dms.filter((d) => REMINDER.test(d.content)).length, 0);

  await edit(f, HOME, [10]);
  await flush(f);
  assert.equal(f.row().status, "scheduled");
  assert.equal(f.dmsTo(HOME, /^Your Week 6 .* is set for/).length, 1);
  assert.match(f.edits.at(-1).content, /^Updated: Week 6 PvP:/);
  assert.equal(f.lobby.length, 1);
});

test("51. edits are accepted before kickoff and rejected at or after it", async () => {
  const f = await editable();
  f.now = Date.parse(at(3)) - 1001;
  assert.equal((await edit(f, HOME, [3, 5, 26])).ok, true);
  f.now = Date.parse(at(3));
  assert.equal((await f.submit(HOME, [5])).status, 409);
  f.now += 1;
  assert.equal((await f.submit(AWAY, [5])).status, 409);
  const grid = await f.view.buildGridView(f.ctx, f.row(), HOME);
  assert.equal(grid.editable, false);
  assert.deepEqual(grid.blocks, []);
});

test("52. rescheduling rearms a reminder that was already sent", async () => {
  const f = await editable();
  f.now = Date.parse(at(3)) - 60 * MINUTE;
  await f.fast();
  assert.equal(f.dmsTo(HOME, REMINDER).length, 1);
  assert.equal(f.dmsTo(AWAY, REMINDER).length, 1);

  const stale = structuredClone(await f.ctx.store.get(1001));
  await edit(f, HOME, [5, 28]);
  await flush(f);
  assert.equal(await f.ctx.store.claimDelivery(stale, "home", "reminder", f.now), null);

  f.now = Date.parse(at(5)) - 60 * MINUTE;
  await f.fast();
  await f.fast();
  assert.equal(f.dmsTo(HOME, REMINDER).length, 2);
  assert.equal(f.dmsTo(AWAY, REMINDER).length, 2);
  assert.match(f.dmsTo(HOME, REMINDER)[1].content, /Wed 5 PM EST/);
});

test("53. a failed lobby edit posts and stores a new silent line", async () => {
  const f = await editable();
  const original = f.client.channels.fetch;
  f.client.channels.fetch = async () => {
    const channel = await original();
    channel.messages.edit = async () => { throw discordError(10008); };
    return channel;
  };
  f.restart();
  await edit(f, HOME, [5, 28]);
  await flush(f);
  assert.equal(f.lobby.length, 2);
  assert.equal(f.row().lobby_message_id, "lobby2");
  assert.equal(f.lobby[1].flags, 4096);
  assert.deepEqual(f.lobby[1].allowedMentions, { parse: [] });
  assert.match(f.lobby[1].content, /^Updated: /);
});

test("54. concurrent edits from both coaches preserve both masks and a consistent time", async () => {
  const f = await editable();
  const results = await Promise.all([
    f.submit(HOME, [5, 7, 28]),
    f.submit(AWAY, [3, 7, 26]),
  ]);
  assert.deepEqual(results.map((r) => r.ok), [true, true]);
  const m = f.load("lib/pvpScheduler/matching.ts");
  assert.deepEqual(m.indexesFromMask(BigInt(f.row().home_availability_mask)), [5, 7, 28]);
  assert.deepEqual(m.indexesFromMask(BigInt(f.row().away_availability_mask)), [3, 7, 26]);
  assert.equal(f.row().scheduled_at, at(7));
  assert.equal(f.row().backup_at, null);

  const g = await editable();
  const original = g.ctx.store.compareAndSet;
  let calls = 0;
  g.ctx.store.compareAndSet = async (...args) => {
    calls++;
    g.row().updated_at = new Date(Date.parse(g.row().updated_at) + 1).toISOString();
    return original(...args);
  };
  const conflict = await g.submit(HOME, [5]);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.error, "Please try again.");
  assert.equal(calls, 2);
  assert.equal(g.row().scheduled_at, at(3));
});

test("55. watch and schedule badges read the new time directly from the row", async () => {
  const f = await editable();
  const before = await f.view.loadPvpScheduleBadges([1001], HOME, f.ctx);
  assert.equal(before.badges["1001"].scheduledAt, at(3));
  await edit(f, HOME, [5, 28]);
  const after = await f.view.loadPvpScheduleBadges([1001], HOME, f.ctx);
  assert.equal(after.badges["1001"].scheduledAt, at(5));
  assert.equal(after.badges["1001"].backupAt, at(28));
  const panel = f.view.commissionerGame(f.row(), f.week.apiPeriodKey);
  assert.equal(panel.rescheduleCount, 1);
  assert.equal(panel.previousScheduledAt, at(3));
  const root = new URL("../", import.meta.url);
  for (const page of ["app/watch/page.tsx", "app/watch/[game]/page.tsx", "app/schedule/page.tsx"]) {
    const text = readFileSync(new URL(page, root), "utf8");
    assert.match(text, /await loadPvpScheduleBadges\(/, page);
    assert.match(text, /export const dynamic = "force-dynamic"/, page);
  }
  await edit(f, HOME, []);
  const cleared = await f.view.loadPvpScheduleBadges([1001], HOME, f.ctx);
  assert.equal(cleared.badges["1001"].status, "no_overlap");
  assert.equal(cleared.badges["1001"].scheduledAt, null);
});

test("56. all rescheduling copy is free of disallowed dashes", async () => {
  const f = await editable();
  const m = f.load("lib/pvpScheduler/messages.ts");
  const { hasDisallowedDash } = f.load("lib/text/noDashes.ts");
  const row = { ...f.row(), reschedule_count: 6 };
  const output = [
    m.timeChangeMessage(row, "home", "America/New_York", "Al", at(2)).content,
    m.timeChangeMessage({ ...row, backup_at: null }, "away", "Asia/Kolkata", "Rob", at(2)).content,
    m.reschedulingLobbyMessage(row),
    m.commissionerRescheduleMessage(row, "America/New_York", "https://example.com"),
    f.service.KICKOFF_LOCKED_MESSAGE,
  ];
  await edit(f, AWAY, []);
  await flush(f);
  output.push(...f.dms.map((d) => d.content), ...f.edits.map((e) => e.content));
  for (const text of output) assert.equal(hasDisallowedDash(text), false, text);
});

test("56b. commissioners are alerted once for each announced change from the sixth reschedule", async () => {
  const f = await editable();
  for (let i = 1; i <= 6; i++) {
    await edit(f, HOME, i % 2 === 1 ? [5, 26] : [3, 26]);
    await flush(f);
    assert.equal(f.dmsTo(COMMISSIONER).length, i < 6 ? 0 : 1);
  }
  assert.equal(f.row().reschedule_count, 6);
  await f.fast();
  assert.equal(f.dmsTo(COMMISSIONER).length, 1);
  assert.equal((await edit(f, HOME, [7, 26])).ok, true);
});

test("56c. an edit made while a notification is sending announces the newer time afterwards", async () => {
  const f = await editable();
  await edit(f, HOME, [5, 26]);
  const original = f.ctx.discord.sendDm;
  let changed = false;
  f.ctx.discord.sendDm = async (id, message) => {
    await original(id, message);
    if (!changed && CHANGE.test(message.content)) {
      changed = true;
      await edit(f, AWAY, [7, 26]);
    }
  };
  await flush(f);
  f.ctx.discord.sendDm = original;
  await flush(f);
  assert.equal(f.row().scheduled_at, at(26));
  assert.equal(f.row().notified_version, f.row().result_version);
  assert.match(f.dmsTo(AWAY, CHANGE).at(-1).content, /Thu 11 AM PST/);
  assert.match(f.edits.at(-1).content, /Thu 2 PM EST/);
});

test("57. restarting mid delivery sends no duplicate DMs and finishes the remaining steps", async () => {
  const f = fixture();
  await f.tick();
  await f.submit(HOME, [5, 28], "America/New_York");

  const original = f.ctx.store.updateNotification;
  let crashed = false;
  f.ctx.store.updateNotification = async (claimed, patch, nowIso, version) => {
    const result = await original(claimed, patch, nowIso, version);
    if (!crashed && patch.home_result_notified_version !== undefined) {
      crashed = true;
      throw new Error("simulated process crash");
    }
    return result;
  };
  await f.submit(AWAY, [5, 28], "America/Los_Angeles");
  assert.equal(crashed, true);
  assert.equal(f.row().home_result_notified_version, 1);
  assert.equal(f.row().away_result_notified_version, 0);
  assert.equal(f.row().notified_version, 0);
  assert.equal(f.lobby.length, 0);

  f.restart();
  await f.fast();
  assert.equal(f.dms.filter((d) => /is set for/.test(d.content)).length, 2);
  assert.equal(f.lobby.length, 1);
  assert.equal(f.row().away_result_notified_version, 1);
  assert.equal(f.row().notified_version, 1);
  assert.equal(f.row().announced_scheduled_at, at(5));
  f.restart();
  await f.tick();
  await f.fast();
  assert.equal(f.dmsTo(HOME, /is set for/).length, 1);
  assert.equal(f.dmsTo(AWAY, /is set for/).length, 1);
  assert.equal(f.lobby.length, 1);

  /* A crash that leaves the notification claim in place recovers after ten minutes. */
  f.dms.length = 0;
  assert.equal((await edit(f, HOME, [28])).ok, true);
  assert.equal(f.row().last_editor_discord_user_id, HOME);
  f.now += 2 * MINUTE;
  const claimTime = new Date(f.now).toISOString();
  f.dmErrors.set(AWAY, [new Error("temporary")]);
  await f.fast();
  assert.equal(f.dmsTo(HOME, CHANGE).length, 1);
  assert.equal(f.dmsTo(AWAY, CHANGE).length, 0);
  f.row().notify_claimed_at = claimTime;
  f.restart();
  await f.fast();
  assert.equal(f.dmsTo(AWAY, CHANGE).length, 0);
  f.now += 11 * MINUTE;
  await f.fast();
  assert.equal(f.dmsTo(HOME, CHANGE).length, 1);
  assert.equal(f.dmsTo(AWAY, CHANGE).length, 1);
  assert.match(f.dmsTo(AWAY, CHANGE)[0].content, /Rob updated their availability/);
  assert.equal(f.row().notified_version, f.row().result_version);
  assert.equal(f.row().announced_scheduled_at, at(28));
});

test("58. overall notification waits until both sides and the lobby step are done", async () => {
  const f = fixture();
  await f.tick();
  await f.submit(HOME, [5]);
  f.lobbyErrors = 1;
  await f.submit(AWAY, [5]);
  assert.equal(f.row().home_result_notified_version, 1);
  assert.equal(f.row().away_result_notified_version, 1);
  assert.equal(f.row().notified_version, 0);
  assert.equal(f.row().announced_status, null);
  f.restart();
  await f.fast();
  assert.equal(f.row().notified_version, 1);
  assert.equal(f.row().announced_status, "scheduled");
  assert.equal(f.lobby.length, 1);
  assert.equal(f.dms.filter((d) => /is set for/.test(d.content)).length, 2);

  const g = fixture();
  await g.tick();
  g.dmErrors.set(HOME, [discordError(50007)]);
  await g.submit(HOME, [5]);
  await g.submit(AWAY, [5]);
  assert.equal(g.row().home_result_notified_version, 0);
  assert.equal(g.row().away_result_notified_version, 1);
  assert.equal(g.row().notified_version, 1);
  g.restart();
  await g.fast();
  assert.equal(g.view.commissionerGame(g.row(), g.week.apiPeriodKey).home.resultFailed, true);
  assert.equal(g.lobby.length, 1);
});

test("59. permanent reminder failures set reminder flags and clear when the game is rescheduled", async () => {
  const f = await editable();
  f.now = Date.parse(at(3)) - 60 * MINUTE;
  f.dmErrors.set(HOME, [discordError(50007)]);
  f.dmErrors.set(AWAY, Array.from({ length: 8 }, () => new Error("temporary")));
  for (let i = 0; i < 7; i++) {
    await f.fast();
    f.restart();
  }
  assert.equal(f.row().home_reminder_failed, true);
  assert.equal(f.row().home_reminder_attempts, 1);
  assert.equal(f.row().home_reminder_sent_at, null);
  assert.equal(f.row().home_reminder_claimed_at, null);
  assert.equal(f.row().away_reminder_failed, false);
  assert.equal(f.row().away_reminder_attempts, 5);
  const panel = f.view.commissionerGame(f.row(), f.week.apiPeriodKey);
  assert.equal(panel.home.reminderDelivery, "failed");
  assert.equal(panel.away.reminderDelivery, "failed");
  assert.equal(await f.ctx.store.claimDelivery(await f.ctx.store.get(1001), "home", "reminder", f.now), null);

  f.dmErrors.delete(AWAY);
  assert.equal((await edit(f, HOME, [5, 28])).ok, true);
  assert.equal(f.row().home_reminder_failed, false);
  assert.equal(f.row().away_reminder_failed, false);
  await flush(f);
  f.now = Date.parse(at(5)) - 60 * MINUTE;
  await f.fast();
  assert.equal(f.dmsTo(HOME, REMINDER).length, 1);
  assert.equal(f.dmsTo(AWAY, REMINDER).length, 1);

  f.row().home_reminder_failed = true;
  assert.equal((await f.service.resetSchedule(f.ctx, 1001, false)).ok, true);
  assert.equal(f.row().home_reminder_failed, false);
  assert.equal(f.row().announced_status, null);
  assert.equal(f.row().last_editor_discord_user_id, null);
});


test("60. transient result DM failures stop after five attempts across restarts", async () => {
  const f = fixture();
  await f.tick();
  await f.submit(HOME, [3, 5, 26]);
  f.dmErrors.set(HOME, Array.from({ length: 8 }, () => new Error("temporary")));
  await f.submit(AWAY, [3, 5, 26]);

  let panel = f.view.commissionerGame(f.row(), f.week.apiPeriodKey);
  assert.equal(panel.home.resultDelivery, "retrying");
  assert.equal(panel.home.resultAttempts, 1);
  assert.equal(panel.away.resultDelivery, "delivered");
  assert.equal(f.row().notified_version, 0);

  for (let attempt = 2; attempt <= 5; attempt++) {
    f.restart();
    await f.fast();
    assert.equal(f.row().home_result_attempts, attempt);
  }
  assert.equal(f.row().home_result_failed, true);
  assert.equal(f.row().home_result_notified_version, 0);
  assert.equal(f.row().notified_version, f.row().result_version);
  panel = f.view.commissionerGame(f.row(), f.week.apiPeriodKey);
  assert.equal(panel.home.resultDelivery, "failed");

  f.dmErrors.delete(HOME);
  await f.fast();
  assert.equal(f.dmsTo(HOME, /is set for/).length, 0);
  assert.equal(f.row().home_result_attempts, 5);

  /* An edit that keeps the same result preserves the counters. */
  assert.equal((await edit(f, HOME, [3, 26])).ok, true);
  assert.equal(f.row().result_version, 1);
  assert.equal(f.row().home_result_failed, true);

  /* A new result version starts both coaches with fresh counters. */
  assert.equal((await edit(f, HOME, [5, 26])).ok, true);
  assert.equal(f.row().result_version, 2);
  assert.equal(f.row().home_result_attempts, 0);
  assert.equal(f.row().away_result_attempts, 0);
  assert.equal(f.row().home_result_failed, false);
  assert.equal(f.row().away_result_failed, false);
  await flush(f);
  assert.equal(f.dmsTo(HOME, CHANGE).length, 1);
  assert.equal(f.row().home_result_attempts, 1);
  assert.equal(f.row().notified_version, 2);
});

test("61. Discord 50007 permanently fails a result DM without blocking completion", async () => {
  const f = fixture();
  await f.tick();
  await f.submit(HOME, [3, 5]);
  f.dmErrors.set(HOME, [discordError(50007)]);
  f.lobbyErrors = 1;
  await f.submit(AWAY, [3, 5]);

  assert.equal(f.row().home_result_failed, true);
  assert.equal(f.row().home_result_attempts, 1);
  assert.equal(f.row().notified_version, 0); /* lobby still pending */
  const panel = f.view.commissionerGame(f.row(), f.week.apiPeriodKey);
  assert.equal(panel.home.resultDelivery, "failed");
  assert.equal(panel.away.resultDelivery, "delivered");

  f.restart();
  await f.fast();
  await f.fast();
  assert.equal(f.row().home_result_attempts, 1);
  assert.equal(f.dmsTo(HOME, /is set for/).length, 0);
  assert.equal(f.row().notified_version, 1);

  assert.equal((await edit(f, HOME, [5])).ok, true);
  assert.equal(f.row().home_result_failed, false);
  assert.equal(f.row().home_result_attempts, 0);
});

test("62. Commissioner alerts are attempted once per result version even when delivery fails", async () => {
  const f = fixture();
  await f.tick();
  const second = "777777777777777777";
  const original = f.ctx.discord.listCommissioners;
  let lookups = 0;
  f.ctx.discord.listCommissioners = async () => {
    lookups++;
    return [...(await original()), second];
  };
  const attempted = [];
  const send = f.ctx.discord.sendDm;
  f.ctx.discord.sendDm = async (id, message) => {
    if (id === COMMISSIONER || id === second) {
      attempted.push(id);
      if (id === COMMISSIONER) throw new Error("temporary");
    }
    return send(id, message);
  };

  await f.submit(HOME, [2]);
  await f.submit(AWAY, [4]);
  assert.equal(f.row().status, "no_overlap");
  assert.deepEqual(attempted, [COMMISSIONER, second]);
  assert.equal(f.row().commissioner_alert_version, 1);
  assert.equal(f.row().notified_version, 1);

  await f.fast();
  await f.tick();
  assert.equal(lookups, 1);
  assert.deepEqual(attempted, [COMMISSIONER, second]);

  /* A new version gets one attempt; a failed role lookup is also final. */
  f.ctx.discord.listCommissioners = async () => {
    lookups++;
    throw new Error("lookup failed");
  };
  await f.submit(AWAY, [8]);
  assert.equal(f.row().result_version, 2);
  assert.equal(f.row().commissioner_alert_version, 2);
  assert.equal(f.row().notified_version, 2);
  f.restart();
  await f.fast();
  assert.equal(lookups, 2);
  assert.equal(f.dmsTo(COMMISSIONER).length, 0);

  /* Frequent reschedule alerts are one shot as well. */
  const g = await editable();
  g.row().reschedule_count = 5;
  g.dmErrors.set(COMMISSIONER, [new Error("temporary")]);
  await edit(g, HOME, [5, 26]);
  await flush(g);
  assert.equal(g.row().commissioner_alert_version, g.row().result_version);
  assert.equal(g.row().notified_version, g.row().result_version);
  g.restart();
  await g.fast();
  assert.equal(g.dmsTo(COMMISSIONER).length, 0);
});

test("63. a reminder claimed before a reschedule is skipped and its claim released", async () => {
  const f = await editable();
  f.now = Date.parse(at(3)) - 60 * MINUTE;
  const original = f.ctx.store.getTimeZones;
  let moved = false;
  f.ctx.store.getTimeZones = async (ids) => {
    if (!moved) {
      moved = true;
      assert.ok(f.row().home_reminder_claimed_at || f.row().away_reminder_claimed_at);
      assert.equal((await edit(f, HOME, [5, 28])).ok, true);
      assert.equal(f.row().scheduled_at, at(5));
    }
    return original(ids);
  };
  await f.fast();
  assert.equal(moved, true);
  assert.equal(f.dms.filter((d) => REMINDER.test(d.content)).length, 0);
  for (const side of ["home", "away"]) {
    assert.equal(f.row()[side + "_reminder_claimed_at"], null);
    assert.equal(f.row()[side + "_reminder_sent_at"], null);
  }

  f.ctx.store.getTimeZones = original;
  f.now = Date.parse(at(5)) - 60 * MINUTE;
  await f.fast();
  assert.equal(f.dmsTo(HOME, REMINDER).length, 1);
  assert.equal(f.dmsTo(AWAY, REMINDER).length, 1);
  assert.match(f.dmsTo(HOME, REMINDER)[0].content, /Wed 5 PM EST/);
});

test("64. a lobby edit failure posts a new line only for 10008 or 10003", async () => {
  for (const failure of [new Error("temporary"), discordError(50013)]) {
    const f = await editable();
    const original = f.client.channels.fetch;
    let fail = true;
    f.client.channels.fetch = async () => {
      const channel = await original();
      const editMessage = channel.messages.edit;
      channel.messages.edit = async (id, payload) => {
        if (fail) throw failure;
        return editMessage(id, payload);
      };
      return channel;
    };
    f.restart();
    await edit(f, HOME, [5, 28]);
    await flush(f);
    assert.equal(f.lobby.length, 1);
    assert.equal(f.row().lobby_message_id, "lobby1");
    assert.ok(f.row().notified_version < f.row().result_version);

    fail = false;
    await f.fast();
    assert.equal(f.lobby.length, 1);
    assert.equal(f.edits.length, 1);
    assert.equal(f.row().notified_version, f.row().result_version);
  }

  const missing = await editable();
  const original = missing.client.channels.fetch;
  missing.client.channels.fetch = async () => {
    const channel = await original();
    channel.messages.edit = async () => { throw discordError(10003); };
    return channel;
  };
  missing.restart();
  await edit(missing, HOME, [5, 28]);
  await flush(missing);
  assert.equal(missing.lobby.length, 2);
  assert.equal(missing.row().lobby_message_id, "lobby2");
  assert.equal(missing.lobby[1].flags, 4096);
});
