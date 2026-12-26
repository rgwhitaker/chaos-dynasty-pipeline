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

const varietyMod = loader.load("lib/rumorMill/variety.ts");
const { rumorOpener, rumorSkeleton, findRumorVarietyConflict } = varietyMod;
const { chooseRumorAngle, generateRumorCopy } = copyMod;
const personalitiesMod = loader.load("lib/commentary/personalities.ts");

const WEEK1_ROWS = [
  ["Khalid Hood", "ATH", 4, "Clemson", "Tony", "Tennessee", "Championship Contender", "frustrated", "paul_finebaum", false],
  ["Jamal Sauer", "ATH", 4, "Clemson", "Tony", "Tennessee", "Championship Contender", "frustrated", "josh_pate", false],
  ["Malik Caver", "CB", 4, "Ohio State", "Kevin", "Notre Dame", "Playing Style", "frustrated", "bruce_feldman", true],
  ["Deontae Stephen", "SS", 4, "Ohio State", "Kevin", "Minnesota", "Playing Style", "frustrated", "pete_thamel", true],
  ["Quandre Fabian", "TE", 4, "Oregon", "Al", "Stanford", "Playing Style", "frustrated", "paul_finebaum", true],
  ["Tim Maponga", "ATH", 5, "Georgia", "Derek", "BYU", "Playing Style", "frustrated", "pete_thamel", true],
  ["Randall Frost", "ATH", 5, "Alabama", "Rob", "Michigan", "Playing Style", "frustrated", "josh_pate", true],
  ["Lorenzo Trusty", "ATH", 5, "Texas", "JPATT", "Alabama", "Playing Style", "frustrated", "josh_pate", true],
];

function week1Candidates() {
  return WEEK1_ROWS.map((row, i) => ({
    cand: {
      dedupeKey: "recruit:" + (i + 1),
      recruitKey: i + 1,
      recruitName: row[0],
      recruitDisplayName: row[0],
      recruitPosition: row[1],
      recruitArchetype: "",
      recruitStars: row[2],
      recruitStage: "Open",
      subjectTeamKey: 100 + i,
      subjectTeamName: row[3],
      subjectCoachName: row[4],
      rivalTeamName: row[5],
      categoryKey: row[6],
      severityTier: row[7],
      heatScore: 70 - i,
      influence: 80,
      influenceThisWeek: 20,
      schoolRankInRace: 2,
      diff: { ...ZERO_DIFF },
      signals: { rivalOutgaining: row[9] },
    },
    persona: personalitiesMod.getCommentaryPersonalityById(row[8]),
  }));
}

function entitiesFor(cand) {
  return {
    recruitName: cand.recruitName,
    subjectTeamName: cand.subjectTeamName,
    subjectCoachName: cand.subjectCoachName,
    rivalTeamName: cand.rivalTeamName,
  };
}

function assertWeekIsVaried(items) {
  const openers = new Set();
  for (let i = 0; i < items.length; i += 1) {
    const opener = rumorOpener(items[i].text);
    assert.ok(!openers.has(opener), "repeated opener '" + opener + "' in: " + items[i].text);
    openers.add(opener);
    for (let j = 0; j < i; j += 1) {
      assert.notEqual(
        rumorSkeleton(items[i].text, items[i].entities),
        rumorSkeleton(items[j].text, items[j].entities),
        "same sentence skeleton: " + items[i].text + " / " + items[j].text,
      );
    }
  }
}

test("old Week 1 template copy is detected as one repeated script", () => {
  const a = "Sources tell me: 4-star ATH Khalid Hood is hearing doubts inside his camp about whether that program can contend soon at Clemson under Tony. Tennessee is lurking.";
  const b = "Sources tell me: 4-star ATH Jamal Sauer is hearing doubts inside his camp about whether that program can contend soon at Clemson under Tony. Tennessee is lurking.";
  const conflict = findRumorVarietyConflict(b, { recruitName: "Jamal Sauer", subjectTeamName: "Clemson", subjectCoachName: "Tony", rivalTeamName: "Tennessee" }, [
    { text: a, entities: { recruitName: "Khalid Hood", subjectTeamName: "Clemson", subjectCoachName: "Tony", rivalTeamName: "Tennessee" } },
  ]);
  assert.ok(conflict, "expected the repeated script to be flagged");
});

test("fallback rumor templates give a Week 1 slate with distinct openers and skeletons", () => {
  const recent = [];
  const usedAngles = [];
  const items = [];
  for (const { cand, persona } of week1Candidates()) {
    const angle = chooseRumorAngle(cand, usedAngles);
    usedAngles.push(angle);
    const text = buildFallbackRumorCopy(cand, persona, { angle, recent });
    const check = validateRumorCopy(text, {
      maxChars: 225,
      requiredRecruitName: cand.recruitName,
      requiredSubjectNames: [cand.subjectCoachName, cand.subjectTeamName],
    });
    assert.equal(check.valid, true, check.reason + ": " + text);
    assert.ok(!/--|\u2014|\u2013/.test(text), "dash in " + text);
    assert.ok(!/playing style|deal ?breaker/i.test(text), "banned phrase in " + text);
    assert.ok(!text.includes(cand.recruitName + " " + cand.recruitName), "duplicated name in " + text);
    items.push({ text, entities: entitiesFor(cand) });
    recent.unshift({ text, entities: entitiesFor(cand) });
  }
  assert.equal(items.length, 8);
  assertWeekIsVaried(items);
  assert.ok(new Set(usedAngles).size >= 4, "expected at least 4 different angles, got " + usedAngles.join(","));
});

test("generateRumorCopy retries Grok drafts that repeat a recent opener and keeps persona voice", async () => {
  const [{ cand, persona }] = week1Candidates();
  const recent = [
    {
      text: "Sources tell me: 4-star ATH Jamal Sauer is hearing doubts at Clemson under Tony.",
      entities: { recruitName: "Jamal Sauer", subjectTeamName: "Clemson", subjectCoachName: "Tony" },
    },
  ];
  const prompts = [];
  const drafts = [
    "Sources tell me: Khalid Hood is uneasy about Clemson under Tony.",
    "Hold on. Is Khalid Hood cooling on Tony's Clemson? Tennessee thinks it has a shot.",
  ];
  const result = await generateRumorCopy(cand, persona, {
    recent,
    generate: async (prompt, system) => {
      prompts.push({ prompt, system });
      return drafts[Math.min(prompts.length - 1, drafts.length - 1)];
    },
  });
  assert.equal(result.usedFallback, false);
  assert.equal(prompts.length, 2);
  assert.ok(prompts[0].system.includes("Paul Finebaum"));
  assert.ok(prompts[0].system.includes("@finebaum"));
  assert.equal(result.rumorText, drafts[1]);
});

test("generateRumorCopy falls back to a distinct template when Grok fails", async () => {
  const recent = [];
  const items = [];
  for (const { cand, persona } of week1Candidates()) {
    const result = await generateRumorCopy(cand, persona, {
      recent,
      generate: async () => {
        throw new Error("Grok API error (500)");
      },
    });
    assert.equal(result.usedFallback, true);
    items.push({ text: result.rumorText, entities: entitiesFor(cand) });
    recent.unshift({ text: result.rumorText, entities: entitiesFor(cand) });
  }
  assertWeekIsVaried(items);
});
