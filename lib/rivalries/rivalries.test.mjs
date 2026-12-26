import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const { buildRivalries, defaultRivalryNames, rivalryKey } = loader.load("lib/rivalries/compute.ts");

const coaches = [
  { discordUserId: "d-rob", slug: "rob", displayName: "Rob", teamName: "Alabama", memberUserId: 1 },
  { discordUserId: "d-derek", slug: "derek", displayName: "Derek", teamName: "Georgia", memberUserId: 2 },
  { discordUserId: "d-jpatt", slug: "jpatt", displayName: "JPATT", teamName: "Texas", memberUserId: 3 },
  { discordUserId: "d-sync", slug: "pc-sync-01", displayName: "pc-sync-01", teamName: "Sync", memberUserId: 9 },
];

function game(key, week, a, b, sa, sb, extra = {}) {
  const winnerIndex = sa === sb ? 0 : sa > sb ? 1 : 2;
  return {
    gameKey: key, season: 2026, stage: 0, week, weekLabel: "Week " + (week - 1),
    memberA: a, memberB: b, teamA: "Team" + a, teamB: "Team" + b, scoreA: sa, scoreB: sb, winnerIndex, ...extra,
  };
}

const find = (list, x, y) => list.find((r) => r.key === rivalryKey(x, y));

test("every pair of member coaches is a rivalry and pc-sync-01 is excluded", () => {
  const list = buildRivalries({ coaches, meetings: [], upcoming: [] });
  assert.equal(list.length, 3);
  assert.ok(list.every((r) => !r.key.includes("sync")));
  const dj = find(list, "d-derek", "d-jpatt");
  assert.equal(dj.meetings, 0);
  assert.equal(dj.trophyHolderDiscordId, null);
  assert.match(dj.trophyNote, /first meeting/);
});

test("series record, streak, last meeting and biggest win", () => {
  const meetings = [
    game("g1", 3, 2, 3, 20, 10),
    game("g2", 6, 3, 2, 31, 28),
    game("g3", 9, 2, 3, 45, 14),
    game("g4", 12, 2, 3, 24, 21),
  ];
  const r = find(buildRivalries({ coaches, meetings, upcoming: [] }), "d-derek", "d-jpatt");
  const derekFirst = r.coaches[0].discordUserId === "d-derek";
  assert.equal(r.meetings, 4);
  assert.equal(r.seriesRecord, derekFirst ? "3-1" : "1-3");
  assert.equal(r.seriesLeaderDiscordId, "d-derek");
  assert.equal(r.streakText, "Derek has won 2 straight");
  assert.equal(r.lastMeeting.gameKey, "g4");
  assert.equal(r.biggestWin.gameKey, "g3");
  assert.equal(r.biggestWin.margin, 31);
  assert.equal(r.trophyHolderDiscordId, "d-derek");
});

test("trophy goes to the winner of the most recent meeting and a tie keeps the previous holder", () => {
  const base = [game("g1", 3, 2, 3, 20, 10), game("g2", 6, 3, 2, 30, 10)];
  let r = find(buildRivalries({ coaches, meetings: base, upcoming: [] }), "d-derek", "d-jpatt");
  assert.equal(r.trophyHolderDiscordId, "d-jpatt");

  r = find(buildRivalries({ coaches, meetings: [...base, game("g3", 8, 2, 3, 17, 17)], upcoming: [] }), "d-derek", "d-jpatt");
  assert.equal(r.trophyHolderDiscordId, "d-jpatt");
  assert.match(r.trophyNote, /tie/);
  assert.equal(r.streakText, "Last meeting ended in a tie");

  r = find(buildRivalries({ coaches, meetings: [game("t1", 2, 2, 3, 7, 7)], upcoming: [] }), "d-derek", "d-jpatt");
  assert.equal(r.trophyHolderDiscordId, null);
});

test("rivalries follow the coach across member id changes and mark the next meeting", () => {
  const moved = coaches.map((c) => (c.discordUserId === "d-derek" ? { ...c, memberUserId: 22, teamName: "Auburn" } : c));
  const meetings = [game("old", 3, 2, 3, 20, 10, { discordA: "d-derek", discordB: "d-jpatt" })];
  const upcoming = [{ season: 2027, week: 3, weekLabel: "Week 2", memberA: 22, memberB: 3, teamA: "Auburn", teamB: "Texas" }];
  const list = buildRivalries({ coaches: moved, meetings, upcoming });
  const r = find(list, "d-derek", "d-jpatt");
  assert.equal(r.meetings, 1);
  assert.equal(r.trophyHolderDiscordId, "d-derek");
  assert.equal(r.nextMeeting.weekLabel, "Week 2");
  assert.equal(list[0].key, r.key);
});

test("names are deterministic and Commissioner renames win", () => {
  const key = rivalryKey("d-derek", "d-jpatt");
  assert.deepEqual(defaultRivalryNames(key, "Georgia", "Texas"), defaultRivalryNames(key, "Texas", "Georgia"));
  const plain = find(buildRivalries({ coaches, meetings: [], upcoming: [] }), "d-derek", "d-jpatt");
  assert.equal(plain.renamed, false);
  const renamed = find(
    buildRivalries({ coaches, meetings: [], upcoming: [], renames: [{ rivalryKey: key, rivalryName: "The Peach State Brawl", trophyName: null }] }),
    "d-derek",
    "d-jpatt",
  );
  assert.equal(renamed.rivalryName, "The Peach State Brawl");
  assert.equal(renamed.trophyName, plain.defaultTrophyName);
  assert.equal(renamed.renamed, true);
});
