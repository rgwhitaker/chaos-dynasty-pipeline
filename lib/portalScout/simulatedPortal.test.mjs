import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const { buildSimulatedPortalProspects } = loader.load("lib/portalScout/simulatedPortal.ts");
const { computePortalFit, analyzeRosterNeeds, computeExpectedNil, parseClassYearAndEligibility } =
  loader.load("lib/portalScout/fitScoring.ts");
const { evaluateDealbreakerCompatibility } = loader.load("lib/portalScout/compatibility.ts");
const { buildDemoPortalProspects } = loader.load("lib/portalScout/demoData.ts");
const { getPortalDemoLabels } = loader.load("lib/portalScout/demoLabels.ts");

const plain = (value) => JSON.parse(JSON.stringify(value));

function fixture() {
  const memberByTeamName = new Map();
  const teamNameByKey = new Map();
  const players = [];
  const positions = ["QB", "HB", "WR", "WR", "TE", "LT", "CB", "FS", "MLB"];
  for (let t = 1; t <= 10; t += 1) {
    const teamName = t <= 7 ? "Member " + t : ["Small CPU", "Alpha CPU", "Zeta CPU"][t - 8];
    teamNameByKey.set(t, teamName);
    if (t <= 7) memberByTeamName.set(teamName.toLowerCase(), { teamKey: t, teamName, coachName: "Coach " + t });
    positions.forEach((position, i) => {
      if (t === 8 && i > 0) return;
      players.push({
        player_key: t * 100 + i,
        team_key: t,
        name: "P.Player" + t + "x" + i,
        first_name: "Player",
        last_name: "Team" + t + "x" + i,
        position,
        archetype: "Field General",
        overall: 95 - i,
        class_year: "JR",
        dev_trait: "Star",
        ratings: { speed: 88, strength: 76 },
        abilities: [{ name: "Dot", tier: "Gold" }],
        skill_groups: [{ level: 15, cap: 18, max: 20, buyable: 3 }, { level: 10, cap: 15, max: 20, buyable: 5 }],
      });
    });
  }
  return { players, memberByTeamName, teamNameByKey, periodKey: "1:2026:10", periodLabel: "Week 9" };
}

test("simulated portal selects a stable 14 member players and 6 from one CPU school", () => {
  const input = fixture();
  input.players.push(
    { ...input.players[0], player_key: 1, name: "", first_name: "", last_name: "", overall: 99 },
    { ...input.players[0], player_key: 2, position: "", overall: 99 },
    { ...input.players[0], player_key: 3, overall: null },
  );
  const first = plain(buildSimulatedPortalProspects(input));
  assert.deepEqual(plain(buildSimulatedPortalProspects(input)), first);
  assert.deepEqual(plain(buildSimulatedPortalProspects({ ...input, players: [...input.players].reverse() })), first);
  assert.equal(first.length, 20);
  assert.equal(first.filter((p) => p.transferFromUserTeam).length, 14);
  const cpu = first.filter((p) => !p.transferFromUserTeam);
  assert.equal(cpu.length, 6);
  assert.deepEqual([...new Set(cpu.map((p) => p.transferFrom))], ["Alpha CPU"]);
  for (const school of new Set(first.map((p) => p.transferFrom))) {
    const team = first.filter((p) => p.transferFrom === school);
    assert.equal(team.length, school === "Alpha CPU" ? 6 : 2);
    assert.equal(new Set(team.map((p) => p.positionGroup)).size, team.length);
    assert.deepEqual(team.map((p) => p.position), school === "Alpha CPU"
      ? ["QB", "HB", "WR", "TE", "LT", "CB"]
      : ["QB", "HB"]);
  }
  assert.ok(first.every((p) => p.prospectKey > 3));
});

test("simulated portal copies real fields from the roster row", () => {
  const input = fixture();
  const row = input.players[0];
  const p = plain(buildSimulatedPortalProspects(input)).find((x) => x.prospectKey === row.player_key);
  assert.ok(p);
  assert.equal(p.name, row.first_name + " " + row.last_name);
  assert.equal(p.firstName, row.first_name);
  assert.equal(p.lastName, row.last_name);
  assert.equal(p.position, row.position);
  assert.equal(p.archetype, row.archetype);
  assert.equal(p.overall, row.overall);
  assert.equal(p.classLabel, row.class_year);
  assert.equal(p.classYear, "JR");
  assert.equal(p.yearsOfEligibility, parseClassYearAndEligibility(row.class_year).yearsOfEligibility);
  assert.equal(p.devTrait, row.dev_trait);
  assert.deepEqual(p.ratings, row.ratings);
  assert.deepEqual(p.abilities, row.abilities);
  assert.equal(p.skillCapHeadroom, 8);
  assert.equal(p.transferFrom, "Member 1");
  assert.equal(p.transferFromUserTeam, true);
  assert.equal(p.rosterMatched, true);
  assert.equal(p.rosterMatchSeasonNote, "Ratings as of Week 9");
});

test("simulated portal leaves unavailable fields empty", () => {
  const input = fixture();
  const p = plain(buildSimulatedPortalProspects({
    ...input,
    players: [{ player_key: 5, team_key: 9, name: "Minimal Player", position: "QB", overall: 80 }],
  }))[0];
  assert.equal(p.name, "Minimal Player");
  assert.equal(p.firstName, "");
  assert.equal(p.lastName, "");
  assert.equal(p.archetype, "");
  assert.equal(p.classLabel, "");
  assert.equal(p.stars, 0);
  for (const key of ["nationalRank", "positionRank", "stateRank", "height", "weight", "devTrait", "skillCapHeadroom"]) {
    assert.equal(p[key], null, key);
  }
  assert.equal(p.hometown, "");
  assert.equal(p.state, "");
  assert.deepEqual(p.ratings, {});
  assert.deepEqual(p.abilities, []);
  assert.deepEqual(p.topSchools, []);
  assert.deepEqual(p.memberSchoolsInRace, []);
  assert.equal(p.dealbreaker, "None listed");
  assert.equal(p.transferFromUserTeam, false);
});

test("simulated portal copies hometown, height and weight when present and leaves missing ones empty", () => {
  const input = fixture();
  const base = { team_key: 9, position: "QB", overall: 80 };
  const present = plain(buildSimulatedPortalProspects({
    ...input,
    players: [{ ...base, player_key: 6, name: "Present Player", hometown: "Duncanville", height: 75, weight: 201 }],
  }))[0];
  assert.equal(present.hometown, "Duncanville");
  assert.equal(present.height, 75);
  assert.equal(present.weight, 201);

  for (const missing of [{}, { hometown: null, height: null, weight: null }, { hometown: "", height: 0, weight: 0 }]) {
    const p = plain(buildSimulatedPortalProspects({
      ...input,
      players: [{ ...base, player_key: 7, name: "Missing Player", ...missing }],
    }))[0];
    assert.equal(p.hometown, "");
    assert.equal(p.height, null);
    assert.equal(p.weight, null);
  }
});

test("demo selection uses roster rows and falls back to the sample demo", async () => {
  const { selectPortalDemoProspects } = loader.load("lib/portalScout/service.ts");
  const input = fixture();
  const simulated = plain(selectPortalDemoProspects(input));
  assert.equal(simulated.demoKind, "simulated_real");
  assert.equal(simulated.prospects.length, 20);
  const fallback = plain(selectPortalDemoProspects({ ...input, players: [] }));
  assert.equal(fallback.demoKind, "sample");
  assert.deepEqual(fallback.prospects, plain(buildDemoPortalProspects(input.memberByTeamName)));
  assert.equal(fallback.prospects.length, 24);
});

test("fit and NIL compute for simulated prospects", () => {
  const needs = analyzeRosterNeeds([]);
  for (const prospect of buildSimulatedPortalProspects(fixture())) {
    const compatibility = evaluateDealbreakerCompatibility({
      dealbreaker: prospect.dealbreaker,
      position: prospect.position,
      archetype: prospect.archetype,
      teamKey: 1,
      teamName: "Member 1",
      conference: null,
      snapshots: { recruits: [], schoolGrades: [], playingStyleGrades: [], proPotentialGrades: [] },
    });
    const fit = computePortalFit({ prospect, positionNeeds: needs, compatibility, upsideWeight: 50, coachTeamKey: 1 });
    for (const key of ["valueScore", "fitScore", "opportunityScore", "scoutScore"]) {
      assert.ok(Number.isFinite(fit[key]), key);
    }
    assert.equal(prospect.expectedNil, computeExpectedNil({
      stars: 0,
      overall: prospect.overall,
      positionGroup: prospect.positionGroup,
      classYear: prospect.classYear,
      transfer: true,
    }));
    assert.ok(prospect.expectedNil > 0);
    assert.equal(prospect.desiredNil, prospect.expectedNil);
    assert.equal(prospect.nilBudgetFit, "fair");
    assert.equal(prospect.nilBudgetFitLabel, "Fair NIL");
  }
});

test("portal demo labels distinguish simulated real players from the sample", () => {
  const real = plain(getPortalDemoLabels("simulated_real", "Week 9", 20));
  assert.equal(real.header, "Simulated Portal: Real League Players");
  assert.equal(real.chip, "Simulated Portal");
  assert.equal(real.mode, "Simulated Portal");
  assert.equal(real.subline, "20 real players from our last roster sync (Week 9), placed in a pretend portal so you can check names, ratings and schools against the game. None of them are actually in the portal.");
  assert.equal(real.accuracy, "Names, positions, ratings, dev traits and schools come from the game data. Fit scores, NIL and scout notes are our estimates.");
  const sample = plain(getPortalDemoLabels("sample"));
  assert.equal(sample.header, "Portal Scout");
  assert.equal(sample.chip, "Offseason Demo Mode (Sample Portal Class)");
  assert.equal(sample.mode, "Portal Demo Mode");
  assert.equal(sample.banner, "Offseason Demo Mode (24 sample portal transfers)");
  assert.equal(sample.subline, null);
  assert.equal(sample.accuracy, null);
});
