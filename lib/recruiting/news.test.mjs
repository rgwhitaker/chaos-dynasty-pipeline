import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, deps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const mod = { exports };
  vm.runInThisContext(`(function(exports, require, module) {${compiled}\n})`)(
    exports,
    (name) => {
      if (name in deps) return deps[name];
      throw new Error(`Unexpected dependency: ${name}`);
    },
    mod,
  );
  return mod.exports;
}

const namesMod = loadTs("./names.ts");
const newsMod = loadTs("./news.ts", { "./names": namesMod });

const leagueTeams = [
  { teamKey: 1, teamName: "Ohio State", ownerName: "Rob" },
  { teamKey: 2, teamName: "Miami", ownerName: "Chris" },
  { teamKey: 3, teamName: "Miami (OH)", ownerName: "Alex" },
];

function makeSnapshot(overrides = {}) {
  return {
    leagueId: 42,
    dataVersion: 10,
    period: { id: 5, season: 2027, season_text: "2027 Wk 4", first_seen_at: "", last_seen_at: "" },
    season: 2027,
    classYear: 2028,
    classes: [
      {
        rank: 1, conference_rank: 1, team_key: 99, name: "Georgia", nickname: "Bulldogs",
        conference: "SEC", class_year: 2028, points: 320.5,
        commits: { five_star: 3, four_star: 10, three_star: 5, two_star: 0, one_star: 0, total: 18 },
        nil_committed: 500, prestige_stars: 5, user_team: false,
      },
      {
        rank: 12, conference_rank: 3, team_key: 1, name: "Ohio State", nickname: "Buckeyes",
        conference: "Big Ten", class_year: 2028, points: 285.4,
        commits: { five_star: 1, four_star: 6, three_star: 4, two_star: 0, one_star: 0, total: 11 },
        nil_committed: 400, prestige_stars: 5, user_team: true,
      },
      {
        rank: 20, conference_rank: 4, team_key: 2, name: "Miami", nickname: "Hurricanes",
        conference: "ACC", class_year: 2028, points: 240.0,
        commits: { five_star: 0, four_star: 5, three_star: 7, two_star: 0, one_star: 0, total: 12 },
        nil_committed: 300, prestige_stars: 4, user_team: true,
      },
      {
        rank: 55, conference_rank: 1, team_key: 3, name: "Miami (OH)", nickname: "RedHawks",
        conference: "MAC", class_year: 2028, points: 145.0,
        commits: { five_star: 0, four_star: 1, three_star: 9, two_star: 2, one_star: 0, total: 12 },
        nil_committed: 100, prestige_stars: 3, user_team: true,
      },
    ],
    recruits: [
      {
        prospect_key: 100, name: "Marcus Vance", first_name: "Marcus", last_name: "Vance",
        position: "QB", archetype: "Field General", stars: 5, national_rank: 3, position_rank: 1, state_rank: 1,
        hometown: "Columbus", state: "OH", height: 75, weight: 215, class: "HS", stage: "Committed",
        committed: true, signed: false, school: { team_id: 1, name: "Ohio State" }, dev_trait: null,
        desired_nil: 100, dealbreaker: "Pro Potential", top_schools: [{ team_id: 1, name: "Ohio State", influence: 100 }],
        transfer: false, transfer_from: null,
      },
      {
        prospect_key: 101, name: "Devon Brooks", first_name: "Devon", last_name: "Brooks",
        position: "WR", archetype: "Deep Threat", stars: 5, national_rank: 7, position_rank: 2, state_rank: 1,
        hometown: "Miami", state: "FL", height: 73, weight: 195, class: "HS", stage: "Battle",
        committed: false, signed: false, school: null, dev_trait: null,
        desired_nil: 90, dealbreaker: "Playing Time",
        top_schools: [
          { team_id: 1, name: "Ohio State", influence: 70 },
          { team_id: 2, name: "Miami", influence: 68 },
        ],
        transfer: false, transfer_from: null,
      },
      {
        prospect_key: 102, name: "Jalen Carter", first_name: "Jalen", last_name: "Carter",
        position: "CB", archetype: "Man", stars: 4, national_rank: 12, position_rank: 3, state_rank: 2,
        hometown: "Tampa", state: "FL", height: 72, weight: 190, class: "TR (JR)", stage: "Signed",
        committed: true, signed: true, school: { team_id: 2, name: "Miami" }, dev_trait: "Star",
        desired_nil: 80, dealbreaker: "", top_schools: [],
        transfer: true, transfer_from: { team_id: 99, name: "Georgia" },
      },
      {
        prospect_key: 103, name: "Three Star Battle", first_name: "Three", last_name: "Star",
        position: "LB", archetype: "Run Stopper", stars: 3, national_rank: 450, position_rank: 30, state_rank: 20,
        hometown: "Akron", state: "OH", height: 73, weight: 225, class: "HS", stage: "Top 3",
        committed: false, signed: false, school: null, dev_trait: null,
        desired_nil: 10, dealbreaker: "",
        top_schools: [
          { team_id: 1, name: "Ohio State", influence: 50 },
          { team_id: 3, name: "Miami (OH)", influence: 48 },
        ],
        transfer: false, transfer_from: null,
      },
    ],
    events: [
      {
        kind: "commit", period_id: 5, season_text: "2027 Wk 4", prospect_key: 100,
        name: "Marcus Vance", position: "QB", stars: 5, national_rank: 3,
        school: { team_id: 1, name: "Ohio State" }, previous_school: "Miami",
        transfer: false,
      },
      {
        kind: "decommit", period_id: 5, season_text: "2027 Wk 4", prospect_key: 200,
        name: "Tyler Reed", position: "DE", stars: 4, national_rank: 85,
        school: null, previous_school: "Miami (OH)", transfer: false,
      },
      {
        kind: "commit", period_id: 5, season_text: "2027 Wk 4", prospect_key: 300,
        name: "CPU Commit", position: "K", stars: 5, national_rank: 1,
        school: { team_id: 99, name: "Georgia" }, transfer: false,
      },
      {
        kind: "sign", period_id: 5, season_text: "2027 Wk 4", prospect_key: 102,
        name: "Jalen Carter", position: "CB", stars: 4, national_rank: 12,
        school: { team_id: 2, name: "Miami" }, transfer: true, transfer_from: "Georgia",
      },
    ],
    ...overrides,
  };
}

test("league standings include only league teams sorted by national rank with rankDelta", () => {
  const h = newsMod.buildRecruitingHighlights(makeSnapshot(), leagueTeams, {
    seenEventKeys: new Set(),
    previousRanks: new Map([[1, 15], [2, 18]]),
  });
  assert.equal(h.available, true);
  assert.deepEqual(h.leagueStandings.map((s) => s.teamKey), [1, 2, 3]);
  assert.equal(h.leagueStandings[0].rankDelta, 3);  // 15 - 12 = +3
  assert.equal(h.leagueStandings[1].rankDelta, -2); // 18 - 20 = -2
  assert.equal(h.leagueStandings[2].rankDelta, undefined);
  assert.equal(h.nationalTop[0].teamName, "Georgia");
});

test("recruitingEventKey is stable and differs across kind, period, and school", () => {
  const base = {
    kind: "commit", period_id: 5, season_text: "Wk 4", prospect_key: 100,
    name: "A", position: "QB", stars: 5, national_rank: 1,
    school: { team_id: 1, name: "Ohio State" }, transfer: false,
  };
  const k1 = newsMod.recruitingEventKey(2027, base);
  const k2 = newsMod.recruitingEventKey(2027, { ...base, kind: "decommit", school: null });
  const k3 = newsMod.recruitingEventKey(2027, { ...base, period_id: 6 });
  const k4 = newsMod.recruitingEventKey(2027, { ...base, school: { team_id: 2, name: "Miami" } });
  assert.equal(k1, "2027:5:100:commit:1");
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.notEqual(k1, k4);
});

test("flips, decommits, ambiguous names, CPU filtering, and seen-key exclusion", () => {
  const snap = makeSnapshot();
  const seenKey = newsMod.recruitingEventKey(2027, snap.events[3]); // Jalen Carter seen
  const h = newsMod.buildRecruitingHighlights(snap, leagueTeams, {
    seenEventKeys: new Set([seenKey]),
  });

  // CPU commit (300) and seen commit (102) are excluded
  assert.equal(h.newEvents.length, 2);
  const flip = h.newEvents.find((e) => e.prospectKey === 100);
  assert.equal(flip.kind, "flip");
  assert.equal(flip.isLeagueTeam, true);
  assert.equal(flip.previousIsLeagueTeam, true);
  assert.equal(flip.previousTeamName, "Miami");
  assert.equal(h.flips.length, 1);

  const decommit = h.newEvents.find((e) => e.prospectKey === 200);
  assert.equal(decommit.kind, "decommit");
  assert.equal(decommit.previousIsLeagueTeam, true);
  assert.equal(decommit.previousTeamName, "Miami (OH)");

  // Ambiguous names check
  assert.equal(namesMod.matchLeagueTeamByName("Miami", leagueTeams)?.teamKey, 2);
  assert.equal(namesMod.matchLeagueTeamByName("Miami (OH)", leagueTeams)?.teamKey, 3);
  assert.equal(namesMod.matchLeagueTeamByName("Miami Ohio", leagueTeams)?.teamKey, 3);
  assert.equal(namesMod.matchLeagueTeamByName("Ohio State Buckeyes", leagueTeams)?.teamKey, 1);
});

test("battles, team boards, and transfer_from are structured accurately", () => {
  const snap = makeSnapshot();
  const h = newsMod.buildRecruitingHighlights(snap, leagueTeams, {
    seenEventKeys: new Set(),
  });
  // Only 4*/5* uncommitted with >= 2 league schools qualify (excludes 3* recruit 103)
  assert.equal(h.battles.length, 1);
  assert.equal(h.battles[0].prospectKey, 101);
  assert.deepEqual(h.battles[0].leagueSchools.map((s) => s.teamKey), [1, 2]);

  // Team boards split commits and targets
  assert.deepEqual(h.teamBoards[1].commits.map((r) => r.prospect_key), [100]);
  assert.deepEqual(h.teamBoards[1].targets.map((r) => r.prospect_key), [101, 103]);
  assert.deepEqual(h.teamBoards[2].commits.map((r) => r.prospect_key), [102]);
  assert.equal(h.teamBoards[2].commits[0].transfer_from?.name, "Georgia");

  // Transfer event keeps transferFrom
  const transferEvent = h.newEvents.find((e) => e.prospectKey === 102);
  assert.equal(transferEvent.transfer, true);
  assert.equal(transferEvent.transferFrom, "Georgia");
});

test("formatRecruitingNewsletterSection handles unavailable and stays within 1,900 chars", () => {
  const empty = newsMod.buildRecruitingHighlights(
    makeSnapshot({ classes: [], recruits: [], events: [] }),
    leagueTeams,
    { seenEventKeys: new Set() },
  );
  assert.equal(empty.available, false);
  assert.equal(newsMod.formatRecruitingNewsletterSection(empty), "");

  const h = newsMod.buildRecruitingHighlights(makeSnapshot(), leagueTeams, {
    seenEventKeys: new Set(),
    previousRanks: new Map([[1, 15]]),
  });
  const md = newsMod.formatRecruitingNewsletterSection(h);
  assert.ok(md.length > 0 && md.length <= 1900);
  assert.match(md, /#12 Ohio State \(Rob\) — 285\.4 pts/);
  assert.match(md, /▲3/);
  assert.match(md, /Marcus Vance/);
  assert.match(md, /Devon Brooks/);
});

test("commits, flips, battles, and team boards match by school name when team_id differs from team_key", () => {
  const snap = makeSnapshot();
  // Recruiting endpoints use ids that diverge from member team_key values.
  const diverged = (name) => ({ "Ohio State": 9001, Miami: 9002, "Miami (OH)": 9003 })[name];
  snap.recruits = snap.recruits.map((r) => ({
    ...r,
    school: r.school ? { team_id: diverged(r.school.name), name: r.school.name } : null,
    top_schools: (r.top_schools ?? []).map((t) => ({ ...t, team_id: diverged(t.name) ?? 9500 })),
  }));
  snap.events = snap.events.map((e) => ({
    ...e,
    school: e.school ? { team_id: diverged(e.school.name) ?? 9999, name: e.school.name } : null,
  }));
  // Sanity: none of the diverged ids collide with league team keys.
  for (const r of snap.recruits) {
    if (r.school) assert.ok(![1, 2, 3].includes(r.school.team_id));
  }

  const h = newsMod.buildRecruitingHighlights(snap, leagueTeams, { seenEventKeys: new Set() });

  // Commits + flips: destination resolved to the canonical league teamKey/teamName.
  const flip = h.newEvents.find((e) => e.prospectKey === 100);
  assert.equal(flip.kind, "flip");
  assert.equal(flip.teamKey, 1);
  assert.equal(flip.teamName, "Ohio State");
  assert.equal(flip.isLeagueTeam, true);
  const signed = h.newEvents.find((e) => e.prospectKey === 102);
  assert.equal(signed.teamKey, 2);
  assert.equal(signed.isLeagueTeam, true);
  const cpu = h.newEvents.find((e) => e.prospectKey === 300);
  assert.equal(cpu, undefined);
  assert.equal(h.newEvents.length, 3);

  // Battles: top_schools matched by name.
  assert.equal(h.battles.length, 1);
  assert.deepEqual(h.battles[0].leagueSchools.map((s) => s.teamKey), [1, 2]);
  assert.deepEqual(h.battles[0].leagueSchools.map((s) => s.teamName), ["Ohio State", "Miami"]);

  // Team boards keyed by canonical league teamKey.
  assert.deepEqual(h.teamBoards[1].commits.map((r) => r.prospect_key), [100]);
  assert.deepEqual(h.teamBoards[1].targets.map((r) => r.prospect_key), [101, 103]);
  assert.deepEqual(h.teamBoards[2].commits.map((r) => r.prospect_key), [102]);
});
