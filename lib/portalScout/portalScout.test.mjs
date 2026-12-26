import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const fitMod = loader.load("lib/portalScout/fitScoring.ts");
const compatMod = loader.load("lib/portalScout/compatibility.ts");
const matcherMod = loader.load("lib/portalScout/rosterMatcher.ts");
const accessMod = loader.load("lib/portalScout/access.ts");
const aiMod = loader.load("lib/portalScout/aiScout.ts");
const demoMod = loader.load("lib/portalScout/demoData.ts");

const {
  analyzeRosterNeeds,
  computeExpectedNil,
  computePortalFit,
  evaluateNilBudgetFit,
  filterAndSortProspects,
  upsideWeightToMode,
} = fitMod;
const {
  evaluateDealbreakerCompatibility,
  mapGradeToCompatibilityTier,
} = compatMod;
const { buildRosterLookupIndex, matchTransferToRoster } = matcherMod;
const { isEligibleMemberCoach, requirePortalScoutCoach } = accessMod;
const { validateAiScoutOutput } = aiMod;
const { buildDemoPortalProspects } = demoMod;

const SAMPLE_ROSTER = [
  { position: "QB", archetype: "Dual Threat", overall: 78, classYear: "SR", devTrait: "Normal" },
  { position: "QB", archetype: "Field General", overall: 72, classYear: "FR", devTrait: "Impact" },
  { position: "WR", archetype: "Deep Threat", overall: 89, classYear: "SO", devTrait: "Star" },
  { position: "WR", archetype: "Route Runner", overall: 87, classYear: "SO", devTrait: "Star" },
  { position: "WR", archetype: "Physical", overall: 85, classYear: "FR", devTrait: "Impact" },
  { position: "WR", archetype: "Deep Threat", overall: 84, classYear: "SO", devTrait: "Impact" },
  { position: "WR", archetype: "Slot", overall: 82, classYear: "FR", devTrait: "Normal" },
  { position: "WR", archetype: "Deep Threat", overall: 81, classYear: "FR", devTrait: "Normal" },
  { position: "WR", archetype: "Route Runner", overall: 80, classYear: "SO", devTrait: "Normal" },
  { position: "WR", archetype: "Physical", overall: 79, classYear: "FR", devTrait: "Normal" },
];

const SAMPLE_SNAPSHOTS = {
  recruits: [],
  schoolGrades: [
    {
      grade: "Championship Contender",
      rows: [
        { team_key: 10, name: "Georgia", letter: "A+", rank: 2 },
        { team_key: 20, name: "Clemson", letter: "C+", rank: 41 },
        { team_key: 30, name: "Vanderbilt", letter: "D", rank: 105 },
      ],
    },
    {
      grade: "Coach Prestige",
      rows: [{ team_key: 10, name: "Georgia", letter: "B", rank: 19 }],
    },
  ],
  playingStyleGrades: [],
  proPotentialGrades: [],
};

test("compatibility maps A/B+ to great_fit, B/B- to solid_fit, C to risky, D/F to likely_lockout", () => {
  assert.equal(mapGradeToCompatibilityTier("A+"), "great_fit");
  assert.equal(mapGradeToCompatibilityTier("B+"), "great_fit");
  assert.equal(mapGradeToCompatibilityTier("B"), "solid_fit");
  assert.equal(mapGradeToCompatibilityTier("C+"), "risky");
  assert.equal(mapGradeToCompatibilityTier("D"), "likely_lockout");
  assert.equal(mapGradeToCompatibilityTier("F"), "likely_lockout");

  const great = evaluateDealbreakerCompatibility({
    dealbreaker: "Championship Contender",
    position: "QB",
    archetype: "Dual Threat",
    teamKey: 10,
    teamName: "Georgia",
    snapshots: SAMPLE_SNAPSHOTS,
  });
  assert.equal(great.tier, "great_fit");
  assert.equal(great.badgeLabel, "Great fit");
  assert.equal(great.schoolGrade, "A+");
  assert.equal(great.schoolRank, 2);

  const risky = evaluateDealbreakerCompatibility({
    dealbreaker: "Championship Contender",
    position: "QB",
    archetype: "Dual Threat",
    teamKey: 20,
    teamName: "Clemson",
    snapshots: SAMPLE_SNAPSHOTS,
  });
  assert.equal(risky.tier, "risky");
  assert.equal(risky.badgeLabel, "Risky");

  const lockout = evaluateDealbreakerCompatibility({
    dealbreaker: "Championship Contender",
    position: "QB",
    archetype: "Dual Threat",
    teamKey: 30,
    teamName: "Vanderbilt",
    snapshots: SAMPLE_SNAPSHOTS,
  });
  assert.equal(lockout.tier, "likely_lockout");
  assert.equal(lockout.badgeLabel, "Likely locks you out");

  const unexposed = evaluateDealbreakerCompatibility({
    dealbreaker: "Playing Time",
    position: "QB",
    archetype: "Dual Threat",
    teamKey: 10,
    teamName: "Georgia",
    snapshots: SAMPLE_SNAPSHOTS,
  });
  assert.equal(unexposed.tier, "unknown");
  assert.equal(unexposed.isGradeExposed, false);
});

test("fit scoring favors ready-now upperclassman in Win Now mode and young Elite dev in Development mode", () => {
  const needs = analyzeRosterNeeds(SAMPLE_ROSTER);
  const qbNeed = needs.find((n) => n.positionGroup === "QB");
  const wrNeed = needs.find((n) => n.positionGroup === "WR");
  assert.ok(qbNeed && wrNeed);
  assert.ok(qbNeed.needScore > wrNeed.needScore, "QB should be a higher need than deep WR room");

  const compat = evaluateDealbreakerCompatibility({
    dealbreaker: "Championship Contender",
    position: "QB",
    archetype: "Dual Threat",
    teamKey: 10,
    teamName: "Georgia",
    snapshots: SAMPLE_SNAPSHOTS,
  });

  const winNowQb = {
    prospectKey: 1,
    name: "Senior Starter",
    firstName: "Senior",
    lastName: "Starter",
    position: "QB",
    positionGroup: "QB",
    archetype: "Field General",
    stars: 4,
    nationalRank: 45,
    positionRank: 5,
    stateRank: 8,
    hometown: "Austin",
    state: "TX",
    height: 75,
    weight: 215,
    classLabel: "TR (SR)",
    classYear: "SR",
    yearsOfEligibility: 1,
    stage: "Open",
    committed: false,
    signed: false,
    committedSchool: null,
    devTrait: "Normal",
    overall: 92,
    ratings: { throwPower: 94 },
    abilities: [{ name: "Dot!", tier: "Platinum" }],
    skillCapHeadroom: 3,
    rosterMatched: true,
    rosterMatchSeasonNote: null,
    desiredNil: 420,
    expectedNil: 450,
    nilBudgetFit: "fair",
    nilBudgetFitLabel: "Fair NIL",
    dealbreaker: "Championship Contender",
    topSchools: [],
    transfer: true,
    transferFrom: "Washington",
    transferFromRank: null,
    transferFromUserTeam: false,
    memberSchoolsInRace: [],
  };

  const devQb = {
    ...winNowQb,
    prospectKey: 2,
    name: "Freshman Upside",
    firstName: "Freshman",
    lastName: "Upside",
    archetype: "Dual Threat",
    stars: 5,
    nationalRank: 8,
    classLabel: "TR (FR)",
    classYear: "FR",
    yearsOfEligibility: 4,
    devTrait: "Elite",
    overall: 79,
    skillCapHeadroom: 24,
    desiredNil: 380,
    expectedNil: 550,
    nilBudgetFit: "bargain",
    nilBudgetFitLabel: "Bargain NIL",
  };

  const winNowSeniorFit = computePortalFit({
    prospect: winNowQb,
    positionNeeds: needs,
    compatibility: compat,
    upsideWeight: 5,
    coachTeamKey: 10,
  });
  const winNowFreshmanFit = computePortalFit({
    prospect: devQb,
    positionNeeds: needs,
    compatibility: compat,
    upsideWeight: 5,
    coachTeamKey: 10,
  });
  assert.ok(
    winNowSeniorFit.fitScore > winNowFreshmanFit.fitScore,
    "Win Now should rank 92 OVR senior ahead of 79 OVR freshman",
  );

  const devSeniorFit = computePortalFit({
    prospect: winNowQb,
    positionNeeds: needs,
    compatibility: compat,
    upsideWeight: 95,
    coachTeamKey: 10,
  });
  const devFreshmanFit = computePortalFit({
    prospect: devQb,
    positionNeeds: needs,
    compatibility: compat,
    upsideWeight: 95,
    coachTeamKey: 10,
  });
  assert.ok(
    devFreshmanFit.fitScore > devSeniorFit.fitScore,
    "Future Upside should rank Elite-dev freshman ahead of Normal-dev senior",
  );
  assert.equal(upsideWeightToMode(10), "win_now");
  assert.equal(upsideWeightToMode(50), "balanced");
  assert.equal(upsideWeightToMode(90), "development");
});

test("NIL expected value and budget fit classify bargain, fair, and premium accurately", () => {
  const exp = computeExpectedNil({
    stars: 4,
    overall: 86,
    positionGroup: "WR",
    classYear: "SO",
    transfer: true,
  });
  assert.ok(exp > 300 && exp < 900);
  assert.equal(evaluateNilBudgetFit(Math.round(exp * 0.7), exp).tier, "bargain");
  assert.equal(evaluateNilBudgetFit(exp, exp).tier, "fair");
  assert.equal(evaluateNilBudgetFit(Math.round(exp * 1.4), exp).tier, "premium");
  assert.equal(evaluateNilBudgetFit(0, exp).tier, "unlisted");
});

test("roster snapshot matcher pulls real OVR, dev trait, ratings, abilities, and cap headroom", () => {
  const idx = buildRosterLookupIndex(
    [
      {
        player_key: 5001,
        team_key: 99,
        first_name: "Malachi",
        last_name: "Toney",
        position: "WR",
        overall: 94,
        dev_trait: "Elite",
        ratings: { speed: 97, catching: 92 },
        abilities: [{ name: "Takeoff", tier: "Platinum" }],
        skill_groups: [
          { name: "Quickness", current: 6, max: 10 },
          { name: "Route Running", current: 5, max: 10 },
        ],
      },
    ],
    new Map([[99, "Miami (FL)"]]),
  );

  const match = matchTransferToRoster(idx, {
    name: "Malachi Toney",
    transferFrom: "Miami",
    position: "WR",
  });
  assert.ok(match);
  assert.equal(match.overall, 94);
  assert.equal(match.devTrait, "Elite");
  assert.equal(match.ratings.speed, 97);
  assert.equal(match.abilities.length, 1);
  assert.equal(match.abilities[0].tier, "Platinum");
  assert.equal(match.skillCapHeadroom, 9);
});

test("member-only access rejects pc-sync-01, unlinked users, and signed-out requests", async () => {
  assert.equal(
    isEligibleMemberCoach({
      configured: true,
      signedIn: true,
      discordUserId: "123",
      displayName: "pc-sync-01",
      teamKey: 99,
      teamName: "Sync",
      teamSlug: "sync",
      logoSlug: null,
      isCommissioner: false,
    }),
    false,
  );
  assert.equal(
    isEligibleMemberCoach({
      configured: true,
      signedIn: true,
      discordUserId: "123",
      displayName: "Visitor",
      teamKey: null,
      teamName: null,
      teamSlug: null,
      logoSlug: null,
      isCommissioner: false,
    }),
    false,
  );
  assert.equal(
    isEligibleMemberCoach({
      configured: true,
      signedIn: true,
      discordUserId: "123",
      displayName: "Rob",
      teamKey: 10,
      teamName: "Georgia",
      teamSlug: "georgia",
      logoSlug: "georgia",
      isCommissioner: true,
    }),
    true,
  );

  const req = new Request("https://example.com/api/portal-scout/shortlist", { method: "GET" });
  const unauth = await requirePortalScoutCoach(req, {
    mutation: false,
    env: {
      DISCORD_CLIENT_ID: "cid",
      DISCORD_CLIENT_SECRET: "csec",
      DISCORD_OAUTH_REDIRECT_URI: "https://example.com/api/auth/discord/callback",
      DISCORD_SESSION_SECRET: "super-secret-key-for-tests-1234567890",
    },
    hasSupabaseCredentials: () => true,
  });
  assert.equal(unauth.ok, false);
  if (!unauth.ok) assert.equal(unauth.status, 401);
});

test("AI output grounding rejects hallucinated names/keys and strips disallowed punctuation", () => {
  const demo = buildDemoPortalProspects(
    new Map([["georgia", { teamKey: 10, teamName: "Georgia", coachName: "Rob" }]]),
  );
  const first = demo[0];
  const second = demo[1];
  assert.ok(first && second);

  const rawGrokJson = JSON.stringify({
    summary: "Strong portal board -- great fits at QB and WR.",
    picks: [
      {
        prospectKey: first.prospectKey,
        prospectName: first.name,
        tag: "Top Target",
        reason: "Elite dev QB who clears your deal breaker -- huge upgrade.",
      },
      {
        prospectKey: 99999999,
        prospectName: "Fake Hallucinated Player",
        tag: "Fake",
        reason: "Invented player that should be rejected.",
      },
      {
        prospectKey: second.prospectKey,
        prospectName: "Wrong Name For Key",
        tag: "Mismatch",
        reason: "Mismatched name should be rejected.",
      },
    ],
  });

  const validated = validateAiScoutOutput(rawGrokJson, demo, {}, "win_now", 5);
  assert.equal(validated.usedFallback, false);
  assert.equal(validated.picks.length, 1);
  assert.equal(validated.picks[0].prospectKey, first.prospectKey);
  assert.equal(validated.picks[0].prospectName, first.name);
  assert.equal(validated.rejectedCount, 2);
  assert.equal(validated.summary.includes("--"), false);
  assert.equal(validated.picks[0].reason.includes("--"), false);
  assert.equal(/deal[s-]*breaker/i.test(validated.picks[0].reason), false);

  const fallbackCheck = validateAiScoutOutput("not valid json at all", demo, {}, "development", 3);
  assert.equal(fallbackCheck.usedFallback, true);
  assert.equal(fallbackCheck.picks.length, 3);
});

test("filterAndSortProspects supports leaderboard, member-in-race, and value sorting", () => {
  const demo = buildDemoPortalProspects(
    new Map([
      ["georgia", { teamKey: 10, teamName: "Georgia", coachName: "Rob" }],
      ["clemson", { teamKey: 20, teamName: "Clemson", coachName: "Tony" }],
    ]),
  );
  const blazing = filterAndSortProspects(
    demo,
    { leaderboard: "blazing_speed" },
    {},
    new Set(),
  );
  assert.ok(blazing.length > 0);
  assert.ok(blazing.every((p) => (p.ratings.speed ?? 0) >= 92));

  const memberOnly = filterAndSortProspects(
    demo,
    { memberInTopSchools: "yes" },
    {},
    new Set(),
  );
  assert.ok(memberOnly.length > 0);
  assert.ok(memberOnly.every((p) => p.memberSchoolsInRace.length > 0));
});
