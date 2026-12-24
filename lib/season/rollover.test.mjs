import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "./testLoader.mjs";

const loader = createTsLoader();
const rollover = loader.load("lib/season/rollover.ts");
const elo = loader.load("lib/elo.ts");
const rss = loader.load("lib/blitzRoom/rss.ts");

test("Elo offseason carryover defaults to pure carryover (factor 0) and reversion helper matches math", () => {
  assert.equal(rollover.ELO_OFFSEASON_REVERSION, 0);
  /* Default: pure carryover unchanged */
  assert.equal(rollover.applyEloOffseasonReversion(1700), 1700);
  assert.equal(rollover.applyEloOffseasonReversion(1350), 1350);
  /* Explicit factor 0.25 math */
  assert.equal(rollover.applyEloOffseasonReversion(1700, 0.25), 1650);
  assert.equal(rollover.applyEloOffseasonReversion(1500, 0.25), 1500);
  assert.equal(rollover.applyEloOffseasonReversion(1350, 0.25), 1388);
  assert.equal(rollover.applyEloOffseasonReversion(1612.4, 0), 1612);
  assert.equal(Number.isInteger(rollover.applyEloOffseasonReversion(1350, 0.25)), true);
});

test("replayEloGames carries ratings unchanged across season boundaries by default", () => {
  const coaches = [
    { discordUserId: "d1", coachName: "Rob", userName: "RibFalcon" },
    { discordUserId: "d2", coachName: "Al", userName: "Alonius38" },
  ];
  const games = [
    {
      gameKey: "g1",
      season: 2026,
      stage: 0,
      week: 1,
      weekLabel: "Week 0",
      sideOne: { discordUserId: "d1", coachName: "Rob", team: "Alabama" },
      sideTwo: { discordUserId: "d2", coachName: "Al", team: "Oregon" },
      winner: 1,
    },
    {
      gameKey: "g2",
      season: 2027,
      stage: 0,
      week: 1,
      weekLabel: "Week 0",
      sideOne: { discordUserId: "d1", coachName: "Rob", team: "Alabama" },
      sideTwo: { discordUserId: "d2", coachName: "Al", team: "Oregon" },
      winner: 1,
    },
  ];

  const replay = elo.replayEloGames(games, coaches, 24);
  const s1RobAfter = replay.history.find((h) => h.gameKey === "g1" && h.playerKey === "discord:d1").ratingAfter;
  const s2RobBefore = replay.history.find((h) => h.gameKey === "g2" && h.playerKey === "discord:d1").ratingBefore;
  assert.equal(s2RobBefore, s1RobAfter, "Season 2 starting rating must equal Season 1 ending rating (pure carryover)");
});

test("narrative carryover applies 4-episode grudge/storyline window and 2-episode running joke window", () => {
  const plan = rollover.planNarrativeCarryover([
    {
      id: "g-recent",
      type: "grudge",
      status: "active",
      subjectCoach: "Rob",
      title: "SEC Title Rematch",
      detail: "Still heated",
      episodesSinceLastReference: 3,
    },
    {
      id: "g-stale",
      type: "grudge",
      status: "active",
      subjectCoach: "Rob",
      title: "Old Grudge",
      detail: "Faded",
      episodesSinceLastReference: 4,
    },
    {
      id: "s-recent",
      type: "storyline",
      status: "active",
      subjectCoach: "Al",
      title: "Oregon Dynasty",
      detail: "Active arc",
      episodesSinceLastReference: 2,
    },
    {
      id: "j-recent",
      type: "running_joke",
      status: "active",
      subjectCoach: "Grice",
      title: "Truck Stop",
      detail: "Still funny",
      episodesSinceLastReference: 1,
    },
    {
      id: "j-stale",
      type: "running_joke",
      status: "active",
      subjectCoach: "Grice",
      title: "Stale Bit",
      detail: "3 episodes ago",
      episodesSinceLastReference: 3,
    },
    {
      id: "resolved-one",
      type: "grudge",
      status: "resolved",
      subjectCoach: "Kevin",
      title: "Settled",
      detail: "Done",
      episodesSinceLastReference: 0,
    },
  ]);

  assert.deepEqual(
    plan.carryOver.map((n) => n.id),
    ["g-recent", "s-recent", "j-recent"],
  );
  assert.deepEqual(plan.retireIds, ["g-stale", "j-stale"]);
});

test("Vinny ledger resets to 0-0-0 for new season and career sums completed season ledgers", () => {
  const fresh = rollover.emptyVinnySeasonLedger();
  assert.equal(fresh.atsWins, 0);
  assert.equal(fresh.atsLosses, 0);
  assert.equal(fresh.atsPushes, 0);

  const career = rollover.summarizeVinnyCareerLedger([
    { atsWins: 10, atsLosses: 6, atsPushes: 1, ouWins: 8, ouLosses: 8, ouPushes: 0, lockWins: 5, lockLosses: 2, lockPushes: 0 },
    { atsWins: 12, atsLosses: 4, atsPushes: 0, ouWins: 9, ouLosses: 7, ouPushes: 1, lockWins: 6, lockLosses: 1, lockPushes: 1 },
  ]);
  assert.equal(career.atsWins, 22);
  assert.equal(career.atsLosses, 10);
  assert.equal(career.atsPushes, 1);
  assert.equal(career.ouWins, 17);
  assert.equal(career.lockWins, 11);
});

test("RSS itunes:season reads canonical dynasty_seasons.season_number when supplied", () => {
  const xml = rss.buildPodcastRssXml({
    appUrl: "https://chaos.example.test",
    unlisted: false,
    seasonNumbersByYear: new Map([[2026, 1], [2028, 3]]),
    episodes: [
      {
        id: "ep-1",
        dynastyId: "default",
        seasonYear: 2028,
        stageIndex: 0,
        weekIndex: 1,
        episodeType: "regular",
        isDryRun: false,
        status: "delivered",
        weekLabel: "Week 0",
        title: "Season 3 Kickoff",
        summary: "We are back.",
        showNotes: "",
        audioUrl: "https://cdn.example.test/ep1.mp3",
        audioBytes: 123456,
        durationSec: 180,
        deliveredAt: "2028-08-30T12:00:00Z",
        createdAt: "2028-08-30T12:00:00Z",
      },
    ],
  });
  assert.match(xml, /<itunes:season>3<\/itunes:season>/);
});
