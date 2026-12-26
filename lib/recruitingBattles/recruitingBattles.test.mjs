import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const mod = loader.load("lib/recruitingBattles/compute.ts");
const { computeRecruitingBattles, filterBattleMembers, filterHeadToHead, headToHeadTally } = mod;

const MEMBERS = [
  { coachName: "Rob", teamName: "Alabama", userName: "RibFalcon" },
  { coachName: "Al", teamName: "Oregon", userName: "Alonius38" },
  { coachName: "Tony", teamName: "Clemson", userName: "vAutoBoard" },
  { coachName: "Kevin", teamName: "Ohio State", userName: "Buckeye3333" },
  { coachName: "Grice", teamName: "Miami", userName: "Dodgerblue2544" },
  { coachName: "Derek", teamName: "Georgia", userName: "HookJamORWeasel" },
  { coachName: "JPATT", teamName: "Texas", userName: "I Jpatt I" },
  { coachName: "pc-sync-01", teamName: "North Dakota State", userName: "pc-sync-01" },
];

let key = 1;
function recruit(overrides) {
  return {
    prospect_key: key++,
    first_name: "Test",
    last_name: "Recruit" + key,
    position: "WR",
    stars: 4,
    national_rank: 100,
    stage: "Open",
    committed: false,
    signed: false,
    school: null,
    dealbreaker: "Playing Style",
    top_schools: [],
    transfer: false,
    ...overrides,
  };
}
function school(name, influence, weekly = influence) {
  return { name, influence, influence_this_week: weekly };
}

test("member filter drops the sync account and North Dakota State", () => {
  const members = filterBattleMembers(MEMBERS);
  assert.equal(members.length, 7);
  assert.ok(!members.some((m) => m.teamName === "North Dakota State"));
  assert.ok(!members.some((m) => /pc-sync-01/i.test(m.coachName)));
  assert.deepEqual(
    members.map((m) => m.coachName),
    ["Rob", "Al", "Tony", "Kevin", "Grice", "Derek", "JPATT"],
  );
});

test("contested detection needs two or more member schools", () => {
  const contested = recruit({ top_schools: [school("Ohio State", 176), school("Georgia", 168), school("Notre Dame", 137)] });
  const oneMember = recruit({ top_schools: [school("Texas", 150), school("LSU", 140), school("USC", 120)] });
  const cpuOnly = recruit({ top_schools: [school("LSU", 150), school("USC", 140)] });
  const ndsu = recruit({ top_schools: [school("North Dakota State", 150), school("Oregon", 140)] });
  const result = computeRecruitingBattles({ members: MEMBERS, current: [contested, oneMember, cpuOnly, ndsu] });
  assert.equal(result.battles.length, 1);
  assert.equal(result.battles[0].recruitKey, contested.prospect_key);
  assert.deepEqual(result.battles[0].schools.map((s) => s.coachName), ["Kevin", "Derek"]);
  assert.deepEqual(result.battles[0].leaderCoachNames, ["Kevin"]);
  assert.equal(result.battles[0].margin, 8);
});

test("member-only framing: CPU schools are never chasers, only named when they lead", () => {
  const cpuLeads = recruit({
    stars: 5,
    top_schools: [school("Notre Dame", 200), school("Clemson", 150), school("Miami", 140), school("LSU", 130)],
  });
  const memberLeads = recruit({ top_schools: [school("Alabama", 180), school("LSU", 170), school("Texas", 120)] });
  const result = computeRecruitingBattles({ members: MEMBERS, current: [cpuLeads, memberLeads] });
  const a = result.battles.find((b) => b.recruitKey === cpuLeads.prospect_key);
  const b = result.battles.find((b) => b.recruitKey === memberLeads.prospect_key);
  assert.deepEqual(a.schools.map((s) => s.teamName), ["Clemson", "Miami"]);
  assert.deepEqual(a.cpuLeader, { teamName: "Notre Dame", influence: 200 });
  assert.equal(b.cpuLeader, null);
  assert.ok(!b.schools.some((s) => s.teamName === "LSU"));
  const text = JSON.stringify(result);
  assert.ok(!/pc-sync-01/i.test(text));
  assert.ok(!/playing style/i.test(text));
  assert.ok(!/dealbreaker|deal breaker/i.test(text));
});

test("ties for the lead are reported as tied", () => {
  const tied = recruit({ top_schools: [school("Oregon", 150), school("Texas", 150), school("Alabama", 100)] });
  const result = computeRecruitingBattles({ members: MEMBERS, current: [tied] });
  assert.equal(result.battles[0].leaderTied, true);
  assert.deepEqual(result.battles[0].leaderCoachNames, ["Al", "JPATT"]);
});

test("without a previous week, movement uses influence gained this week", () => {
  const r = recruit({ top_schools: [school("Georgia", 120, 30), school("Alabama", 110, 45)] });
  const result = computeRecruitingBattles({ members: MEMBERS, current: [r] });
  const b = result.battles[0];
  assert.equal(result.hasPreviousWeek, false);
  assert.equal(b.schools[0].delta, null);
  assert.deepEqual(b.gainedCoachNames, ["Rob"]);
  assert.equal(b.gainedAmount, 45);
  assert.equal(b.isFlip, false);
  assert.equal(b.isNewBattle, false);
});

test("week over week deltas, flips and new battles", () => {
  const flipPrev = recruit({ top_schools: [school("Ohio State", 150), school("Georgia", 140)] });
  const flipNow = { ...flipPrev, top_schools: [school("Georgia", 190, 50), school("Ohio State", 170, 20)] };

  const newPrev = recruit({ top_schools: [school("Oregon", 100), school("USC", 90)] });
  const newNow = { ...newPrev, top_schools: [school("Oregon", 130, 30), school("Clemson", 110, 110)] };

  const steadyPrev = recruit({ top_schools: [school("Alabama", 100), school("Texas", 90), school("Miami", 80)] });
  const steadyNow = { ...steadyPrev, top_schools: [school("Alabama", 120, 20), school("Texas", 85, 0), school("Miami", 95, 15)] };

  const result = computeRecruitingBattles({
    members: MEMBERS,
    current: [flipNow, newNow, steadyNow],
    previous: [flipPrev, newPrev, steadyPrev],
  });
  assert.equal(result.hasPreviousWeek, true);

  const flip = result.battles.find((b) => b.recruitKey === flipPrev.prospect_key);
  assert.equal(flip.isFlip, true);
  assert.equal(flip.flipFromCoachName, "Kevin");
  assert.equal(flip.flipToCoachName, "Derek");
  assert.equal(flip.schools.find((s) => s.coachName === "Derek").delta, 50);
  assert.equal(flip.schools.find((s) => s.coachName === "Kevin").delta, 20);

  const fresh = result.battles.find((b) => b.recruitKey === newPrev.prospect_key);
  assert.equal(fresh.isNewBattle, true);
  assert.equal(fresh.schools.find((s) => s.coachName === "Tony").enteredThisWeek, true);
  assert.equal(fresh.schools.find((s) => s.coachName === "Tony").delta, 110);

  const steady = result.battles.find((b) => b.recruitKey === steadyPrev.prospect_key);
  assert.equal(steady.isFlip, false);
  assert.equal(steady.isNewBattle, false);
  assert.equal(steady.schools.find((s) => s.coachName === "JPATT").delta, -5);
  assert.deepEqual(steady.lostCoachNames, ["JPATT"]);
  assert.deepEqual(steady.gainedCoachNames, ["Rob"]);
  assert.equal(result.counts.flips, 1);
  assert.equal(result.counts.newBattles, 1);
});

test("a commit that moves between member schools counts as a flip", () => {
  const prev = recruit({ committed: true, stage: "Committed", school: { name: "Texas" }, top_schools: [school("Texas", 600), school("Oregon", 300)] });
  const now = { ...prev, school: { name: "Oregon" }, top_schools: [school("Oregon", 700), school("Texas", 300)] };
  const result = computeRecruitingBattles({ members: MEMBERS, current: [now], previous: [prev] });
  assert.equal(result.battles.length, 1);
  assert.equal(result.battles[0].isFlip, true);
  assert.equal(result.battles[0].flipFromCoachName, "JPATT");
  assert.equal(result.battles[0].flipToCoachName, "Al");
  assert.deepEqual(result.battles[0].committedTo, { teamName: "Oregon", coachName: "Al" });
});

test("head to head keeps battles where both coaches are chasing", () => {
  const both = recruit({ top_schools: [school("Alabama", 150), school("Texas", 140)] });
  const one = recruit({ top_schools: [school("Alabama", 150), school("Oregon", 140)] });
  const result = computeRecruitingBattles({ members: MEMBERS, current: [both, one] });
  const h2h = filterHeadToHead(result.battles, "Rob", "JPATT");
  assert.equal(h2h.length, 1);
  assert.equal(h2h[0].recruitKey, both.prospect_key);
  assert.deepEqual(headToHeadTally(result.battles, "Rob", "JPATT"), { aLeads: 1, bLeads: 0, tied: 0 });
  assert.equal(filterHeadToHead(result.battles, "Rob", "Rob").length, 0);
});

test("battle of the week blurb is deterministic and avoids banned wording", () => {
  const a = recruit({ stars: 5, position: "DT", first_name: "Javier", last_name: "Gaither", top_schools: [school("Ohio State", 176), school("Georgia", 168), school("Texas", 159)] });
  const b = recruit({ stars: 3, top_schools: [school("Alabama", 100), school("Oregon", 60)] });
  const r1 = computeRecruitingBattles({ members: MEMBERS, current: [a, b] });
  const r2 = computeRecruitingBattles({ members: MEMBERS, current: [a, b] });
  assert.equal(r1.battleOfTheWeek.recruitKey, a.prospect_key);
  assert.equal(r1.battleOfTheWeek.blurb, r2.battleOfTheWeek.blurb);
  assert.match(r1.battleOfTheWeek.blurb, /Javier Gaither/);
  assert.match(r1.battleOfTheWeek.blurb, /Kevin leads Derek by 8/);
  assert.ok(!/--|\u2014|\u2013/.test(r1.battleOfTheWeek.blurb));
});
