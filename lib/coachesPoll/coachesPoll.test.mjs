import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const scoring = await loader.load("lib/coachesPoll/scoring.ts");
const locking = await loader.load("lib/coachesPoll/locking.ts");
const access = await loader.load("lib/pickem/access.ts");
const session = await loader.load("lib/auth/session.ts");

const team = (teamKey, teamName) => ({ teamKey, teamName, conference: "SEC", apRank: null, record: "0-0", isMemberTeam: false, memberName: null });
const TEAMS = new Map([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((k) => [k, team(k, `Team ${String(k).padStart(2, "0")}`)]));

function ballot(id, keys) {
  return {
    discordUserId: id,
    coachDisplayName: id,
    coachTeamKey: null,
    rankings: keys.map((teamKey, i) => ({ rank: i + 1, teamKey, teamName: TEAMS.get(teamKey).teamName })),
    updatedAt: "2026-12-26T00:00:00Z",
  };
}

test("points run from 10 for first down to 1 for tenth", () => {
  assert.equal(scoring.pointsForRank(1), 10);
  assert.equal(scoring.pointsForRank(10), 1);
  assert.equal(scoring.pointsForRank(11), 0);
  assert.equal(scoring.pointsForRank(0), 0);
});

test("consensus sums points, counts first place votes, and compares with AP", () => {
  const a = ballot("rob", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const b = ballot("al", [2, 1, 3, 4, 5, 6, 7, 8, 9, 11]);
  const rows = scoring.computeConsensus([a, b], null, new Map([[1, 3], [2, 1]]));
  const t1 = rows.find((r) => r.teamKey === 1);
  const t2 = rows.find((r) => r.teamKey === 2);
  assert.equal(t1.points, 19);
  assert.equal(t2.points, 19);
  assert.equal(t1.firstPlaceVotes, 1);
  assert.equal(rows[0].rank, 1);
  assert.equal(rows.find((r) => r.teamKey === 3).points, 16);
  assert.equal(rows.find((r) => r.teamKey === 10).points, 1);
  assert.equal(rows.find((r) => r.teamKey === 11).points, 1);
  assert.equal(t1.apRank, 3);
  assert.equal(rows.find((r) => r.teamKey === 3).apRank, null);
  assert.equal(t1.change, null);
});

test("consensus change versus last week and new entries", () => {
  const prev = [{ teamKey: 1, rank: 3 }, { teamKey: 2, rank: 1 }];
  const rows = scoring.computeConsensus([ballot("rob", [1, 2, 12, 4, 5, 6, 7, 8, 9, 10])], prev, new Map());
  assert.equal(rows.find((r) => r.teamKey === 1).change, 2);
  assert.equal(rows.find((r) => r.teamKey === 2).change, -1);
  assert.equal(rows.find((r) => r.teamKey === 12).isNew, true);
});

test("AP teams missing from the consensus are listed", () => {
  const rows = scoring.computeConsensus([ballot("rob", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])], null, new Map());
  const missing = scoring.apTeamsMissingFromConsensus(rows, [
    { teamKey: 1, teamName: "Team 01", apRank: 1 },
    { teamKey: 12, teamName: "Team 12", apRank: 2 },
  ]);
  assert.deepEqual(missing.map((m) => m.teamKey), [12]);
});

test("ballot validation requires exactly 10 distinct FBS teams", () => {
  assert.equal(scoring.validateBallot([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], TEAMS).ok, true);
  assert.equal(scoring.validateBallot([1, 2, 3], TEAMS).ok, false);
  assert.equal(scoring.validateBallot([1, 1, 3, 4, 5, 6, 7, 8, 9, 10], TEAMS).ok, false);
  assert.equal(scoring.validateBallot([1, 2, 3, 4, 5, 6, 7, 8, 9, 999], TEAMS).ok, false);
  assert.equal(scoring.validateBallot("nope", TEAMS).ok, false);
  const ok = scoring.validateBallot([10, 9, 8, 7, 6, 5, 4, 3, 2, 1], TEAMS);
  assert.equal(ok.rankings[0].rank, 1);
  assert.equal(ok.rankings[0].teamKey, 10);
});

test("poll locks at the deadline, for past weeks, and on Commissioner lock", () => {
  const base = { weekIndex: 2, currentWeekIndex: 2, lockAtIso: "2026-12-27T14:25:00Z", commissionerOverride: null };
  assert.equal(locking.evaluatePollLock({ ...base, now: new Date("2026-12-27T14:00:00Z") }).locked, false);
  const passed = locking.evaluatePollLock({ ...base, now: new Date("2026-12-27T14:25:00Z") });
  assert.equal(passed.locked, true);
  assert.equal(passed.reason, "deadline_passed");
  assert.equal(locking.evaluatePollLock({ ...base, weekIndex: 1, now: new Date("2026-12-26T00:00:00Z") }).reason, "week_passed");
  assert.equal(locking.evaluatePollLock({ ...base, commissionerOverride: "locked", now: new Date("2026-12-26T00:00:00Z") }).reason, "manual_lock");
});

test("Commissioner reopen overrides the deadline and past weeks", () => {
  const reopened = locking.evaluatePollLock({
    weekIndex: 1,
    currentWeekIndex: 2,
    lockAtIso: "2026-12-20T14:25:00Z",
    commissionerOverride: "open",
    now: new Date("2026-12-27T20:00:00Z"),
  });
  assert.equal(reopened.locked, false);
  assert.equal(reopened.reason, "reopened");
});

const ENV = {
  DISCORD_CLIENT_ID: "id",
  DISCORD_CLIENT_SECRET: "secret",
  DISCORD_OAUTH_REDIRECT_URI: "https://example.test/cb",
  DISCORD_SESSION_SECRET: "test-session-secret",
};
const UID = "123456789012345678";

function request(cookie) {
  const headers = { origin: "https://example.test", host: "example.test" };
  if (cookie) headers.cookie = `chaos_discord_session=${cookie}`;
  return new Request("https://example.test/api/coaches-poll/ballot", { method: "POST", headers });
}

function viewer(overrides) {
  return async () => ({
    configured: true,
    signedIn: true,
    discordUserId: UID,
    displayName: "Rob",
    teamKey: 1,
    teamName: "Alabama",
    teamSlug: null,
    logoSlug: null,
    isCommissioner: false,
    ...overrides,
  });
}

test("ballot submission requires a signed in linked member", async () => {
  const opts = { mutation: true, env: ENV, hasSupabaseCredentials: () => true };
  const signedOut = await access.requirePickemMember(request(null), { ...opts, resolveCoach: viewer({}) });
  assert.equal(signedOut.ok, false);
  assert.equal(signedOut.status, 401);

  const cookie = session.signSessionCookie(UID, ENV.DISCORD_SESSION_SECRET);
  const unlinked = await access.requirePickemMember(request(cookie), {
    ...opts,
    resolveCoach: viewer({ teamKey: null, teamName: null }),
  });
  assert.equal(unlinked.ok, false);
  assert.equal(unlinked.status, 403);

  const sync = await access.requirePickemMember(request(cookie), {
    ...opts,
    resolveCoach: viewer({ displayName: "pc-sync-01" }),
  });
  assert.equal(sync.ok, false);
  assert.equal(sync.status, 403);

  const member = await access.requirePickemMember(request(cookie), { ...opts, resolveCoach: viewer({}) });
  assert.equal(member.ok, true);
  assert.equal(member.discordUserId, UID);
});

test("ballot submission blocks cross origin requests", async () => {
  const cookie = session.signSessionCookie(UID, ENV.DISCORD_SESSION_SECRET);
  const req = new Request("https://example.test/api/coaches-poll/ballot", {
    method: "POST",
    headers: { cookie: `chaos_discord_session=${cookie}`, origin: "https://evil.test", host: "example.test" },
  });
  const res = await access.requirePickemMember(req, {
    mutation: true,
    env: ENV,
    hasSupabaseCredentials: () => true,
    resolveCoach: viewer({}),
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 403);
});
