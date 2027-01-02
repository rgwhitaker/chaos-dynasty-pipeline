import { readFileSync } from "node:fs";

export const game596 = JSON.parse(readFileSync(new URL("./fixtures/game_831914596.json", import.meta.url), "utf8"));
export const game511 = JSON.parse(readFileSync(new URL("./fixtures/game_831914511.json", import.meta.url), "utf8"));

export function makeMockSources(opts = {}) {
  const blockedCalls = [];
  const schedule = [
    {
      key: 831914511,
      season: 2026,
      week: 3,
      displayed_week: "Week 2",
      date: "Sat, Sep 12",
      result: "UGA 44, TEX 28",
      played: true,
      kind: "user_vs_user",
      home: { team: "Texas", team_key: 832438384, score: 28, user_id: 181907280, user_name: "I Jpatt I", rank_at_game: 8 },
      away: { team: "Georgia", team_key: 832438333, score: 44, user_id: 999111, user_name: "DerekTag", rank_at_game: 3 },
    },
    {
      key: 831914596,
      season: 2026,
      week: 4,
      displayed_week: "Week 3",
      date: "Sat, Sep 19",
      result: "TEX 45, OSU 42 OT",
      played: true,
      kind: "user_vs_user",
      home: { team: "Ohio State", team_key: 832438359, score: 42, user_id: 246579300, user_name: "Buckeye3333", rank_at_game: 2 },
      away: { team: "Texas", team_key: 832438384, score: 45, user_id: 181907280, user_name: "I Jpatt I", rank_at_game: 17 },
    },
    {
      key: 831914052,
      season: 2026,
      week: 6,
      displayed_week: "Week 5",
      date: "Sat, Oct 3",
      played: Boolean(opts.previewPlayed),
      kind: "user_vs_user",
      home: { team: "Miami", team_key: 832438350, score: opts.previewPlayed ? 31 : null, user_id: 555001, user_name: "GriceTag", rank_at_game: 4 },
      away: { team: "Clemson", team_key: 832438320, score: opts.previewPlayed ? 24 : null, user_id: 555002, user_name: "TonyTag", rank_at_game: 16 },
    },
  ];

  return {
    blockedCalls,
    async listSchedule() { return schedule; },
    async getGame(key) {
      if (opts.failBoxScore) return null;
      if (key === 831914596) return game596;
      if (key === 831914511) return game511;
      return null;
    },
    async getTeamSchedule() { return []; },
    async listRosters() {
      return [
        { team_key: 832438359, name: "Julian Sayin", position: "QB", injured: false },
        { team_key: 832438384, name: "Arch Manning", position: "QB", injured: false },
      ];
    },
    async listStandings() {
      return [
        { team_key: 832438359, wins: 3, losses: 1, rank: 8 },
        { team_key: 832438384, wins: 3, losses: 1, rank: 7 },
        { team_key: 832438350, wins: 4, losses: 0, rank: 4 },
        { team_key: 832438320, wins: 3, losses: 1, rank: 16 },
        { team_key: 832438333, wins: 4, losses: 0, rank: 2 },
      ];
    },
    async listTeamSeasonAnalytics() { return []; },
    async listPlayerSeasonAnalytics() { return []; },
    async listEloRatings() {
      return [
        { name: "Derek", rating: 1580, discord_user_id: "d1" },
        { name: "JPATT", rating: 1540, discord_user_id: "d2" },
        { name: "Grice", rating: 1530, discord_user_id: "d3" },
        { name: "Tony", rating: 1510, discord_user_id: "d4" },
        { name: "Kevin", rating: 1475, discord_user_id: "d5" },
        { name: "pc-sync-01", rating: 1500, discord_user_id: "sync" },
      ];
    },
    async listEloHistory() { return []; },
    async listLeagueRecords() {
      return [{ record_key: "sg_rush_yards", display_label: "Single Game Rush Yards", holder_player_name: "B.Jackson", display_value: "284" }];
    },
    async listLeagueRecordEvents() { return []; },
    async listSeasonPvpPicks() {
      return [
        {
          game_id: "831914596",
          week_index: 4,
          home_team_name: "Ohio State",
          away_team_name: "Texas",
          home_coach_name: "Kevin",
          away_coach_name: "JPATT",
          spread_home: -3.5,
          over_under: 62.5,
          picked_side: "home",
          picked_ou: "over",
          ats_result: "pending",
          ou_result: "pending",
        },
        {
          game_id: "831914052",
          week_index: 6,
          home_team_name: "Miami",
          away_team_name: "Clemson",
          home_coach_name: "Grice",
          away_coach_name: "Tony",
          spread_home: -2.5,
          over_under: 71.5,
          picked_side: "away",
          picked_ou: "under",
          ats_result: "pending",
          ou_result: "pending",
        },
      ];
    },
    async listEpisodeMemory() {
      return [{ week_index: 5, summary_bullets: ["Week 4 had no PvP games."] }];
    },
    async listNarratives() { return []; },
    async listHostTakes() {
      return [{ speaker: "moe", subject_coach_name: "Kevin", stance_text: "Ohio State will cruise at home.", outcome_status: "exposed", receipt_note: "Lost in OT." }];
    },
    async getLatestDailyDrive() { return null; },
    async listPeriodSnapshots() {
      if (opts.hasSnapshots) {
        return [{ payload_json: { players: [] } }, { payload_json: { players: [] } }];
      }
      return [];
    },
    async loadCoaches() {
      return [
        { displayName: "JPATT", teamName: "Texas", teamKey: 832438384, memberUserId: 181907280, gamertag: "I Jpatt I", discordUserId: "d2" },
        { displayName: "Kevin", teamName: "Ohio State", teamKey: 832438359, memberUserId: 246579300, gamertag: "Buckeye3333", discordUserId: "d5" },
        { displayName: "Derek", teamName: "Georgia", teamKey: 832438333, memberUserId: 999111, gamertag: "DerekTag", discordUserId: "d1" },
        { displayName: "Grice", teamName: "Miami", teamKey: 832438350, memberUserId: 555001, gamertag: "GriceTag", discordUserId: "d3" },
        { displayName: "Tony", teamName: "Clemson", teamKey: 832438320, memberUserId: 555002, gamertag: "TonyTag", discordUserId: "d4" },
        { displayName: "pc-sync-01", teamName: "Sync", teamKey: 1, memberUserId: 1, gamertag: "pc-sync-01", discordUserId: "sync" },
      ];
    },
    loadStoredWeek5Packet() { return null; },
  };
}

