import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const configMod = loader.load("lib/rumorMill/config.ts");
const severityMod = loader.load("lib/rumorMill/severity.ts");
const validateMod = loader.load("lib/rumorMill/validate.ts");
const copyMod = loader.load("lib/rumorMill/copy.ts");
const xpostsMod = loader.load("lib/blitzRoom/xposts.ts");
const dropPlannerMod = loader.load("lib/pacing/dropPlanner.ts");

const { RUMOR_SEVERITY_CONFIG } = configMod;
const { computeSeverityFromSignals, evaluateRecruitingRumorCandidates } = severityMod;
const { validateRumorCopy } = validateMod;
const { routeRumorPersonality, buildFallbackRumorCopy, buildFallbackRumorHeadline } = copyMod;

const ZERO_DIFF = {
  gradeDroppedSteps: 0,
  influenceDelta: 0,
  stageEscalated: false,
  flippedAway: false,
  decommitted: false,
  surgingRivalName: null,
};

test("severity model maps letter grades A/B/C/D-F into escalating tiers", () => {
  const calm = computeSeverityFromSignals({
    letter: "A",
    stars: 4,
    stage: "Open",
    influence: 50,
    schoolRankInRace: 2,
    rivalOutgaining: false,
    diff: ZERO_DIFF,
  });
  const uneasy = computeSeverityFromSignals({
    letter: "B",
    stars: 4,
    stage: "Open",
    influence: 60,
    schoolRankInRace: 2,
    rivalOutgaining: false,
    diff: ZERO_DIFF,
  });
  const frustrated = computeSeverityFromSignals({
    letter: "C+",
    stars: 4,
    stage: "Open",
    influence: 60,
    schoolRankInRace: 2,
    rivalOutgaining: false,
    diff: ZERO_DIFF,
  });
  const crashOut = computeSeverityFromSignals({
    letter: "D",
    stars: 4,
    stage: "Top 5",
    influence: 110,
    schoolRankInRace: 1,
    rivalOutgaining: true,
    diff: ZERO_DIFF,
  });

  assert.equal(calm.baseTier, "calm");
  assert.equal(uneasy.baseTier, "uneasy");
  assert.equal(frustrated.baseTier, "frustrated");
  assert.equal(crashOut.baseTier, "crash_out");
  assert.equal(crashOut.severityTier, "crash_out");
  assert.ok(calm.heatScore < uneasy.heatScore);
  assert.ok(uneasy.heatScore < frustrated.heatScore);
  assert.ok(frustrated.heatScore < crashOut.heatScore);
});

test("severity model escalates on week-over-week grade drops and decommits", () => {
  const baseline = computeSeverityFromSignals({
    letter: "B",
    stars: 4,
    stage: "Top 5",
    influence: 90,
    schoolRankInRace: 1,
    rivalOutgaining: false,
    diff: ZERO_DIFF,
  });
  const withDrop = computeSeverityFromSignals({
    letter: "B",
    stars: 4,
    stage: "Top 5",
    influence: 90,
    schoolRankInRace: 1,
    rivalOutgaining: false,
    diff: { ...ZERO_DIFF, gradeDroppedSteps: 2, decommitted: true },
  });
  assert.ok(withDrop.heatScore > baseline.heatScore);
  assert.equal(withDrop.severityTier, "crash_out");
});

test("member-only filter excludes CPU schools and pc-sync-01 and excludes unexposed categories", () => {
  const humanCoaches = [
    { teamKey: 100, teamName: "Clemson", coachName: "Tony", memberUserId: 1, userName: "vAutoBoard" },
    { teamKey: 999, teamName: "North Dakota State", coachName: "Sync", memberUserId: 99, userName: "pc-sync-01" },
  ];

  const current = {
    recruits: [
      {
        prospect_key: 1,
        first_name: "Gary",
        last_name: "Bowe",
        name: "G. Bowe",
        position: "CB",
        archetype: "Bump and Run",
        stars: 4,
        stage: "Top 5",
        dealbreaker: "Championship Contender",
        top_schools: [
          { name: "Clemson", influence: 120, influence_this_week: 40 },
          { name: "Notre Dame", influence: 130, influence_this_week: 55 },
        ],
      },
      {
        prospect_key: 2,
        first_name: "CPU",
        last_name: "Only",
        name: "C. Only",
        position: "WR",
        archetype: "Speedster",
        stars: 5,
        stage: "Top 3",
        dealbreaker: "Championship Contender",
        top_schools: [
          { name: "Notre Dame", influence: 150, influence_this_week: 60 },
          { name: "North Dakota State", influence: 140, influence_this_week: 50 },
        ],
      },
      {
        prospect_key: 3,
        first_name: "Sam",
        last_name: "Home",
        name: "S. Home",
        position: "QB",
        archetype: "Pocket Passer",
        stars: 4,
        stage: "Open",
        dealbreaker: "Proximity To Home",
        top_schools: [{ name: "Clemson", influence: 80, influence_this_week: 20 }],
      },
    ],
    schoolGrades: [
      {
        grade: "Championship Contender",
        rows: [
          { team_key: 100, name: "Clemson", letter: "C+", rank: 31 },
          { team_key: 999, name: "North Dakota State", letter: "F", rank: 130 },
          { team_key: 500, name: "Notre Dame", letter: "D", rank: 99 },
        ],
      },
    ],
    playingStyleGrades: [],
    proPotentialGrades: [],
  };

  const res = evaluateRecruitingRumorCandidates({ humanCoaches, current });
  assert.equal(res.selected.length, 1);
  assert.equal(res.selected[0].subjectTeamName, "Clemson");
  assert.equal(res.selected[0].subjectCoachName, "Tony");
  assert.equal(res.selected[0].recruitName, "Gary Bowe");

  const unexposed = res.excluded.find((e) => e.recruitKey === 3);
  assert.ok(unexposed);
  assert.equal(unexposed.reason, "unexposed_category_grade");
});

test("validateRumorCopy rejects banned words, letter grades, dashes, and ungrounded copy", () => {
  const opts = {
    requiredRecruitName: "Gary Bowe",
    requiredSubjectNames: ["Tony", "Clemson"],
  };

  assert.equal(
    validateRumorCopy(
      "Sources: 4-star CB Gary Bowe is hearing doubts in his camp about the title timeline at Clemson under Tony.",
      opts,
    ).valid,
    true,
  );
  assert.equal(
    validateRumorCopy("Sources: Gary Bowe hates the playing style at Clemson.", opts).valid,
    false,
  );
  assert.equal(
    validateRumorCopy("Sources: Gary Bowe triggered a dealbreaker at Clemson.", opts).valid,
    false,
  );
  assert.equal(
    validateRumorCopy("Sources: Gary Bowe saw Clemson has a C+ right now.", opts).valid,
    false,
  );
  assert.equal(
    validateRumorCopy("Sources: Gary Bowe -- Clemson tension rising.", opts).valid,
    false,
  );
  assert.equal(
    validateRumorCopy("Sources: Gary Bowe — Clemson tension rising.", opts).valid,
    false,
  );
  assert.equal(
    validateRumorCopy("Sources: pc-sync-01 synced Gary Bowe at Clemson.", opts).valid,
    false,
  );
});

test("persona routing picks real CFB media insiders and never Blitz Room hosts", () => {
  const blitzIds = new Set(["moe", "ice", "vinny", "dev"]);
  for (const tier of ["uneasy", "frustrated", "crash_out"]) {
    for (const cat of ["Playing Style", "Championship Contender", "Pro Potential"]) {
      const p = routeRumorPersonality({ categoryKey: cat, severityTier: tier, seed: cat + ":" + tier });
      assert.equal(p.group, "cfb_media");
      assert.equal(blitzIds.has(p.id), false);
    }
  }
});

test("fallback rumor copy passes validator and fits commentary card limit", () => {
  const cand = {
    dedupeKey: "recruit:1:team:100",
    recruitKey: 1,
    recruitName: "Gary Bowe",
    recruitDisplayName: "G. Bowe",
    recruitPosition: "CB",
    recruitArchetype: "Bump and Run",
    recruitStars: 4,
    recruitStage: "Top 5",
    subjectTeamKey: 100,
    subjectTeamName: "Clemson",
    subjectCoachName: "Tony",
    rivalTeamName: "Georgia",
    categoryKey: "Championship Contender",
    severityTier: "frustrated",
    heatScore: 71,
    influence: 120,
    influenceThisWeek: 40,
    schoolRankInRace: 1,
    diff: ZERO_DIFF,
    signals: {},
  };
  const p = routeRumorPersonality({ categoryKey: cand.categoryKey, severityTier: cand.severityTier, seed: "s1" });
  const text = buildFallbackRumorCopy(cand, p);
  const headline = buildFallbackRumorHeadline(cand);
  assert.ok(headline.length > 0);
  const check = validateRumorCopy(text, {
    maxChars: 225,
    requiredRecruitName: cand.recruitName,
    requiredSubjectNames: [cand.subjectCoachName, cand.subjectTeamName],
  });
  assert.equal(check.valid, true, check.reason);
});

test("shared weekly X-post cap is raised by 1 and reserves 1 slot for rumor_mill", () => {
  assert.equal(xpostsMod.getSharedWeeklyXpostCap(1), 3);
  assert.equal(xpostsMod.getBaseWeeklyNonRumorXpostCap(1), 2);
  assert.equal(xpostsMod.getSharedWeeklyXpostCap(17), 4);
  assert.equal(xpostsMod.getBaseWeeklyNonRumorXpostCap(17), 3);
  assert.equal(xpostsMod.getSharedWeeklyXpostCap(25), 4);

  const openedAt = new Date("2026-12-24T15:00:00Z");
  const deadline = new Date("2026-12-27T15:00:00Z");
  const planned = dropPlannerMod.buildPlannedDrops({
    dynastyId: "chaos",
    periodKey: "5659488:2026:4340",
    gateId: "g1",
    seasonYear: 2026,
    weekIndex: 1,
    phase: "regular",
    openedAt,
    now: openedAt,
    deadline,
    recordBookPostedCount: 0,
    blitzXpostsPostedCount: 0,
    pendingRecordBookCount: 1,
    pendingBlitzXpostCount: 2,
    rumorMillPostedCount: 0,
    pendingRumorMillCount: 3,
  });

  const kinds = planned.map((d) => d.kind);
  assert.equal(kinds.filter((k) => k === "rumor_mill").length, 1);
  assert.equal(kinds.filter((k) => k === "record_book_alert").length, 1);
  assert.equal(kinds.filter((k) => k === "blitz_xpost").length, 1);
  assert.equal(kinds.filter((k) => k !== "blitz_episode").length, 3);
  assert.ok(RUMOR_SEVERITY_CONFIG.maxRumorsPerPeriod >= 1);
});
