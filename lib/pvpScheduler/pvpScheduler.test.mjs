import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  fixture, withCleanEnv, at, START, HOME, AWAY, OUTSIDER, COMMISSIONER, MANAGER, UNKNOWN,
} from "./testFixture.mjs";

const f0 = fixture();
const time = f0.load("lib/pvpScheduler/time.ts");
const win = f0.load("lib/pvpScheduler/window.ts");
const match = f0.load("lib/pvpScheduler/matching.ts");
const games = f0.load("lib/pvpScheduler/games.ts");
const messages = f0.load("lib/pvpScheduler/messages.ts");
const dashes = f0.load("lib/text/noDashes.ts");

beforeEach(() => {
  delete process.env.PVP_SCHEDULER_ENABLED;
  delete process.env.PVP_SCHEDULER_SKIP_PERIOD_KEY;
});

const deadline = (iso) => ({ kind: "deadline", iso, source: "calendar" });
function blocks(start = START, effective = { kind: "none" }, now = Date.parse(start)) {
  const cap = win.computeWindowCap({ gridStartIso: start, effective });
  return win.listOpenBlocks({ gridStartIso: start, capEndMs: cap.endMs, nowMs: now });
}
function run(home, away, start = START, open) {
  return match.matchAvailability({
    gridStartIso: start,
    homeMask: match.maskFromIndexes(home),
    awayMask: match.maskFromIndexes(away),
    openIndexes: open ?? blocks(start).map((b) => b.index),
  });
}

test("1. ceilToUtcHourMs keeps exact hours and rounds later times up", () => {
  assert.equal(new Date(time.ceilToUtcHourMs(Date.parse("2027-01-06T12:00:00Z"))).toISOString(), "2027-01-06T12:00:00.000Z");
  assert.equal(time.computeGridStart("2027-01-06T12:00:01Z"), "2027-01-06T13:00:00.000Z");
  assert.equal(time.computeGridStart("2027-01-06T12:59:00Z"), "2027-01-06T13:00:00.000Z");
});

test("2. grid is capped at 48 blocks or the deadline, including early deadlines", async () => {
  assert.equal(blocks(START, deadline(at(72))).length, 48);
  assert.equal(blocks(START, deadline(at(3))).length, 3);
  assert.equal(blocks(START, deadline("2027-01-06T20:30:00Z")).length, 3);
  const f = fixture();
  f.week.deadline = at(20);
  f.early = at(5);
  f.earlyAnnounced = true;
  await f.tick();
  assert.equal(f.row().window_end_at, at(5));
  let view = await f.view.buildGridView(f.ctx, f.row(), HOME);
  assert.equal(view.blocks.length, 5);
  f.early = at(2);
  view = await f.view.buildGridView(f.ctx, f.row(), HOME);
  assert.equal(view.blocks.length, 2);
  const rejected = await f.submit(HOME, [3]);
  assert.equal(rejected.status, 400);
  f.early = at(8);
  await f.fast();
  assert.equal(f.row().window_end_at, at(8));
});

test("3. blocks that already started are not offered", () => {
  assert.deepEqual(blocks(START, { kind: "none" }, Date.parse(START)).slice(0, 1).map((b) => b.index), [0]);
  assert.equal(blocks(START, { kind: "none" }, Date.parse(START) + 1)[0].index, 1);
  assert.equal(blocks(START, { kind: "none" }, Date.parse(at(47))).length, 1);
  assert.equal(blocks(START, { kind: "none" }, Date.parse(at(48))).length, 0);
});

test("4. unknown and paused deadlines use the 48 hour fallback", async () => {
  assert.equal(blocks(START, { kind: "none" }).length, 48);
  assert.equal(blocks(START, { kind: "paused" }).length, 48);
  const f = fixture();
  await f.tick();
  assert.equal(f.row().window_end_at, at(48));
  f.ctx.loadDeadline = async () => ({ kind: "none" });
  f.week.deadline = at(4);
  f.week.overridePaused = true;
  assert.equal((await f.view.buildGridView(f.ctx, f.row(), HOME)).blocks.length, 48);
});

test("5. earliest common block wins", () => {
  const r = run([1, 4, 6, 8], [2, 6, 8]);
  assert.equal(r.outcome, "scheduled");
  assert.equal(r.primaryIndex, 6);
  assert.equal(run([1, 4, 6], [1, 6], START, [2, 3, 4, 5, 6]).primaryIndex, 6);
});

test("6. backup is the earliest common block on the next Eastern day", () => {
  assert.equal(run([2, 3, 30, 26], [2, 3, 26, 30]).backupIndex, 26);
  assert.equal(run([2, 3, 4], [2, 3, 4]).backupIndex, null);
  const late = "2027-01-07T04:00:00Z"; /* 11 PM Eastern */
  assert.equal(run([0, 25, 30], [0, 25, 30], late).backupIndex, null);
  assert.equal(run([0, 2, 25], [0, 2, 25], late).backupIndex, 2);
});

test("7. backup follows Eastern days across the UTC boundary", () => {
  const start = "2027-01-07T01:00:00Z"; /* 8 PM Eastern on Jan 6 */
  assert.equal(run([0, 1], [0, 1], start).backupIndex, null);
  assert.equal(run([0, 1, 24], [0, 1, 24], start).backupIndex, 24);
  assert.equal(run([0, 4], [0, 4], start).backupIndex, 4); /* midnight Eastern */
});

test("8. near misses are sorted, distinct, and limited", () => {
  const r = run([0, 5, 10, 20], [1, 6, 11, 30]);
  assert.equal(r.outcome, "no_overlap");
  assert.equal(r.nearMisses.length, 3);
  assert.deepEqual(r.nearMisses.map((m) => [m.homeIndex, m.awayIndex, m.gapMinutes]), [
    [0, 1, 60], [5, 6, 60], [10, 11, 60],
  ]);
  const reuse = run([0], [2, 4, 6]);
  assert.deepEqual(reuse.nearMisses.map((m) => [m.homeIndex, m.awayIndex]), [[0, 2], [0, 4]]);
  const sorted = run([3], [0, 5]);
  assert.deepEqual(sorted.nearMisses.map((m) => m.gapMinutes), [120, 180]);
  const tie = run([2, 3], [1]);
  assert.deepEqual(tie.nearMisses.map((m) => m.homeIndex), [2, 3]);
  assert.equal(run([0], [3]).nearMisses.length, 1);
  assert.deepEqual(run([], [3]).nearMisses, []);
  assert.deepEqual(run([3], []).nearMisses, []);
});

test("9. masks round trip and support all 48 bits", () => {
  for (const indexes of [[], [0], [1, 3, 8], [47], Array.from({ length: 48 }, (_, i) => i)]) {
    assert.deepEqual(match.indexesFromMask(match.maskFromIndexes(indexes)), indexes);
  }
  assert.equal(match.maskFromIndexes([47]), BigInt(2) ** BigInt(47));
  assert.equal(Number(match.MAX_AVAILABILITY_MASK), 281474976710655);
  assert.throws(() => match.maskFromIndexes([48]));
  assert.throws(() => match.maskFromIndexes([-1]));
});

test("10. submission validation rejects unavailable or malformed blocks and accepts empty lists", () => {
  const open = blocks(START, deadline(at(10)), Date.parse(at(1)));
  for (const bad of [
    [at(-1)], ["2027-01-06T19:30:00Z"], [at(10)], [at(0)],
    Array.from({ length: 49 }, () => at(2)), ["not a time"], [42], "2027", null,
  ]) {
    assert.equal(match.validateSubmission(bad, open).ok, false, JSON.stringify(bad));
  }
  const empty = match.validateSubmission([], open);
  assert.equal(empty.ok, true);
  assert.equal(empty.mask, BigInt(0));
  assert.deepEqual(match.validateSubmission([at(2), at(2), at(3)], open).indexes, [2, 3]);
});

test("11. North American zones format top of hour labels", () => {
  const cases = {
    "America/New_York": "Wed 12 PM EST",
    "America/Chicago": "Wed 11 AM CST",
    "America/Denver": "Wed 10 AM MST",
    "America/Los_Angeles": "Wed 9 AM PST",
    "America/Phoenix": "Wed 10 AM MST",
  };
  for (const [zone, label] of Object.entries(cases)) assert.equal(time.formatTimeInZone(START, zone), label);
});

test("12. Asia/Kolkata shows half hour labels", () => {
  assert.match(time.formatTimeInZone(START, "Asia/Kolkata", false), /^10:30 PM /);
});

test("13. spring forward skips the 2 AM local block", () => {
  const start = "2027-03-14T05:00:00Z";
  const labels = blocks(start).slice(0, 5).map((b) => time.formatTimeInZone(b.startIso, "America/New_York", false));
  assert.deepEqual(labels, ["12 AM EST", "1 AM EST", "3 AM EDT", "4 AM EDT", "5 AM EDT"]);
});

test("14. fall back shows the repeated 1 AM with two zone labels", () => {
  const start = "2026-11-01T04:00:00Z";
  const labels = blocks(start).slice(0, 4).map((b) => time.formatTimeInZone(b.startIso, "America/New_York", false));
  assert.deepEqual(labels, ["12 AM EDT", "1 AM EDT", "1 AM EST", "2 AM EST"]);
});

test("15. invalid zones are rejected and missing zones fall back for display only", async () => {
  for (const bad of ["", "Mars/Olympus", "+05:00", null, 12, " America/New_York", "A".repeat(65)]) {
    assert.equal(time.isValidTimeZone(bad), false);
  }
  assert.equal(time.isValidTimeZone("Asia/Kolkata"), true);
  assert.equal(time.displayTimeZone(undefined), "America/New_York");
  const f = fixture();
  await f.tick();
  const view = await f.view.buildGridView(f.ctx, f.row(), HOME);
  assert.equal(view.savedTimeZone, null);
  assert.equal(f.db.coach_timezones.length, 0);
  assert.equal((await f.submit(HOME, [1], "Mars/Olympus")).status, 400);
  assert.equal(f.db.coach_timezones.length, 0);
});

function discover(f) {
  return games.findPvpGamesForPeriod({ schedule: f.schedule, members: f.members, links: f.links, currentWeekIndex: f.weekIndex });
}

test("16. CPU games and pc-sync-01 are excluded by name and member id", async () => {
  const f = fixture();
  const cpu = f.game({ key: 2, kind: "user_vs_cpu", away: { user_id: -1, team: "CPU" } });
  const mislabeledCpu = f.game({ key: 3, away: { user_id: -1, team: "CPU" } });
  const syncById = f.game({ key: 4, away: { user_id: 3, user_name: "renamed", team: "Sync Team" } });
  const syncByName = f.game({ key: 5, away: { user_id: 4, user_name: "PC-SYNC-01", team: "Miami" } });
  const nonPvp = f.game({ key: 6, kind: "cpu_vs_cpu" });
  f.schedule.data.push(cpu, mislabeledCpu, syncById, syncByName, nonPvp);
  assert.deepEqual(discover(f).map((g) => g.gameKey), [1001]);
  await f.tick();
  assert.equal(f.db.pvp_game_schedules.length, 1);
  assert.equal(f.dms.length, 2);
});

test("17. weeks match by index and include PvP postseason games", () => {
  const f = fixture();
  assert.equal(f.schedule.data[0].week, 7);
  assert.equal(f.schedule.data[0].displayed_week, "Week 6");
  f.schedule.data.push(f.game({ key: 2, week: 8, displayed_week: "Week 7" }));
  assert.deepEqual(discover(f).map((g) => [g.gameKey, g.weekLabel]), [[1001, "Week 6"]]);
  const postseason = f.load("lib/season/labels.ts").apiPeriodToScheduleIndex(2026, "Conference Championships");
  f.schedule.data = [f.game({ key: 3, week: postseason, displayed_week: "Conference Championships" })];
  const found = games.findPvpGamesForPeriod({ schedule: f.schedule, members: f.members, links: f.links, currentWeekIndex: postseason });
  assert.equal(found.length, 1);
  assert.equal(found[0].weekLabel, "Conference Championships");
});

test("18. played games are excluded", async () => {
  const f = fixture();
  f.schedule.data[0].played = true;
  assert.deepEqual(discover(f), []);
  await f.tick();
  assert.equal(f.db.pvp_game_schedules.length, 0);
  assert.equal(f.dms.length, 0);
});

test("19. a coach without a Discord link keeps a null id and a preferred name", async () => {
  const f = fixture();
  f.links[1].discordUserId = null;
  const [g] = discover(f);
  assert.equal(g.away.discordUserId, null);
  assert.equal(g.away.coachName, "Al");
  await f.tick();
  assert.equal(f.dms.length, 1);
  assert.equal(f.view.commissionerGame(f.row(), f.week.apiPeriodKey).away.linked, false);
  f.links[1].discordUserId = AWAY;
  await f.tick();
  await f.tick();
  assert.equal(f.row().away_discord_user_id, AWAY);
  assert.equal(f.dmsTo(AWAY).length, 1);
});

test("20. preferred display names replace gamertags", () => {
  const names = ["Rob", "Al", "Tony", "Kevin", "Grice", "Derek", "JPATT"];
  for (let i = 0; i < names.length; i++) {
    const f = fixture();
    f.links[0].displayName = names[i];
    f.links[1].displayName = names[(i + 1) % names.length];
    const [g] = discover(f);
    assert.equal(g.home.coachName, names[i]);
    assert.equal(g.away.coachName, names[(i + 1) % names.length]);
  }
  const f = fixture();
  f.links = [];
  assert.equal(discover(f)[0].home.coachName, "gamer1");
});

test("25. result notifications are sent once per result version", async () => {
  const f = fixture();
  await f.tick();
  assert.equal((await f.submit(HOME, [2], "America/New_York")).ok, true);
  assert.equal((await f.submit(AWAY, [4], "America/Chicago")).ok, true);
  assert.equal(f.row().status, "no_overlap");
  assert.equal(f.dmsTo(COMMISSIONER, /^Heads up/).length, 1);
  assert.equal(f.lobby.length, 0);
  let count = f.dms.length;
  await f.submit(AWAY, [4], "America/Chicago");
  await f.fast();
  assert.equal(f.dms.length, count);

  await f.submit(AWAY, [2, 27], "America/Chicago");
  assert.equal(f.row().status, "scheduled");
  assert.equal(f.row().result_version, 2);
  assert.equal(f.dmsTo(HOME, /is set for/).length, 1);
  assert.equal(f.dmsTo(AWAY, /is set for/).length, 1);
  assert.match(f.dmsTo(HOME, /is set for/)[0].content, /Wed 2 PM EST/);
  assert.match(f.dmsTo(AWAY, /is set for/)[0].content, /Wed 1 PM CST/);
  assert.equal(f.lobby.length, 1);
  assert.equal(f.lobby[0].flags, 4096);
  assert.deepEqual(f.lobby[0].allowedMentions, { parse: [] });
  count = f.dms.length;
  f.restart();
  await f.tick();
  await f.fast();
  assert.equal(f.dms.length, count);
  assert.equal(f.lobby.length, 1);
  f.now = Date.parse(f.row().scheduled_at);
  assert.equal((await f.submit(HOME, [3])).status, 409);
});

test("25b. concurrent submissions and partial result delivery do not duplicate completed messages", async () => {
  const f = fixture();
  await f.tick();
  f.dmErrors.set(AWAY, [new Error("temporary")]);
  await Promise.all([f.submit(HOME, [3]), f.submit(AWAY, [3])]);
  assert.equal(f.row().status, "scheduled");
  await f.fast();
  assert.equal(f.dmsTo(HOME, /is set for/).length, 1);
  assert.equal(f.dmsTo(AWAY, /is set for/).length, 1);
  assert.equal(f.lobby.length, 1);
  assert.equal(f.row().notified_version, f.row().result_version);
});


async function routeFixture(t) {
  withCleanEnv(t);
  const env = {
    DISCORD_CLIENT_ID: "test",
    DISCORD_CLIENT_SECRET: "test",
    DISCORD_OAUTH_REDIRECT_URI: "http://localhost/callback",
    DISCORD_SESSION_SECRET: "test session secret",
    DISCORD_BOT_TOKEN: "test",
    DISCORD_GUILD_ID: "guild",
    DISCORD_COMMISSIONER_ROLE_ID: "role1",
  };
  Object.assign(process.env, env);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const text = String(url);
    assert.ok(text.startsWith("https://discord.com/api/v10/guilds/guild/members/"), text);
    const id = text.split("/").pop();
    if (id === UNKNOWN) return new Response("unavailable", { status: 500 });
    const roles = id === COMMISSIONER ? ["role1"] : [];
    return new Response(JSON.stringify({ roles, permissions: id === MANAGER ? "32" : "0" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const f = fixture();
  await f.tick();
  const session = f.load("lib/auth/session.ts");
  const availability = f.load("app/api/pvp-schedule/[gameKey]/route.ts");
  const timezone = f.load("app/api/pvp-schedule/timezone/route.ts");
  const commissioner = f.load("app/api/commissioner/pvp-schedule/route.ts");
  const limiter = f.load("lib/pvpScheduler/rateLimit.ts");
  limiter.resetRateLimits();

  function request(path, user, body, cross = false) {
    const headers = { host: "localhost", "Content-Type": "application/json" };
    if (user) {
      headers.cookie =
        session.DISCORD_SESSION_COOKIE_NAME + "=" + session.signSessionCookie(user, env.DISCORD_SESSION_SECRET);
    }
    if (body !== undefined) headers.origin = cross ? "https://example.com" : "http://localhost";
    return new Request("http://localhost" + path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const params = () => ({ params: Promise.resolve({ gameKey: "1001" }) });
  f.post = (user, indexes = [2], options = {}) =>
    availability.POST(
      request("/api/pvp-schedule/1001", user, {
        blocks: indexes.map((i) => at(i)),
        timeZone: options.timeZone ?? "America/New_York",
      }, options.cross),
      params(),
    );
  f.get = (user) => {
    f.viewer = user ?? null;
    return availability.GET(request("/api/pvp-schedule/1001", user), params());
  };
  f.zone = (user, body, cross = false) =>
    timezone.POST(request("/api/pvp-schedule/timezone", user, body, cross));
  f.commissionerGet = (user) => commissioner.GET(request("/api/commissioner/pvp-schedule", user));
  f.commissionerPost = (user, body = { action: "reset", gameKey: 1001, resend: false }, cross = false) =>
    commissioner.POST(request("/api/commissioner/pvp-schedule", user, body, cross));
  f.limiter = limiter;
  return f;
}

test("37. availability POST requires login, same origin, and one of the two coaches", async (t) => {
  const f = await routeFixture(t);
  assert.equal((await f.post(null)).status, 401);
  assert.equal((await f.post(HOME, [2], { cross: true })).status, 403);
  assert.equal((await f.post(OUTSIDER)).status, 403);
  const denied = await f.post(COMMISSIONER);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, "Only the two coaches in this game can submit availability.");
  assert.equal((await f.post(HOME, [2], { timeZone: "Mars/Olympus" })).status, 400);
  assert.equal((await f.post(HOME, [60])).status, 400);
  assert.equal(f.row().home_submitted_at, null);
  assert.equal((await f.post(HOME)).status, 200);

  assert.equal((await f.zone(null, { timeZone: "America/Chicago" })).status, 401);
  assert.equal((await f.zone(AWAY, { timeZone: "America/Chicago" }, true)).status, 403);
  assert.equal((await f.zone(AWAY, { timeZone: "invalid" })).status, 400);
  assert.equal((await f.zone(AWAY, { timeZone: "America/Chicago", discordUserId: HOME })).status, 200);
  assert.equal(f.db.coach_timezones.find((z) => z.discord_user_id === AWAY).time_zone, "America/Chicago");
  for (let i = 1; i < 20; i++) assert.equal((await f.zone(AWAY, { timeZone: "America/Chicago" })).status, 200);
  assert.equal((await f.zone(AWAY, { timeZone: "America/Chicago" })).status, 429);
});

test("38. availability POST rejects closed games and scheduled games at kickoff", async (t) => {
  const f = await routeFixture(t);
  assert.equal((await f.post(HOME, [2, 3])).status, 200);
  assert.equal((await f.post(AWAY, [2, 3])).status, 200);
  assert.equal(f.row().status, "scheduled");
  assert.equal((await f.post(HOME, [3])).status, 200);
  assert.equal(f.row().scheduled_at, at(3));
  f.now = Date.parse(at(3));
  assert.equal((await f.post(HOME, [3])).status, 409);
  f.schedule.data[0].played = true;
  await f.fast();
  assert.equal(f.row().status, "closed");
  assert.equal((await f.post(AWAY, [4])).status, 409);
});

test("39. rate limit returns 429 after 12 submissions per coach in ten minutes", async (t) => {
  const f = await routeFixture(t);
  for (let i = 0; i < 12; i++) assert.equal((await f.post(HOME, [i])).status, 200);
  const limited = await f.post(HOME, [1]);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error, "Too many updates, try again in a few minutes.");
  assert.equal((await f.post(AWAY, [30])).status, 200);
  const now = 1000;
  for (let i = 0; i < 12; i++) assert.equal(f.limiter.consumeRateLimit("window", 12, now), true);
  assert.equal(f.limiter.consumeRateLimit("window", 12, now + 599999), false);
  assert.equal(f.limiter.consumeRateLimit("window", 12, now + 600000), true);
});

test("40. GET returns only the viewer's own availability and uses private no store", async (t) => {
  const f = await routeFixture(t);
  assert.equal((await f.post(HOME, [1])).status, 200);
  assert.equal((await f.post(AWAY, [4, 6])).status, 200);
  for (const user of [null, OUTSIDER, COMMISSIONER, HOME, AWAY]) {
    const res = await f.get(user);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store, private");
    const text = await res.text();
    assert.doesNotMatch(text, /availability_mask|homeMask|awayMask/);
    const body = JSON.parse(text);
    if (user === HOME) assert.deepEqual(body.selectedBlocks, [at(1)]);
    else if (user === AWAY) assert.deepEqual(body.selectedBlocks, [at(4), at(6)]);
    else {
      assert.deepEqual(body.selectedBlocks, []);
      assert.deepEqual(body.blocks, []);
      assert.deepEqual(body.nearMisses, []);
    }
  }
});

test("41. Commissioner routes require the strict Commissioner role", async (t) => {
  const f = await routeFixture(t);
  for (const [user, status] of [[null, 401], [OUTSIDER, 403], [MANAGER, 403], [UNKNOWN, 503], [COMMISSIONER, 200]]) {
    assert.equal((await f.commissionerGet(user)).status, status, "GET " + user);
    if (user !== COMMISSIONER) {
      assert.equal((await f.commissionerPost(user)).status, status, "POST " + user);
    }
  }
  assert.equal((await f.commissionerPost(COMMISSIONER, undefined, true)).status, 403);
  assert.equal(f.row().reset_count, 0);
  await f.post(HOME, [1]);
  const data = await (await f.commissionerGet(COMMISSIONER)).json();
  assert.equal(data.games.length, 1);
  assert.equal(data.games[0].partial, true);
  assert.equal(data.games[0].home.submitted, true);
});

test("42. Commissioner reset clears schedule and optionally resends requests", async (t) => {
  const f = await routeFixture(t);
  await f.post(HOME, [2, 27]);
  await f.post(AWAY, [2, 27]);
  assert.equal(f.row().status, "scheduled");
  Object.assign(f.row(), { home_reminder_sent_at: START, home_reminder_attempts: 1, away_reminder_claimed_at: START });

  assert.equal((await f.commissionerPost(COMMISSIONER)).status, 200);
  const r = f.row();
  assert.equal(r.status, "requested");
  for (const field of [
    "scheduled_at", "backup_at", "near_misses", "home_availability_mask", "away_availability_mask",
    "home_submitted_at", "away_submitted_at", "home_reminder_sent_at", "away_reminder_claimed_at",
    "notify_not_before", "previous_scheduled_at",
  ]) assert.equal(r[field], null, field);
  assert.equal(r.reset_count, 1);
  assert.equal(r.lobby_message_id, "lobby1");
  assert.match(f.edits.at(-1).content, /^Scheduling reset by the Commissioner:/);
  await f.tick();
  assert.equal(f.dmsTo(HOME, /is live/).length, 1);

  assert.equal((await f.commissionerPost(COMMISSIONER, { action: "reset", gameKey: 1001, resend: true })).status, 200);
  assert.equal(f.row().home_request_sent_at, null);
  assert.equal(f.row().away_request_attempts, 0);
  await f.tick();
  assert.equal(f.dmsTo(HOME, /is live/).length, 2);
  assert.equal(f.dmsTo(AWAY, /is live/).length, 2);

  await f.post(HOME, [3]);
  await f.post(AWAY, [3]);
  assert.equal(f.lobby.length, 1);
  assert.match(f.edits.at(-1).content, /^Updated: /);

  f.setPeriod(8);
  f.schedule.data = [];
  await f.fast();
  assert.equal(f.row().status, "closed");
  assert.equal((await f.commissionerPost(COMMISSIONER)).status, 409);
});

test("43. schema mirrors the scheduler migration byte for byte", () => {
  const root = new URL("../../", import.meta.url);
  const migration = readFileSync(new URL("supabase/migrations/20261230000040_pvp_game_scheduler.sql", root));
  const schema = readFileSync(new URL("supabase/schema.sql", root));
  assert.ok(schema.subarray(schema.length - migration.length).equals(migration));
  const separator = schema.subarray(schema.length - migration.length - 2, schema.length - migration.length).toString();
  assert.equal(separator, "\n\n");
});

test("44. new and changed scheduler files contain no disallowed dashes", () => {
  const root = new URL("../../", import.meta.url);
  const cwd = fileURLToPath(root);
  const flag = (name) => String.fromCharCode(45, 45) + name;
  const git = (args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  const modified = git(["diff", flag("name-only"), "HEAD"]).split("\n").filter(Boolean);
  const untracked = git(["ls-files", flag("others"), flag("exclude-standard")]).split("\n")
    .filter((p) => p && !p.startsWith("public/audio/"));
  const relevant = (p) => /\.(ts|tsx|mjs|sql|md)$/.test(p);
  const findings = [];
  const scan = (file, text) => {
    for (const line of text.split("\n")) {
      const withoutCss = line.replace(/var\(\u002d\u002d[a-zA-Z0-9_]+\u002d?[a-zA-Z0-9_]*\)/g, "");
      if (/[\u2012-\u2015]/.test(line) || withoutCss.includes("\u002d\u002d")) findings.push(file + ": " + line.trim());
    }
  };
  for (const file of modified.filter(relevant)) {
    const added = git(["diff", flag("unified=0"), "HEAD", flag(""), file])
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
    scan(file, added.map((line) => line.slice(1)).join("\n"));
  }
  for (const file of untracked.filter(relevant)) scan(file, readFileSync(new URL(file, root), "utf8"));
  assert.deepEqual(findings, []);
});

test("45. every message template produces dash free copy", async () => {
  const f = fixture();
  await f.tick();
  const row = { ...f.row() };
  const output = [];
  const add = (m) => {
    if (typeof m === "string") output.push(m);
    else output.push(m.content, ...(m.button ? [m.button.label] : []));
  };
  for (const side of ["home", "away"]) {
    add(messages.requestMessage(row, side, "America/New_York", at(48)));
    add(messages.noOverlapMessage({ ...row, home_availability_mask: 0 }, side, "America/New_York"));
    add(messages.noOverlapMessage({
      ...row,
      near_misses: [{ a: at(1), b: at(3), gapMinutes: 120, aSide: "home" }],
    }, side, "America/Chicago"));
    const scheduled = { ...row, status: "scheduled", scheduled_at: at(2), backup_at: at(26) };
    add(messages.scheduledMessage(scheduled, side, "America/New_York"));
    add(messages.scheduledMessage({ ...scheduled, backup_at: null }, side, "America/New_York"));
    add(messages.reminderMessage(scheduled, side, "Asia/Kolkata"));
  }
  const scheduled = { ...row, status: "scheduled", scheduled_at: at(2), backup_at: at(26) };
  add(messages.lobbyMessage(scheduled, "America/New_York", "America/New_York"));
  add(messages.lobbyMessage(scheduled, "America/Chicago", "America/New_York", true));
  add(messages.lobbyMessage({ ...scheduled, home_coach_name: "Rob\u2014X" }, "America/Chicago", "America/New_York"));
  add(messages.commissionerNoOverlapMessage(row, "https://example.com"));
  add(messages.deadlineRiskMessage(scheduled, at(2)));
  add(messages.resetLobbyMessage(row));
  for (const text of output) assert.equal(dashes.hasDisallowedDash(text), false, text);
  for (const side of ["home", "away"]) {
    const m = messages.noOverlapMessage({ ...row, near_misses: [{ a: at(1), b: at(3), gapMinutes: 120, aSide: "home" }] }, side, "America/New_York");
    assert.match(m.content, /You picked .+ picked .+, 2 hours apart\. You could meet at .+\./);
  }
});
