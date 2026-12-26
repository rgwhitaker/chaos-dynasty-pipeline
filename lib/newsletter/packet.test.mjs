import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createTsLoader } from "../season/testLoader.mjs";
const coachIdentityLib = createTsLoader().load("lib/coaches/identity.ts");

function loadTs(relPath, customDeps = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const req = (name) => {
    if (name in customDeps) return customDeps[name];
    if (name === "@/lib/season/rollover") return loadTs("../season/rollover.ts");
    if (name === "@/lib/elo") return loadTs("../elo.ts");
    if (name === "@/lib/dynasty/coachName") return loadTs("../dynasty/coachName.ts");
    if (name === "@/lib/grok/roasts") return loadTs("../grok/roasts.ts", { "@/lib/grok/client": {}, "@/lib/coaches/identity": coachIdentityLib });
    throw new Error(`Unexpected import: ${name}`);
  };
  vm.runInNewContext(`(function(exports, require, module) {${compiled}\n})`, {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    structuredClone,
  })(mod.exports, req, mod);
  return mod.exports;
}

const { buildNewsletterPacket, isPreseasonPeriod } = loadTs("./packet.ts");

function baseMembers() {
  return [
    { user_id: 101, user_name: "rob", team_key: 1, team_name: "Ohio State", role: "owner", online: true, ready_to_advance: false, game_result: "", opponent: "", recruiting_hours: 0, auto_pilot: "", captured_at: "" },
    { user_id: 102, user_name: "tony", team_key: 2, team_name: "Miami", role: "member", online: false, ready_to_advance: false, game_result: "", opponent: "", recruiting_hours: 0, auto_pilot: "", captured_at: "" },
    { user_id: 103, user_name: "unreg_dave", team_key: 3, team_name: "Clemson", role: "member", online: false, ready_to_advance: false, game_result: "", opponent: "", recruiting_hours: 0, auto_pilot: "", captured_at: "" },
  ];
}

function baseLinks() {
  return [
    { discordUserId: "d1", leagueId: 7, memberUserId: 101, teamKey: 1 },
    { discordUserId: "d2", leagueId: 7, memberUserId: 102, teamKey: 2 },
  ];
}

function baseElo() {
  return {
    leagueId: 7,
    kFactor: 24,
    latestWeek: { season: 2026, stage: 0, week: 2, weekLabel: "Week 2" },
    rankings: [
      { playerKey: "discord:d2", discordUserId: "d2", memberUserId: 102, userName: "tony", coachName: "Tony", name: "Tony", rating: 1540, games: 4, wins: 3, losses: 1, ties: 0, ratingChange: 22, rank: 1, rankChange: 1 },
      { playerKey: "discord:d1", discordUserId: "d1", memberUserId: 101, userName: "rob", coachName: "Rob", name: "Rob", rating: 1510, games: 4, wins: 3, losses: 1, ties: 0, ratingChange: -14, rank: 2, rankChange: -1 },
    ],
    unregistered: [],
    recentChanges: [
      {
        sequence: 10, gameKey: "schedule:2026:501", season: 2026, stage: 0, week: 2, weekLabel: "Week 2",
        playerKey: "discord:d2", opponentKey: "discord:d1", result: "win", winProbability: 0.32,
        ratingBefore: 1518, ratingAfter: 1540, name: "Tony", opponentName: "Rob",
      },
      {
        sequence: 9, gameKey: "schedule:2026:502", season: 2026, stage: 0, week: 2, weekLabel: "Week 2",
        playerKey: "discord:d1", opponentKey: "discord:d2", result: "win", winProbability: 0.55,
        ratingBefore: 1500, ratingAfter: 1510, name: "Rob", opponentName: "Tony",
      },
    ],
  };
}

test("results filter cpu_vs_cpu, separate user_vs_cpu, and detect Elo vs rank upsets", () => {
  const schedule = [
    // Elo upset: winner Miami had 0.32 winProbability
    {
      key: 501, season: 2026, week: 2, displayed_week: "Week 2", date: "", matchup: "", result: "",
      played: true, kind: "user_vs_user", has_box_score: false, updated_at: "",
      home: { team: "Ohio State", team_key: 1, score: 21, user_id: 101, user_name: "rob", rank_at_game: 3 },
      away: { team: "Miami", team_key: 2, score: 28, user_id: 102, user_name: "tony", rank_at_game: 12 },
    },
    // Non-upset: winner had 0.55 winProbability
    {
      key: 502, season: 2026, week: 2, displayed_week: "Week 2", date: "", matchup: "", result: "",
      played: true, kind: "user_vs_user", has_box_score: false, updated_at: "",
      home: { team: "Ohio State", team_key: 1, score: 31, user_id: 101, user_name: "rob" },
      away: { team: "Miami", team_key: 2, score: 24, user_id: 102, user_name: "tony" },
    },
    // Rank upset on user_vs_cpu (no Elo entry): unranked Clemson beat #5 Georgia
    {
      key: 503, season: 2026, week: 2, displayed_week: "Week 2", date: "", matchup: "", result: "",
      played: true, kind: "user_vs_cpu", has_box_score: false, updated_at: "",
      home: { team: "Clemson", team_key: 3, score: 27, user_id: 103, user_name: "unreg_dave", rank_at_game: 0 },
      away: { team: "Georgia", team_key: 99, score: 20, user_id: -1, rank_at_game: 5 },
    },
    // CPU vs CPU must be excluded
    {
      key: 504, season: 2026, week: 2, displayed_week: "Week 2", date: "", matchup: "", result: "",
      played: true, kind: "cpu_vs_cpu", has_box_score: false, updated_at: "",
      home: { team: "Alabama", team_key: 98, score: 14, user_id: -1 },
      away: { team: "Texas", team_key: 97, score: 10, user_id: -1 },
    },
  ];

  const packet = buildNewsletterPacket({
    leagueId: 7,
    period: { id: 4, season: 2026, season_text: "2026 Wk 3", first_seen_at: "", last_seen_at: "" },
    editionKind: "weekly",
    generatedAt: "2026-12-23T00:00:00Z",
    currentSlateLabel: "Week 3",
    members: baseMembers(),
    links: baseLinks(),
    schedule,
    recapPeriod: { season: 2026, stage: 0, week: 2, weekLabel: "Week 2" },
    elo: baseElo(),
  });

  assert.equal(packet.results?.games.length, 2);
  assert.equal(packet.results?.userVsCpu.length, 1);
  assert.equal(packet.results?.upsets.length, 2);
  assert.equal(packet.results?.upsets[0].gameKey, 501);
  assert.equal(packet.results?.upsets[0].upset?.basis, "elo");
  assert.equal(packet.results?.upsets[1].gameKey, 503);
  assert.equal(packet.results?.upsets[1].upset?.basis, "rank");

  // Unregistered member preserved with registered: false
  const clemson = packet.teams.find((t) => t.teamKey === 3);
  assert.equal(clemson?.registered, false);
  assert.equal(clemson?.ownerName, "unreg_dave");
});

test("standouts filter awards to recap week/season & league teams, Heisman to user_team, omit when empty", () => {
  const inputBase = {
    leagueId: 7,
    period: { id: 4, season: 2026, season_text: "2026 Wk 3", first_seen_at: "", last_seen_at: "" },
    editionKind: "weekly",
    generatedAt: "2026-12-23T00:00:00Z",
    currentSlateLabel: "Week 3",
    members: baseMembers(),
    links: baseLinks(),
    schedule: [],
    recapPeriod: { season: 2026, stage: 0, week: 2, weekLabel: "Week 2" },
  };

  const withData = buildNewsletterPacket({
    ...inputBase,
    awards: [
      { season: 2026, week: 2, award: "Big Ten OPOW", conference: "Big Ten", player_key: 1, name: "Julian Sayin", position: "QB", jersey: 10, overall: 92, class_year: "JR", team_key: 1, team_name: "Ohio State", team_rank: 3, game: "vs Miami", stat_line: "340 yds, 4 TD" },
      { season: 2026, week: 1, award: "Wrong Week", conference: "Big Ten", player_key: 2, name: "Old Guy", position: "RB", jersey: 2, overall: 88, class_year: "SR", team_key: 1, team_name: "Ohio State", team_rank: 3, game: "", stat_line: "100 yds" },
      { season: 2026, week: 2, award: "CPU Team", conference: "SEC", player_key: 3, name: "CPU Star", position: "WR", jersey: 8, overall: 91, class_year: "JR", team_key: 99, team_name: "Georgia", team_rank: 5, game: "", stat_line: "200 yds" },
    ],
    heisman: [
      { rank: 1, player_key: 1, name: "Julian Sayin", position: "QB", class_year: "JR", team_key: 1, team_name: "Ohio State", team_rank: 3, last_game: "W 31-24", stat_line: "12 TD, 1 INT", new: false, movement: 2, user_team: true },
      { rank: 2, player_key: 4, name: "CPU QB", position: "QB", class_year: "SR", team_key: 99, team_name: "Georgia", team_rank: 5, last_game: "L 20-27", stat_line: "8 TD", new: false, movement: -1, user_team: false },
    ],
  });
  assert.equal(withData.standouts?.length, 2);
  assert.equal(withData.standouts?.[0].source, "award");
  assert.equal(withData.standouts?.[1].source, "heisman");

  const empty = buildNewsletterPacket({ ...inputBase, awards: [], heisman: [] });
  assert.equal(empty.standouts, undefined);
  assert.ok(empty.omitted.some((o) => o.section === "standouts"));
});

test("elo leader/riser/faller, recruiting omission, slate probabilities/talent/marquee, streaks & storylines cap", () => {
  const schedule = [
    {
      key: 601, season: 2026, week: 3, displayed_week: "Week 3", date: "", matchup: "", result: "",
      played: false, kind: "user_vs_user", has_box_score: false, updated_at: "",
      home: { team: "Ohio State", team_key: 1, score: 0, user_id: 101, user_name: "rob" },
      away: { team: "Miami", team_key: 2, score: 0, user_id: 102, user_name: "tony" },
    },
    {
      key: 602, season: 2026, week: 3, displayed_week: "Week 3", date: "", matchup: "", result: "",
      played: false, kind: "user_vs_user", has_box_score: false, updated_at: "",
      home: { team: "Clemson", team_key: 3, score: 0, user_id: 103, user_name: "unreg_dave" },
      away: { team: "Miami", team_key: 2, score: 0, user_id: 102, user_name: "tony" },
    },
  ];

  const eloGames = [
    { gameKey: "g3", source: "schedule", season: 2026, stage: 0, week: 3, weekLabel: "Week 3", sideOne: { team: "Miami", teamKey: 2, discordUserId: "d2" }, sideTwo: { team: "X", teamKey: 9 }, winner: 1 },
    { gameKey: "g2", source: "schedule", season: 2026, stage: 0, week: 2, weekLabel: "Week 2", sideOne: { team: "Miami", teamKey: 2, discordUserId: "d2" }, sideTwo: { team: "Y", teamKey: 8 }, winner: 1 },
    { gameKey: "g1", source: "schedule", season: 2026, stage: 0, week: 1, weekLabel: "Week 1", sideOne: { team: "Miami", teamKey: 2, discordUserId: "d2" }, sideTwo: { team: "Z", teamKey: 7 }, winner: 1 },
  ];

  const input = {
    leagueId: 7,
    period: { id: 4, season: 2026, season_text: "2026 Wk 3", first_seen_at: "", last_seen_at: "" },
    editionKind: "weekly",
    generatedAt: "2026-12-23T00:00:00Z",
    currentSlateLabel: "Week 3",
    members: baseMembers(),
    links: baseLinks(),
    schedule,
    recapPeriod: { season: 2026, stage: 0, week: 2, weekLabel: "Week 2" },
    elo: baseElo(),
    eloGames,
    recruitingMarkdown: "   ",
    standings: [
      { team_key: 1, name: "Ohio State", nickname: "Buckeyes", conference: "Big Ten", overall: 92, offense: 93, defense: 91, prestige_stars: 5, rank: 2, record: "3-1", conference_record: "1-0", wins: 3, losses: 1, points_for: 120, points_against: 70, user_controlled: true },
      { team_key: 2, name: "Miami", nickname: "Hurricanes", conference: "ACC", overall: 88, offense: 89, defense: 87, prestige_stars: 4, rank: 8, record: "3-1", conference_record: "1-0", wins: 3, losses: 1, points_for: 110, points_against: 80, user_controlled: true },
      { team_key: 3, name: "Clemson", nickname: "Tigers", conference: "ACC", overall: 84, offense: 84, defense: 84, prestige_stars: 4, rank: 15, record: "2-2", conference_record: "0-1", wins: 2, losses: 2, points_for: 90, points_against: 95, user_controlled: true },
    ],
    talent: {
      leagueId: 7, season: 2026, dataVersion: 1, generatedAt: "2026-12-23T00:00:00Z",
      teams: [
        { teamKey: 1, teamName: "Ohio State", lineupAverage: 91.5 },
        { teamKey: 2, teamName: "Miami", lineupAverage: 88.0 },
        { teamKey: 3, teamName: "Clemson", lineupAverage: 87.6 },
      ],
      positionRankings: {},
      teamsWithoutRoster: [],
    },
    headToHead: { "2-1": { homeWins: 2, awayWins: 1, ties: 0 } },
    coachSeasons: [
      { year: 2025, assignments: [{ coach: "Rob", program: "Iowa" }] },
      { year: 2026, assignments: [{ coach: "Rob", program: "Ohio State" }] },
    ],
  };

  const p1 = buildNewsletterPacket(input);
  const p2 = buildNewsletterPacket(input);
  assert.deepEqual(p1, p2);

  assert.equal(p1.elo?.leader?.coachName, "Tony");
  assert.equal(p1.elo?.topRiser?.coachName, "Tony");
  assert.equal(p1.elo?.topFaller?.coachName, "Rob");
  assert.equal(p1.recruiting, undefined);
  assert.equal(p1.slate?.games.length, 2);
  assert.equal(p1.slate?.games[0].probabilityBasis, "elo");
  assert.equal(p1.slate?.games[0].talent?.edgeTeamKey, 1);
  assert.equal(p1.slate?.games[0].rivalry, true);
  assert.equal(p1.slate?.games[1].probabilityBasis, "overall");
  assert.equal(p1.slate?.games[1].talent?.edgeTeamKey, undefined);
  assert.equal(p1.slate?.marquee?.gameKey, 601);
  assert.ok(p1.storylines?.some((s) => s.kind === "streak" && /3-game winning streak/.test(s.text)));
  assert.ok(p1.storylines?.some((s) => s.kind === "new_leader"));
  assert.ok(p1.storylines?.some((s) => s.kind === "coach_move"));
  assert.ok((p1.storylines?.length ?? 0) <= 4);
});

test("preseason produces season_preview with no results and records omitted reasons", () => {
  assert.equal(isPreseasonPeriod({ season: 2026, season_text: "2026 PRE Wk 1" }), true);
  assert.equal(isPreseasonPeriod({ season: 2026, season_text: "2026 Wk 2" }), false);

  const packet = buildNewsletterPacket({
    leagueId: 7,
    period: { id: 1, season: 2026, season_text: "2026 PRE", first_seen_at: "", last_seen_at: "" },
    editionKind: "season_preview",
    generatedAt: "2026-12-23T00:00:00Z",
    currentSlateLabel: "Preseason",
    members: baseMembers(),
    links: baseLinks(),
    schedule: [],
  });
  assert.equal(packet.editionKind, "season_preview");
  assert.equal(packet.results, undefined);
  assert.equal(packet.elo, undefined);
  assert.ok(packet.omitted.some((o) => o.section === "results"));
});

test("preferred display names resolve ownerName and Elo coachName without fantasy LEAGUE_OWNERS mislabeling", () => {
  const packet = buildNewsletterPacket({
    leagueId: 5659488,
    period: { id: 4, season: 2026, season_text: "2026 Wk 2", first_seen_at: "", last_seen_at: "" },
    editionKind: "weekly",
    generatedAt: "2026-12-23T00:00:00Z",
    currentSlateLabel: "Week 2",
    members: [
      { user_id: 169580312, user_name: "Alonius38", team_key: 10, team_name: "Oregon", role: "Owner", ready_to_advance: false },
      { user_id: 169583228, user_name: "RibFalcon", team_key: 20, team_name: "Alabama", role: "Member", ready_to_advance: false },
      { user_id: 246579300, user_name: "Buckeye3333", team_key: 30, team_name: "Ohio State", role: "Member", ready_to_advance: false },
    ],
    links: [
      { discordUserId: "d-al", leagueId: 5659488, memberUserId: 169580312, teamKey: 10, displayName: "Al" },
      { discordUserId: "d-rob", leagueId: 5659488, memberUserId: 169583228, teamKey: 20, displayName: "Rob" },
      // Kevin intentionally omitted displayName -> falls back to gamertag Buckeye3333
      { discordUserId: "d-kevin", leagueId: 5659488, memberUserId: 246579300, teamKey: 30, displayName: null },
    ],
    schedule: [],
    elo: {
      leagueId: 5659488,
      kFactor: 32,
      latestWeek: { season: 2026, stage: 1, week: 1, weekLabel: "Week 1" },
      rankings: [
        {
          playerKey: "discord:d-al",
          discordUserId: "d-al",
          memberUserId: 169580312,
          userName: "Alonius38",
          coachName: "Alonius38",
          name: "Alonius38",
          rating: 1525,
          games: 1,
          wins: 1,
          losses: 0,
          ties: 0,
          ratingChange: 25,
          rank: 1,
          rankChange: 1,
        },
      ],
      unregistered: [],
      recentChanges: [],
    },
  });

  // Dynasty Oregon MUST resolve to Al (not fantasy LEAGUE_OWNERS Tony)
  const oregon = packet.teams.find((t) => t.teamName === "Oregon");
  const alabama = packet.teams.find((t) => t.teamName === "Alabama");
  const osu = packet.teams.find((t) => t.teamName === "Ohio State");
  assert.equal(oregon?.ownerName, "Al");
  assert.equal(alabama?.ownerName, "Rob");
  assert.equal(osu?.ownerName, "Buckeye3333");
  assert.equal(packet.elo?.rankings[0]?.coachName, "Al");
  assert.equal(packet.elo?.leader?.coachName, "Al");
});

test("recap leaves out the sync account and uses in-game week labels", () => {
  const { buildNewsletterPacket } = loadTs("./packet.ts");
  const members = [
    ...baseMembers(),
    { user_id: 104, user_name: "pc-sync-01", team_key: 4, team_name: "North Dakota State", role: "member", online: false, ready_to_advance: false, game_result: "", opponent: "", recruiting_hours: 0, auto_pilot: "", captured_at: "" },
  ];
  const schedule = [
    {
      key: 701, season: 2026, week: 1, displayed_week: "Week 0", date: "", matchup: "", result: "",
      played: true, kind: "user_vs_cpu", has_box_score: false, updated_at: "",
      home: { team: "Clemson", team_key: 3, score: 49, user_id: 103, user_name: "unreg_dave" },
      away: { team: "Georgia Southern", team_key: 90, score: 43, user_id: -1 },
    },
    {
      key: 702, season: 2026, week: 1, displayed_week: "Week 0", date: "", matchup: "", result: "",
      played: true, kind: "user_vs_cpu", has_box_score: false, updated_at: "",
      home: { team: "North Dakota State", team_key: 4, score: 21, user_id: 104, user_name: "pc-sync-01" },
      away: { team: "Jacksonville State", team_key: 91, score: 14, user_id: -1 },
    },
    {
      key: 801, season: 2026, week: 2, displayed_week: "Week 1", date: "", matchup: "", result: "",
      played: false, kind: "user_vs_cpu", has_box_score: false, updated_at: "",
      home: { team: "Ohio State", team_key: 1, score: 0, user_id: 101, user_name: "rob" },
      away: { team: "Oklahoma", team_key: 92, score: 0, user_id: -1 },
    },
    {
      key: 802, season: 2026, week: 2, displayed_week: "Week 1", date: "", matchup: "", result: "",
      played: false, kind: "user_vs_user", has_box_score: false, updated_at: "",
      home: { team: "Miami", team_key: 2, score: 0, user_id: 102, user_name: "tony" },
      away: { team: "Ohio State", team_key: 1, score: 0, user_id: 101, user_name: "rob" },
    },
  ];
  const packet = buildNewsletterPacket({
    leagueId: 7,
    period: { id: 4, season: 2026, season_text: "2026 Wk 2", first_seen_at: "", last_seen_at: "" },
    editionKind: "weekly",
    generatedAt: "2026-12-26T00:00:00Z",
    currentSlateLabel: "Week 1",
    members,
    links: baseLinks(),
    schedule,
    recapPeriod: { season: 2026, stage: 0, week: 1, weekLabel: "Week 0" },
    recruitingMarkdown: [
      "### Recruiting Trail: Class of 2026 (2026 Wk 2)",
      "- #1 Miami (Tony): 20.0 pts",
      "- #10 North Dakota State: 0.0 pts",
      "- #57 Ohio State (Rob): 0.0 pts",
    ].join("\n"),
  });
  const resultText = JSON.stringify(packet.results);
  assert.equal(resultText.includes("North Dakota State"), false);
  assert.equal(resultText.includes("Jacksonville State"), false);
  assert.match(resultText, /Clemson/);
  assert.equal(packet.recruiting?.markdown.includes("North Dakota State"), false);
  assert.equal(packet.recruiting?.markdown.includes("2026 Wk 2"), false);
  assert.match(packet.recruiting?.markdown ?? "", /Week 1/);
  assert.equal(packet.slate?.games[0]?.memberVsMember, true);
  assert.equal(JSON.stringify(packet).includes("pc-sync-01"), false);
});

test("weekly recap still lists storylines built from real results when no streak exists", () => {
  const { buildNewsletterPacket } = loadTs("./packet.ts");
  const packet = buildNewsletterPacket({
    leagueId: 7,
    period: { id: 4, season: 2026, season_text: "2026 Wk 2", first_seen_at: "", last_seen_at: "" },
    editionKind: "weekly",
    generatedAt: "2026-12-26T00:00:00Z",
    currentSlateLabel: "Week 1",
    members: baseMembers(),
    links: baseLinks(),
    schedule: [
      {
        key: 701, season: 2026, week: 1, displayed_week: "Week 0", date: "", matchup: "", result: "",
        played: true, kind: "user_vs_cpu", has_box_score: false, updated_at: "",
        home: { team: "Clemson", team_key: 3, score: 49, user_id: 103, user_name: "unreg_dave" },
        away: { team: "Georgia Southern", team_key: 90, score: 43, user_id: -1 },
      },
    ],
    recapPeriod: { season: 2026, stage: 0, week: 1, weekLabel: "Week 0" },
    rumors: [{
      headline: "Questions growing around Khalid Hood and Clemson",
      text: "Tennessee senses an opening with Khalid Hood.",
      recruitName: "Khalid Hood",
      subjectTeamName: "Clemson",
      subjectCoachName: "Tony",
      heatScore: 76,
    }],
  });
  assert.ok((packet.storylines ?? []).length > 0);
  assert.match(packet.storylines[0].text, /Clemson/);
  assert.match(packet.storylines[0].text, /49 to 43/);
  assert.equal(JSON.stringify(packet.storylines).includes("\u2014"), false);
});
