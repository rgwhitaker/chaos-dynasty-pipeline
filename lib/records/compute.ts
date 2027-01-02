import type {
  AllAmericanTeam,
  Award,
  Game,
  HistoryEntry,
  Member,
  PlayerCareer,
  PlayerStat,
  RecruitingClass,
  TeamStat,
} from "cfb27-dynasty";
import type { EloCoach, EloHistoryEntry } from "@/lib/elo";
import { formatInGameWeekLabelFromRaw } from "@/lib/season/labels";
import { DYNASTY_START_FALLBACK_YEAR, isDynastySeasonYear } from "./dynastyScope";
import { extractBoxScorePlayers, resolvePlayerStat, resolveTeamStat } from "./statKeys";
import { determineOvertime } from "@/lib/dynasty/overtime";
import { getRecordDefinition, type DraftResultRecord, type RecordCandidate } from "./types";

const SYNC_ACCOUNT = "pc-sync-01";

export function isHumanMember(member: { user_name?: string | null }): boolean {
  return typeof member.user_name === "string" &&
    member.user_name.trim().length > 0 &&
    member.user_name.trim().toLowerCase() !== SYNC_ACCOUNT;
}

export function formatInGameWeekLabel(rawLabel: string | undefined, fallbackWeek?: number): string {
  return formatInGameWeekLabelFromRaw(rawLabel, fallbackWeek);
}

export interface ComputeRecordsInput {
  leagueId: number;
  currentSeason: number;
  /** First dynasty season year. Rows from earlier (real life) seasons are never counted. */
  dynastyStartYear: number;
  currentWeekLabel: string;
  apiPeriodKey: string;
  members: readonly Member[];
  /** All played games across seasons (from /v1/schedule). */
  games?: readonly Game[];
  /** Games with box_score populated (from /v1/games/{key} when has_box_score === true). */
  boxScoreGames?: readonly Game[];
  /** Elo rating history entries (from Elo replay/store). */
  eloHistory?: readonly EloHistoryEntry[];
  /** Elo coaches for mapping playerKey (e.g. discord:<id>) back to active human members. */
  eloCoaches?: readonly EloCoach[];
  /** Single-season team stats (from /v1/team-stats). */
  teamStats?: readonly TeamStat[];
  /** Single-season player stats (from /v1/player-stats). */
  playerStats?: readonly PlayerStat[];
  /** Player career histories (from /v1/careers). */
  careers?: readonly PlayerCareer[];
  /** League history entries (from /v1/history). */
  history?: readonly HistoryEntry[];
  /** Season awards (from /v1/awards). */
  awards?: readonly Award[];
  /** All-American teams by season (from /v1/awards/all-american). */
  allAmericansBySeason?: ReadonlyArray<{ season: number; teams: readonly AllAmericanTeam[] }>;
  /** Recruiting classes (from /v1/recruits/classes). */
  recruitingClasses?: readonly RecruitingClass[];
  /** NFL Draft results (from /v1/draft-results, when available). */
  draftResults?: readonly DraftResultRecord[];
}

interface ActiveCoachIndex {
  byUserId: Map<number, Member>;
  byUserName: Map<string, Member>;
  byTeamKey: Map<number, Member>;
  byTeamName: Map<string, Member>;
}

function normalizeKey(value: string | undefined | null): string {
  return (value ?? "").trim().toLowerCase();
}

function buildActiveCoachIndex(members: readonly Member[]): ActiveCoachIndex {
  const byUserId = new Map<number, Member>();
  const byUserName = new Map<string, Member>();
  const byTeamKey = new Map<number, Member>();
  const byTeamName = new Map<string, Member>();

  for (const member of members) {
    if (!isHumanMember(member)) continue;
    byUserId.set(member.user_id, member);
    byUserName.set(normalizeKey(member.user_name), member);
    byTeamKey.set(member.team_key, member);
    if (member.team_name) {
      byTeamName.set(normalizeKey(member.team_name), member);
    }
  }

  return { byUserId, byUserName, byTeamKey, byTeamName };
}

function resolveHumanFromSide(
  side: { user_id?: number; user_name?: string; team_key?: number; team?: string },
  index: ActiveCoachIndex,
): Member | undefined {
  if (side.user_name && side.user_name.trim().toLowerCase() === SYNC_ACCOUNT) return undefined;
  if (typeof side.user_id === "number" && side.user_id > 0) {
    const byId = index.byUserId.get(side.user_id);
    if (byId) return byId;
  }
  if (side.user_name) {
    const byName = index.byUserName.get(normalizeKey(side.user_name));
    if (byName) return byName;
  }
  return undefined;
}

function isBetterValue(recordKey: string, nextVal: number, currentVal: number): boolean {
  const def = getRecordDefinition(recordKey);
  if (def?.comparison === "lower") {
    return nextVal < currentVal;
  }
  return nextVal > currentVal;
}

function pushBestCandidate(
  bestMap: Map<string, RecordCandidate>,
  candidate: RecordCandidate,
): void {
  const def = getRecordDefinition(candidate.recordKey);
  if (!def || !Number.isFinite(candidate.value)) return;
  const formatted = candidate.displayValue ?? def.formatValue(candidate.value);
  const full: RecordCandidate = { ...candidate, displayValue: formatted };

  const existing = bestMap.get(candidate.recordKey);
  if (!existing || isBetterValue(candidate.recordKey, full.value, existing.value)) {
    bestMap.set(candidate.recordKey, full);
  }
}

function resolveFloor(input: ComputeRecordsInput): number {
  return Number.isInteger(input.dynastyStartYear) ? input.dynastyStartYear : DYNASTY_START_FALLBACK_YEAR;
}

function sortGamesChronologically(games: readonly Game[], dynastyStartYear: number): Game[] {
  return [...games]
    .filter((g) => g.played && isDynastySeasonYear(g.season, dynastyStartYear))
    .sort((a, b) => {
      if (a.season !== b.season) return a.season - b.season;
      if (a.week !== b.week) return a.week - b.week;
      return a.key - b.key;
    });
}

function computeScheduleRecords(
  input: ComputeRecordsInput,
  index: ActiveCoachIndex,
  best: Map<string, RecordCandidate>,
): void {
  const playedGames = sortGamesChronologically(input.games ?? [], resolveFloor(input));
  if (playedGames.length === 0) return;

  const overallStreak = new Map<number, number>();
  const pvpStreak = new Map<number, number>();
  const rankedStreak = new Map<number, number>();
  const homeStreak = new Map<number, number>();

  /* H2H tracking keyed by "coachA:coachB" */
  const h2hCurrentStreak = new Map<string, number>();
  const h2hMeetings = new Map<string, { winsA: number; winsB: number; total: number; lastGame?: Game }>();

  const pairKey = (a: number, b: number) => (a < b ? a + ":" + b : b + ":" + a);

  for (const game of playedGames) {
    const homeCoach = resolveHumanFromSide(game.home, index);
    const awayCoach = resolveHumanFromSide(game.away, index);
    const isPvp = game.kind === "user_vs_user" && Boolean(homeCoach && awayCoach);
    const weekLabel = formatInGameWeekLabel(game.displayed_week, game.week);

    /* Single-game team points for active human coaches */
    if (homeCoach && game.home.score > 0) {
      pushBestCandidate(best, {
        recordKey: "sg_team_points",
        value: game.home.score,
        holderKey: "coach:" + homeCoach.user_id,
        holderMemberUserId: homeCoach.user_id,
        holderUserName: homeCoach.user_name,
        holderTeamKey: game.home.team_key,
        holderTeamName: game.home.team,
        opponentMemberUserId: awayCoach?.user_id,
        opponentUserName: awayCoach?.user_name,
        opponentTeamKey: game.away.team_key,
        opponentTeamName: game.away.team,
        season: game.season,
        weekLabel,
        apiPeriodKey: input.apiPeriodKey,
        gameKey: String(game.key),
        matchupContext: isPvp ? "pvp" : (game.away.rank_at_game && game.away.rank_at_game > 0 ? "ranked" : "cpu"),
        metadata: { scoreline: game.home.score + "-" + game.away.score },
      });
    }
    if (awayCoach && game.away.score > 0) {
      pushBestCandidate(best, {
        recordKey: "sg_team_points",
        value: game.away.score,
        holderKey: "coach:" + awayCoach.user_id,
        holderMemberUserId: awayCoach.user_id,
        holderUserName: awayCoach.user_name,
        holderTeamKey: game.away.team_key,
        holderTeamName: game.away.team,
        opponentMemberUserId: homeCoach?.user_id,
        opponentUserName: homeCoach?.user_name,
        opponentTeamKey: game.home.team_key,
        opponentTeamName: game.home.team,
        season: game.season,
        weekLabel,
        apiPeriodKey: input.apiPeriodKey,
        gameKey: String(game.key),
        matchupContext: isPvp ? "pvp" : (game.home.rank_at_game && game.home.rank_at_game > 0 ? "ranked" : "cpu"),
        metadata: { scoreline: game.away.score + "-" + game.home.score },
      });
    }

    if (game.home.score === game.away.score) {
      continue;
    }

    const homeWon = game.home.score > game.away.score;
    const winnerSide = homeWon ? game.home : game.away;
    const loserSide = homeWon ? game.away : game.home;
    const winnerCoach = homeWon ? homeCoach : awayCoach;
    const loserCoach = homeWon ? awayCoach : homeCoach;
    const margin = Math.abs(game.home.score - game.away.score);
    const loserRank = loserSide.rank_at_game && loserSide.rank_at_game >= 1 && loserSide.rank_at_game <= 25
      ? loserSide.rank_at_game
      : undefined;
    const winnerRank = winnerSide.rank_at_game && winnerSide.rank_at_game >= 1 && winnerSide.rank_at_game <= 25
      ? winnerSide.rank_at_game
      : undefined;

    /* Reset streaks for losing human coach */
    if (loserCoach) {
      overallStreak.set(loserCoach.user_id, 0);
      if (isPvp) pvpStreak.set(loserCoach.user_id, 0);
      if (winnerRank !== undefined) rankedStreak.set(loserCoach.user_id, 0);
      if (!homeWon) homeStreak.set(loserCoach.user_id, 0);
    }

    /* Advance streaks and single-game records for winning human coach */
    if (winnerCoach) {
      const nextOverall = (overallStreak.get(winnerCoach.user_id) ?? 0) + 1;
      overallStreak.set(winnerCoach.user_id, nextOverall);
      pushBestCandidate(best, {
        recordKey: "streak_overall_wins",
        value: nextOverall,
        holderKey: "coach:" + winnerCoach.user_id,
        holderMemberUserId: winnerCoach.user_id,
        holderUserName: winnerCoach.user_name,
        holderTeamKey: winnerSide.team_key,
        holderTeamName: winnerSide.team,
        opponentMemberUserId: loserCoach?.user_id,
        opponentUserName: loserCoach?.user_name,
        opponentTeamKey: loserSide.team_key,
        opponentTeamName: loserSide.team,
        season: game.season,
        weekLabel,
        apiPeriodKey: input.apiPeriodKey,
        gameKey: String(game.key),
        matchupContext: isPvp ? "pvp" : (loserRank ? "ranked" : "cpu"),
      });

      if (homeWon) {
        const nextHome = (homeStreak.get(winnerCoach.user_id) ?? 0) + 1;
        homeStreak.set(winnerCoach.user_id, nextHome);
        pushBestCandidate(best, {
          recordKey: "streak_home_wins",
          value: nextHome,
          holderKey: "coach:" + winnerCoach.user_id,
          holderMemberUserId: winnerCoach.user_id,
          holderUserName: winnerCoach.user_name,
          holderTeamKey: winnerSide.team_key,
          holderTeamName: winnerSide.team,
          opponentMemberUserId: loserCoach?.user_id,
          opponentUserName: loserCoach?.user_name,
          opponentTeamKey: loserSide.team_key,
          opponentTeamName: loserSide.team,
          season: game.season,
          weekLabel,
          apiPeriodKey: input.apiPeriodKey,
          gameKey: String(game.key),
          matchupContext: isPvp ? "pvp" : (loserRank ? "ranked" : "cpu"),
        });
      }

      if (loserRank !== undefined) {
        const nextRanked = (rankedStreak.get(winnerCoach.user_id) ?? 0) + 1;
        rankedStreak.set(winnerCoach.user_id, nextRanked);
        pushBestCandidate(best, {
          recordKey: "streak_ranked_wins",
          value: nextRanked,
          holderKey: "coach:" + winnerCoach.user_id,
          holderMemberUserId: winnerCoach.user_id,
          holderUserName: winnerCoach.user_name,
          holderTeamKey: winnerSide.team_key,
          holderTeamName: winnerSide.team,
          opponentMemberUserId: loserCoach?.user_id,
          opponentUserName: loserCoach?.user_name,
          opponentTeamKey: loserSide.team_key,
          opponentTeamName: loserSide.team,
          season: game.season,
          weekLabel,
          apiPeriodKey: input.apiPeriodKey,
          gameKey: String(game.key),
          matchupContext: isPvp ? "pvp" : "ranked",
        });

        /* Poll upset: unranked treated as 26 */
        const effectiveWinnerRank = winnerRank ?? 26;
        const pollDiff = effectiveWinnerRank - loserRank;
        if (pollDiff > 0) {
          pushBestCandidate(best, {
            recordKey: "upset_poll_rank",
            value: pollDiff,
            holderKey: "coach:" + winnerCoach.user_id,
            holderMemberUserId: winnerCoach.user_id,
            holderUserName: winnerCoach.user_name,
            holderTeamKey: winnerSide.team_key,
            holderTeamName: winnerSide.team,
            opponentMemberUserId: loserCoach?.user_id,
            opponentUserName: loserCoach?.user_name,
            opponentTeamKey: loserSide.team_key,
            opponentTeamName: loserSide.team,
            season: game.season,
            weekLabel,
            apiPeriodKey: input.apiPeriodKey,
            gameKey: String(game.key),
            matchupContext: isPvp ? "pvp" : "ranked",
            metadata: {
              winnerRank: winnerRank ?? null,
              loserRank,
              scoreline: winnerSide.score + "-" + loserSide.score,
            },
          });
        }
      }

      /* Overall MOV */
      pushBestCandidate(best, {
        recordKey: "mov_overall",
        value: margin,
        holderKey: "coach:" + winnerCoach.user_id,
        holderMemberUserId: winnerCoach.user_id,
        holderUserName: winnerCoach.user_name,
        holderTeamKey: winnerSide.team_key,
        holderTeamName: winnerSide.team,
        opponentMemberUserId: loserCoach?.user_id,
        opponentUserName: loserCoach?.user_name,
        opponentTeamKey: loserSide.team_key,
        opponentTeamName: loserSide.team,
        season: game.season,
        weekLabel,
        apiPeriodKey: input.apiPeriodKey,
        gameKey: String(game.key),
        matchupContext: isPvp ? "pvp" : (loserRank ? "ranked" : "cpu"),
        metadata: { scoreline: winnerSide.score + "-" + loserSide.score },
      });

      /* PvP-only records */
      if (isPvp && loserCoach) {
        const nextPvp = (pvpStreak.get(winnerCoach.user_id) ?? 0) + 1;
        pvpStreak.set(winnerCoach.user_id, nextPvp);
        pushBestCandidate(best, {
          recordKey: "streak_pvp_wins",
          value: nextPvp,
          holderKey: "coach:" + winnerCoach.user_id,
          holderMemberUserId: winnerCoach.user_id,
          holderUserName: winnerCoach.user_name,
          holderTeamKey: winnerSide.team_key,
          holderTeamName: winnerSide.team,
          opponentMemberUserId: loserCoach.user_id,
          opponentUserName: loserCoach.user_name,
          opponentTeamKey: loserSide.team_key,
          opponentTeamName: loserSide.team,
          season: game.season,
          weekLabel,
          apiPeriodKey: input.apiPeriodKey,
          gameKey: String(game.key),
          matchupContext: "pvp",
          metadata: { scoreline: winnerSide.score + "-" + loserSide.score },
        });

        pushBestCandidate(best, {
          recordKey: "mov_pvp",
          value: margin,
          holderKey: "coach:" + winnerCoach.user_id,
          holderMemberUserId: winnerCoach.user_id,
          holderUserName: winnerCoach.user_name,
          holderTeamKey: winnerSide.team_key,
          holderTeamName: winnerSide.team,
          opponentMemberUserId: loserCoach.user_id,
          opponentUserName: loserCoach.user_name,
          opponentTeamKey: loserSide.team_key,
          opponentTeamName: loserSide.team,
          season: game.season,
          weekLabel,
          apiPeriodKey: input.apiPeriodKey,
          gameKey: String(game.key),
          matchupContext: "pvp",
          metadata: { scoreline: winnerSide.score + "-" + loserSide.score },
        });

        const combined = game.home.score + game.away.score;
        pushBestCandidate(best, {
          recordKey: "h2h_highest_scoring_game",
          value: combined,
          holderKey: "coach:" + winnerCoach.user_id,
          holderMemberUserId: winnerCoach.user_id,
          holderUserName: winnerCoach.user_name,
          holderTeamKey: winnerSide.team_key,
          holderTeamName: winnerSide.team,
          opponentMemberUserId: loserCoach.user_id,
          opponentUserName: loserCoach.user_name,
          opponentTeamKey: loserSide.team_key,
          opponentTeamName: loserSide.team,
          season: game.season,
          weekLabel,
          apiPeriodKey: input.apiPeriodKey,
          gameKey: String(game.key),
          matchupContext: "pvp",
          metadata: { scoreline: winnerSide.score + "-" + loserSide.score },
        });

        /* H2H win streak & series lead */
        const winKey = winnerCoach.user_id + ":" + loserCoach.user_id;
        const loseKey = loserCoach.user_id + ":" + winnerCoach.user_id;
        h2hCurrentStreak.set(loseKey, 0);
        const nextH2hStreak = (h2hCurrentStreak.get(winKey) ?? 0) + 1;
        h2hCurrentStreak.set(winKey, nextH2hStreak);
        pushBestCandidate(best, {
          recordKey: "h2h_win_streak",
          value: nextH2hStreak,
          holderKey: "coach:" + winnerCoach.user_id,
          holderMemberUserId: winnerCoach.user_id,
          holderUserName: winnerCoach.user_name,
          holderTeamKey: winnerSide.team_key,
          holderTeamName: winnerSide.team,
          opponentMemberUserId: loserCoach.user_id,
          opponentUserName: loserCoach.user_name,
          opponentTeamKey: loserSide.team_key,
          opponentTeamName: loserSide.team,
          season: game.season,
          weekLabel,
          apiPeriodKey: input.apiPeriodKey,
          gameKey: String(game.key),
          matchupContext: "pvp",
        });

        const pKey = pairKey(winnerCoach.user_id, loserCoach.user_id);
        const firstId = Math.min(winnerCoach.user_id, loserCoach.user_id);
        const series = h2hMeetings.get(pKey) ?? { winsA: 0, winsB: 0, total: 0 };
        if (winnerCoach.user_id === firstId) series.winsA += 1;
        else series.winsB += 1;
        series.total += 1;
        series.lastGame = game;
        h2hMeetings.set(pKey, series);

        if (series.total >= 3) {
          const lead = Math.abs(series.winsA - series.winsB);
          if (lead > 0) {
            const leaderIsFirst = series.winsA > series.winsB;
            const leaderId = leaderIsFirst ? firstId : Math.max(winnerCoach.user_id, loserCoach.user_id);
            const trailerId = leaderIsFirst ? Math.max(winnerCoach.user_id, loserCoach.user_id) : firstId;
            const leaderCoach = index.byUserId.get(leaderId);
            const trailerCoach = index.byUserId.get(trailerId);
            if (leaderCoach) {
              pushBestCandidate(best, {
                recordKey: "h2h_series_lead",
                value: lead,
                holderKey: "coach:" + leaderCoach.user_id,
                holderMemberUserId: leaderCoach.user_id,
                holderUserName: leaderCoach.user_name,
                holderTeamKey: leaderCoach.team_key,
                holderTeamName: leaderCoach.team_name,
                opponentMemberUserId: trailerCoach?.user_id,
                opponentUserName: trailerCoach?.user_name,
                opponentTeamKey: trailerCoach?.team_key,
                opponentTeamName: trailerCoach?.team_name,
                season: game.season,
                weekLabel,
                apiPeriodKey: input.apiPeriodKey,
                gameKey: String(game.key),
                matchupContext: "pvp",
                metadata: { totalMeetings: series.total },
              });
            }
          }
        }
      }
    }
  }
}

function computeEloRecords(
  input: ComputeRecordsInput,
  index: ActiveCoachIndex,
  best: Map<string, RecordCandidate>,
): void {
  const history = input.eloHistory ?? [];
  if (history.length === 0) return;

  const coachByDiscordKey = new Map<string, Member>();
  for (const eloCoach of input.eloCoaches ?? []) {
    const member =
      index.byUserId.get(eloCoach.memberUserId) ??
      index.byUserName.get(normalizeKey(eloCoach.userName));
    if (member && eloCoach.discordUserId) {
      coachByDiscordKey.set("discord:" + eloCoach.discordUserId, member);
      coachByDiscordKey.set(eloCoach.discordUserId, member);
    }
  }

  const resolveByPlayerKey = (playerKey: string): Member | undefined => {
    const byDiscord = coachByDiscordKey.get(playerKey);
    if (byDiscord) return byDiscord;
    const m = /^(?:user|member):(\d+)$/.exec(playerKey) ?? /^(\d+)$/.exec(playerKey);
    if (m) return index.byUserId.get(Number(m[1]));
    return index.byUserName.get(normalizeKey(playerKey));
  };

  const dynastyStartYear = resolveFloor(input);
  for (const entry of history) {
    if (!isDynastySeasonYear(entry.season, dynastyStartYear)) continue;
    const coach = resolveByPlayerKey(entry.playerKey);
    if (!coach) continue;

    const weekLabel = formatInGameWeekLabel(entry.weekLabel, entry.week);
    const roundedElo = Math.round(entry.ratingAfter);
    pushBestCandidate(best, {
      recordKey: "elo_peak",
      value: roundedElo,
      holderKey: "coach:" + coach.user_id,
      holderMemberUserId: coach.user_id,
      holderUserName: coach.user_name,
      holderTeamKey: coach.team_key,
      holderTeamName: coach.team_name,
      season: entry.season,
      weekLabel,
      apiPeriodKey: input.apiPeriodKey,
      gameKey: entry.gameKey,
      matchupContext: "pvp",
    });

    /* Elo upset: human wins with lowest pre-game win probability (< 0.5) */
    if (entry.result === "win" && entry.winProbability > 0 && entry.winProbability < 0.5) {
      const oppCoach = resolveByPlayerKey(entry.opponentKey);
      pushBestCandidate(best, {
        recordKey: "upset_elo",
        value: Number(entry.winProbability.toFixed(4)),
        holderKey: "coach:" + coach.user_id,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: coach.team_key,
        holderTeamName: coach.team_name,
        opponentMemberUserId: oppCoach?.user_id,
        opponentUserName: oppCoach?.user_name,
        opponentTeamKey: oppCoach?.team_key,
        opponentTeamName: oppCoach?.team_name,
        season: entry.season,
        weekLabel,
        apiPeriodKey: input.apiPeriodKey,
        gameKey: entry.gameKey,
        matchupContext: "pvp",
      });
    }
  }
}

function computeBoxScoreRecords(
  input: ComputeRecordsInput,
  index: ActiveCoachIndex,
  best: Map<string, RecordCandidate>,
): void {
  const games = input.boxScoreGames ?? [];
  const statMappings: Array<{ recordKey: string; stat: Parameters<typeof resolvePlayerStat>[1] }> = [
    { recordKey: "sg_pass_yards", stat: "passYards" },
    { recordKey: "sg_pass_tds", stat: "passTDs" },
    { recordKey: "sg_rush_yards", stat: "rushYards" },
    { recordKey: "sg_rush_tds", stat: "rushTDs" },
    { recordKey: "sg_rec_yards", stat: "recYards" },
    { recordKey: "sg_rec_tds", stat: "recTDs" },
    { recordKey: "sg_def_sacks", stat: "defSacks" },
    { recordKey: "sg_def_ints", stat: "defInts" },
  ];

  const dynastyStartYear = resolveFloor(input);
  for (const game of games) {
    if (!game.played || !game.has_box_score || !game.box_score) continue;
    if (!isDynastySeasonYear(game.season, dynastyStartYear)) continue;
    const homeCoach = resolveHumanFromSide(game.home, index);
    const awayCoach = resolveHumanFromSide(game.away, index);
    const isPvp = game.kind === "user_vs_user" && Boolean(homeCoach && awayCoach);
    const weekLabel = formatInGameWeekLabel(game.displayed_week, game.week);

    const players = extractBoxScorePlayers(game.box_score, {
      home: { teamKey: game.home.team_key, teamName: game.home.team },
      away: { teamKey: game.away.team_key, teamName: game.away.team },
    });

    for (const player of players) {
      let coach: Member | undefined;
      let oppSide = game.away;
      if (player.teamKey === game.home.team_key) {
        coach = homeCoach;
        oppSide = game.away;
      } else if (player.teamKey === game.away.team_key) {
        coach = awayCoach;
        oppSide = game.home;
      } else if (player.teamKey !== undefined) {
        coach = index.byTeamKey.get(player.teamKey);
      }
      if (!coach) continue;

      const oppCoach = resolveHumanFromSide(oppSide, index);
      const playerKeyPart = player.playerKey !== undefined ? String(player.playerKey) : normalizeKey(player.playerName);
      const holderKey = "player:" + coach.user_id + ":" + playerKeyPart;

      for (const mapping of statMappings) {
        const val = resolvePlayerStat(player.stats, mapping.stat);
        if (val === undefined || val <= 0) continue;
        pushBestCandidate(best, {
          recordKey: mapping.recordKey,
          value: val,
          holderKey,
          holderMemberUserId: coach.user_id,
          holderUserName: coach.user_name,
          holderTeamKey: player.teamKey ?? coach.team_key,
          holderTeamName: player.teamName ?? coach.team_name,
          holderPlayerKey: player.playerKey,
          holderPlayerName: player.playerName,
          holderPosition: player.position,
          opponentMemberUserId: oppCoach?.user_id,
          opponentUserName: oppCoach?.user_name,
          opponentTeamKey: oppSide.team_key,
          opponentTeamName: oppSide.team,
          season: game.season,
          weekLabel,
          apiPeriodKey: input.apiPeriodKey,
          gameKey: String(game.key),
          matchupContext: isPvp ? "pvp" : (oppSide.rank_at_game && oppSide.rank_at_game > 0 ? "ranked" : "cpu"),
        });
      }
    }
  }
}

function computeSingleSeasonRecords(
  input: ComputeRecordsInput,
  index: ActiveCoachIndex,
  best: Map<string, RecordCandidate>,
): void {
  const dynastyStartYear = resolveFloor(input);
  if (!isDynastySeasonYear(input.currentSeason, dynastyStartYear)) return;
  /* Preseason stat rows cannot seed records before the current season has a played game */
  const currentSeasonPlayed = (input.games ?? []).some(
    (g) => g.played && g.season === input.currentSeason && isDynastySeasonYear(g.season, dynastyStartYear),
  );
  if (!currentSeasonPlayed) return;

  /* Single-season team stats */
  const teamMappings: Array<{ recordKey: string; stat: Parameters<typeof resolveTeamStat>[1] }> = [
    { recordKey: "ss_team_points", stat: "offPoints" },
    { recordKey: "ss_team_total_yards", stat: "offTotalYards" },
    { recordKey: "ss_team_sacks", stat: "defSacks" },
    { recordKey: "ss_team_ints", stat: "defInts" },
  ];

  for (const team of input.teamStats ?? []) {
    if (!team.user_controlled) continue;
    const coach = index.byTeamKey.get(team.team_key) ?? index.byTeamName.get(normalizeKey(team.name));
    if (!coach) continue;

    for (const mapping of teamMappings) {
      const val = resolveTeamStat(team.stats, mapping.stat);
      if (val === undefined || val <= 0) continue;
      pushBestCandidate(best, {
        recordKey: mapping.recordKey,
        value: val,
        holderKey: "coach:" + coach.user_id,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: team.team_key,
        holderTeamName: team.name,
        season: input.currentSeason,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }
  }

  /* Single-season player stats */
  const playerMappings: Array<{ recordKey: string; stat: Parameters<typeof resolvePlayerStat>[1] }> = [
    { recordKey: "ss_pass_yards", stat: "passYards" },
    { recordKey: "ss_pass_tds", stat: "passTDs" },
    { recordKey: "ss_rush_yards", stat: "rushYards" },
    { recordKey: "ss_rush_tds", stat: "rushTDs" },
    { recordKey: "ss_rec_yards", stat: "recYards" },
    { recordKey: "ss_rec_tds", stat: "recTDs" },
    { recordKey: "ss_def_sacks", stat: "defSacks" },
    { recordKey: "ss_def_ints", stat: "defInts" },
  ];

  for (const player of input.playerStats ?? []) {
    const coach = index.byTeamKey.get(player.team_key);
    if (!coach) continue;
    const playerName = (player.name || (player.first_name + " " + player.last_name)).trim();
    const holderKey = "player:" + coach.user_id + ":" + player.player_key;

    for (const mapping of playerMappings) {
      const val = resolvePlayerStat(player.stats, mapping.stat);
      if (val === undefined || val <= 0) continue;
      pushBestCandidate(best, {
        recordKey: mapping.recordKey,
        value: val,
        holderKey,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: player.team_key,
        holderTeamName: coach.team_name,
        holderPlayerKey: player.player_key,
        holderPlayerName: playerName,
        holderPosition: player.position,
        season: input.currentSeason,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }
  }
}

function computeCareerRecords(
  input: ComputeRecordsInput,
  index: ActiveCoachIndex,
  best: Map<string, RecordCandidate>,
): void {
  const careerMappings: Array<{ recordKey: string; stat: Parameters<typeof resolvePlayerStat>[1] }> = [
    { recordKey: "career_pass_yards", stat: "passYards" },
    { recordKey: "career_pass_tds", stat: "passTDs" },
    { recordKey: "career_rush_yards", stat: "rushYards" },
    { recordKey: "career_rush_tds", stat: "rushTDs" },
    { recordKey: "career_rec_yards", stat: "recYards" },
    { recordKey: "career_rec_tds", stat: "recTDs" },
    { recordKey: "career_def_sacks", stat: "defSacks" },
    { recordKey: "career_def_ints", stat: "defInts" },
  ];

  for (const career of input.careers ?? []) {
    /* Strict scoping: sum ONLY seasons where user_controlled === true and school maps to an active human coach */
    const dynastyStartYear = resolveFloor(input);
    const userSeasons = (career.seasons ?? []).filter((s) => {
      if (!s.user_controlled) return false;
      if (!isDynastySeasonYear(s.season, dynastyStartYear)) return false;
      const bySchool = index.byTeamName.get(normalizeKey(s.school));
      const byCurrentTeam = index.byTeamKey.get(career.team_key);
      return Boolean(bySchool ?? byCurrentTeam);
    });
    if (userSeasons.length === 0) continue;

    const latestSeason = userSeasons[userSeasons.length - 1];
    const coach =
      index.byTeamName.get(normalizeKey(latestSeason.school)) ??
      index.byTeamKey.get(career.team_key);
    if (!coach) continue;

    const playerName = (career.first_name + " " + career.last_name).trim();
    const holderKey = "player:" + coach.user_id + ":" + career.player_key;

    for (const mapping of careerMappings) {
      let total = 0;
      let foundAny = false;
      for (const s of userSeasons) {
        const val = resolvePlayerStat(s.stats, mapping.stat);
        if (val !== undefined) {
          total += val;
          foundAny = true;
        }
      }
      if (!foundAny || total <= 0) continue;

      pushBestCandidate(best, {
        recordKey: mapping.recordKey,
        value: Math.round(total * 10) / 10,
        holderKey,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: coach.team_key,
        holderTeamName: latestSeason.school || coach.team_name,
        holderPlayerKey: career.player_key,
        holderPlayerName: playerName,
        holderPosition: career.position,
        season: latestSeason.season,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
        userSeasonCount: userSeasons.length,
      });
    }
  }
}

function computeChampionshipsAndAwards(
  input: ComputeRecordsInput,
  index: ActiveCoachIndex,
  best: Map<string, RecordCandidate>,
): void {
  const nattyCounts = new Map<number, { count: number; latestSeason: number; teamName: string }>();
  const confCounts = new Map<number, { count: number; latestSeason: number; teamName: string }>();
  const heismanCounts = new Map<number, { count: number; latestSeason: number; teamName: string; playerName?: string }>();

  const resolveHistoryCoach = (entry: HistoryEntry): Member | undefined => {
    if (entry.team.user && entry.team.user.trim().toLowerCase() === SYNC_ACCOUNT) return undefined;
    if (entry.team.user) {
      const byUser = index.byUserName.get(normalizeKey(entry.team.user));
      if (byUser) return byUser;
    }
    if (entry.team.team_key > 0) {
      const byTeamKey = index.byTeamKey.get(entry.team.team_key);
      if (byTeamKey) return byTeamKey;
    }
    return index.byTeamName.get(normalizeKey(entry.team.name));
  };

  const dynastyStartYear = resolveFloor(input);
  for (const entry of input.history ?? []) {
    /* Real life history before the dynasty began is never credited to a coach */
    if (!isDynastySeasonYear(entry.season, dynastyStartYear)) continue;
    const coach = resolveHistoryCoach(entry);
    if (!coach) continue;

    if (entry.kind === "national_championship") {
      const prev = nattyCounts.get(coach.user_id) ?? { count: 0, latestSeason: entry.season, teamName: entry.team.name };
      prev.count += 1;
      if (entry.season >= prev.latestSeason) {
        prev.latestSeason = entry.season;
        prev.teamName = entry.team.name;
      }
      nattyCounts.set(coach.user_id, prev);
    } else if (entry.kind === "conference_championship") {
      const prev = confCounts.get(coach.user_id) ?? { count: 0, latestSeason: entry.season, teamName: entry.team.name };
      prev.count += 1;
      if (entry.season >= prev.latestSeason) {
        prev.latestSeason = entry.season;
        prev.teamName = entry.team.name;
      }
      confCounts.set(coach.user_id, prev);
    } else if (entry.kind === "award" && /heisman/i.test(entry.title)) {
      const prev = heismanCounts.get(coach.user_id) ?? {
        count: 0,
        latestSeason: entry.season,
        teamName: entry.team.name,
        playerName: entry.name,
      };
      prev.count += 1;
      if (entry.season >= prev.latestSeason) {
        prev.latestSeason = entry.season;
        prev.teamName = entry.team.name;
        prev.playerName = entry.name;
      }
      heismanCounts.set(coach.user_id, prev);
    }
  }

  for (const [userId, data] of nattyCounts) {
    const coach = index.byUserId.get(userId);
    if (!coach) continue;
    pushBestCandidate(best, {
      recordKey: "natty_titles",
      value: data.count,
      holderKey: "coach:" + coach.user_id,
      holderMemberUserId: coach.user_id,
      holderUserName: coach.user_name,
      holderTeamKey: coach.team_key,
      holderTeamName: data.teamName || coach.team_name,
      season: data.latestSeason,
      weekLabel: "National Championship",
      apiPeriodKey: input.apiPeriodKey,
    });
  }

  for (const [userId, data] of confCounts) {
    const coach = index.byUserId.get(userId);
    if (!coach) continue;
    pushBestCandidate(best, {
      recordKey: "conf_titles",
      value: data.count,
      holderKey: "coach:" + coach.user_id,
      holderMemberUserId: coach.user_id,
      holderUserName: coach.user_name,
      holderTeamKey: coach.team_key,
      holderTeamName: data.teamName || coach.team_name,
      season: data.latestSeason,
      weekLabel: "Conference Championships",
      apiPeriodKey: input.apiPeriodKey,
    });
  }

  for (const [userId, data] of heismanCounts) {
    const coach = index.byUserId.get(userId);
    if (!coach) continue;
    pushBestCandidate(best, {
      recordKey: "heisman_wins",
      value: data.count,
      holderKey: "coach:" + coach.user_id,
      holderMemberUserId: coach.user_id,
      holderUserName: coach.user_name,
      holderTeamKey: coach.team_key,
      holderTeamName: data.teamName || coach.team_name,
      holderPlayerName: data.playerName,
      season: data.latestSeason,
      weekLabel: input.currentWeekLabel,
      apiPeriodKey: input.apiPeriodKey,
    });
  }

  /* All-Americans (single season and franchise career) */
  const careerAaCounts = new Map<number, { count: number; latestSeason: number; teamName: string }>();
  for (const batch of input.allAmericansBySeason ?? []) {
    if (!isDynastySeasonYear(batch.season, dynastyStartYear)) continue;
    /* Final All American teams only; Preseason teams are projections */
    const finalTeams = (batch.teams ?? []).filter(
      (aaTeam) => typeof aaTeam.team === "string" && !/^\s*preseason/i.test(aaTeam.team),
    );
    if (finalTeams.length === 0) continue;
    const seasonPlayerKeys = new Map<number, Set<number>>();
    for (const aaTeam of finalTeams) {
      for (const player of aaTeam.players) {
        const coach = index.byTeamKey.get(player.team_key) ?? index.byTeamName.get(normalizeKey(player.team_name));
        if (!coach) continue;
        const set = seasonPlayerKeys.get(coach.user_id) ?? new Set<number>();
        set.add(player.player_key);
        seasonPlayerKeys.set(coach.user_id, set);
      }
    }
    for (const [userId, playerSet] of seasonPlayerKeys) {
      const coach = index.byUserId.get(userId);
      if (!coach) continue;
      const count = playerSet.size;
      if (count > 0) {
        pushBestCandidate(best, {
          recordKey: "all_americans_season",
          value: count,
          holderKey: "coach:" + coach.user_id,
          holderMemberUserId: coach.user_id,
          holderUserName: coach.user_name,
          holderTeamKey: coach.team_key,
          holderTeamName: coach.team_name,
          season: batch.season,
          weekLabel: input.currentWeekLabel,
          apiPeriodKey: input.apiPeriodKey,
        });

        const prev = careerAaCounts.get(userId) ?? { count: 0, latestSeason: batch.season, teamName: coach.team_name };
        prev.count += count;
        if (batch.season >= prev.latestSeason) {
          prev.latestSeason = batch.season;
        }
        careerAaCounts.set(userId, prev);
      }
    }
  }

  for (const [userId, data] of careerAaCounts) {
    const coach = index.byUserId.get(userId);
    if (!coach) continue;
    pushBestCandidate(best, {
      recordKey: "all_americans_career",
      value: data.count,
      holderKey: "coach:" + coach.user_id,
      holderMemberUserId: coach.user_id,
      holderUserName: coach.user_name,
      holderTeamKey: coach.team_key,
      holderTeamName: data.teamName,
      season: data.latestSeason,
      weekLabel: input.currentWeekLabel,
      apiPeriodKey: input.apiPeriodKey,
    });
  }
}

function computeRecruitingAndDraftRecords(
  input: ComputeRecordsInput,
  index: ActiveCoachIndex,
  best: Map<string, RecordCandidate>,
): void {
  const dynastyStartYear = resolveFloor(input);
  for (const cls of input.recruitingClasses ?? []) {
    if (!cls.user_team) continue;
    /* Missing or pre dynasty class years are dropped, never defaulted to the current season */
    if (!isDynastySeasonYear(cls.class_year, dynastyStartYear)) continue;
    const coach = index.byTeamKey.get(cls.team_key) ?? index.byTeamName.get(normalizeKey(cls.name));
    if (!coach) continue;

    if (cls.points > 0) {
      pushBestCandidate(best, {
        recordKey: "recruiting_class_points",
        value: cls.points,
        holderKey: "coach:" + coach.user_id,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: cls.team_key,
        holderTeamName: cls.name,
        season: cls.class_year || input.currentSeason,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }

    if (cls.rank >= 1) {
      pushBestCandidate(best, {
        recordKey: "recruiting_class_rank",
        value: cls.rank,
        holderKey: "coach:" + coach.user_id,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: cls.team_key,
        holderTeamName: cls.name,
        season: cls.class_year || input.currentSeason,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }

    if (cls.commits.five_star > 0) {
      pushBestCandidate(best, {
        recordKey: "recruiting_five_stars",
        value: cls.commits.five_star,
        holderKey: "coach:" + coach.user_id,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: cls.team_key,
        holderTeamName: cls.name,
        season: cls.class_year || input.currentSeason,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }

    const blueChips = cls.commits.five_star + cls.commits.four_star;
    if (blueChips > 0) {
      pushBestCandidate(best, {
        recordKey: "recruiting_blue_chips",
        value: blueChips,
        holderKey: "coach:" + coach.user_id,
        holderMemberUserId: coach.user_id,
        holderUserName: coach.user_name,
        holderTeamKey: cls.team_key,
        holderTeamName: cls.name,
        season: cls.class_year || input.currentSeason,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }
  }

  /* NFL Draft results */
  const draftByCoachSeason = new Map<
    string,
    { coach: Member; teamKey: number; teamName: string; season: number; total: number; round1: number }
  >();
  let bestDraftedPlayer: { pick: DraftResultRecord; coach: Member } | undefined;

  for (const pick of input.draftResults ?? []) {
    if (!pick.user_team) continue;
    /* Missing or pre dynasty draft seasons are dropped, never defaulted to the current season */
    if (!isDynastySeasonYear(pick.season, dynastyStartYear)) continue;
    const coach = index.byTeamKey.get(pick.team_key) ?? index.byTeamName.get(normalizeKey(pick.team_name));
    if (!coach) continue;

    const season = pick.season as number;
    const key = coach.user_id + ":" + season;
    const bucket = draftByCoachSeason.get(key) ?? {
      coach,
      teamKey: pick.team_key,
      teamName: pick.team_name,
      season,
      total: 0,
      round1: 0,
    };
    bucket.total += 1;
    if (pick.round === 1) bucket.round1 += 1;
    draftByCoachSeason.set(key, bucket);

    if (
      !bestDraftedPlayer ||
      pick.overall > bestDraftedPlayer.pick.overall ||
      (pick.overall === bestDraftedPlayer.pick.overall && pick.round < bestDraftedPlayer.pick.round)
    ) {
      bestDraftedPlayer = { pick, coach };
    }
  }

  for (const bucket of draftByCoachSeason.values()) {
    if (bucket.total > 0) {
      pushBestCandidate(best, {
        recordKey: "draft_total_picks",
        value: bucket.total,
        holderKey: "coach:" + bucket.coach.user_id,
        holderMemberUserId: bucket.coach.user_id,
        holderUserName: bucket.coach.user_name,
        holderTeamKey: bucket.teamKey,
        holderTeamName: bucket.teamName,
        season: bucket.season,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }
    if (bucket.round1 > 0) {
      pushBestCandidate(best, {
        recordKey: "draft_first_rounders",
        value: bucket.round1,
        holderKey: "coach:" + bucket.coach.user_id,
        holderMemberUserId: bucket.coach.user_id,
        holderUserName: bucket.coach.user_name,
        holderTeamKey: bucket.teamKey,
        holderTeamName: bucket.teamName,
        season: bucket.season,
        weekLabel: input.currentWeekLabel,
        apiPeriodKey: input.apiPeriodKey,
      });
    }
  }

  if (bestDraftedPlayer) {
    const { pick, coach } = bestDraftedPlayer;
    const playerName = (pick.first_name + " " + pick.last_name).trim();
    pushBestCandidate(best, {
      recordKey: "draft_highest_ovr",
      value: pick.overall,
      holderKey: "player:" + coach.user_id + ":" + pick.player_key,
      holderMemberUserId: coach.user_id,
      holderUserName: coach.user_name,
      holderTeamKey: pick.team_key,
      holderTeamName: pick.team_name,
      holderPlayerKey: pick.player_key,
      holderPlayerName: playerName,
      holderPosition: pick.position,
      season: pick.season as number,
      weekLabel: input.currentWeekLabel,
      apiPeriodKey: input.apiPeriodKey,
      metadata: { round: pick.round },
    });
  }
}

export const NEW_RECORD_KEYS = [
  "pvp_win_pct",
  "pvp_losing_streak",
  "comeback_pvp",
  "postseason_wins",
  "rivalry_most_meetings",
] as const;

export function isPostseasonGame(game: Pick<Game, "displayed_week" | "bowl_name">): boolean {
  const label = (game.displayed_week ?? "") + " " + (game.bowl_name ?? "");
  if (Boolean(game.bowl_name?.trim())) return true;
  return /\b(?:conference\s+champ(?:ionship)?s?|conf\.?\s+champ(?:ionship)?s?|ccg|champ(?:ionship)?s?|national\s+champ(?:ionship)?|ncg|natty|bowls?|playoffs?|cfp|college\s+football\s+playoff|quarterfinals?|semifinals?|first\s+round|postseason|post-season)\b|\bpost\s*(?:wk|week)\b/i.test(label);
}

function regulationQuarters(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length < 4) return null;
  const quarters = raw.slice(0, 4);
  return quarters.every((q) => typeof q === "number" && Number.isFinite(q)) ? (quarters as number[]) : null;
}

function boxTeam(box: unknown, side: "Home" | "Away"): unknown {
  if (!box || typeof box !== "object") return undefined;
  const team = (box as Record<string, unknown>)[side];
  if (!team || typeof team !== "object") return undefined;
  return (team as Record<string, unknown>).Quarters;
}

function computeAddedRecords(input: ComputeRecordsInput, index: ActiveCoachIndex): RecordCandidate[] {
  const seen = new Set<number>();
  const games = sortGamesChronologically(input.games ?? [], resolveFloor(input)).filter((g) => {
    if (seen.has(g.key)) return false;
    seen.add(g.key);
    return true;
  });
  const boxes = new Map<number, Game>();
  for (const g of input.boxScoreGames ?? []) boxes.set(g.key, g);

  const best = new Map<string, RecordCandidate>();
  const coachCandidate = (
    recordKey: string,
    value: number,
    game: Game,
    coachIsHome: boolean,
    extra: Partial<RecordCandidate> = {},
  ): RecordCandidate => {
    const side = coachIsHome ? game.home : game.away;
    const other = coachIsHome ? game.away : game.home;
    const coach = resolveHumanFromSide(side, index)!;
    const opponent = resolveHumanFromSide(other, index);
    const def = getRecordDefinition(recordKey)!;
    return {
      recordKey,
      value,
      displayValue: def.formatValue(value),
      holderKey: "coach:" + coach.user_id,
      holderMemberUserId: coach.user_id,
      holderUserName: coach.user_name,
      holderTeamKey: side.team_key,
      holderTeamName: side.team,
      opponentMemberUserId: opponent?.user_id,
      opponentUserName: opponent?.user_name,
      opponentTeamKey: other.team_key,
      opponentTeamName: other.team,
      season: game.season,
      weekLabel: formatInGameWeekLabel(game.displayed_week, game.week),
      apiPeriodKey: input.apiPeriodKey,
      gameKey: String(game.key),
      matchupContext: game.kind === "user_vs_user" ? "pvp" : "cpu",
      ...extra,
    };
  };

  interface Standing {
    wins: number;
    losses: number;
    ties: number;
    game: Game;
    isHome: boolean;
  }
  const standings = new Map<number, Standing>();
  const losing = new Map<number, number>();
  const postseason = new Map<number, number>();
  const pairs = new Map<string, { a: Member; b: Member; aHome: boolean; winsA: number; winsB: number; ties: number; total: number; game: Game; min: number }>();

  const updateStanding = (coach: Member, game: Game, isHome: boolean) => {
    const prev = standings.get(coach.user_id) ?? { wins: 0, losses: 0, ties: 0, game, isHome };
    const diff = isHome ? game.home.score - game.away.score : game.away.score - game.home.score;
    if (diff > 0) prev.wins += 1;
    else if (diff < 0) prev.losses += 1;
    else prev.ties += 1;
    prev.game = game;
    prev.isHome = isHome;
    standings.set(coach.user_id, prev);
  };

  for (const game of games) {
    const homeCoach = resolveHumanFromSide(game.home, index);
    const awayCoach = resolveHumanFromSide(game.away, index);
    const tied = game.home.score === game.away.score;
    const homeWon = game.home.score > game.away.score;
    const winner = tied ? undefined : homeWon ? homeCoach : awayCoach;
    const loser = tied ? undefined : homeWon ? awayCoach : homeCoach;

    if (winner && isPostseasonGame(game)) {
      const count = (postseason.get(winner.user_id) ?? 0) + 1;
      postseason.set(winner.user_id, count);
      pushBestCandidate(best, coachCandidate("postseason_wins", count, game, homeWon));
    }

    if (game.kind !== "user_vs_user" || !homeCoach || !awayCoach || homeCoach.user_id === awayCoach.user_id) {
      continue;
    }

    updateStanding(homeCoach, game, true);
    updateStanding(awayCoach, game, false);

    if (loser) {
      const count = (losing.get(loser.user_id) ?? 0) + 1;
      losing.set(loser.user_id, count);
      if (winner) losing.set(winner.user_id, 0);
      if (count >= 3) {
        pushBestCandidate(best, coachCandidate("pvp_losing_streak", count, game, !homeWon));
      }
    } else {
      losing.set(homeCoach.user_id, 0);
      losing.set(awayCoach.user_id, 0);
    }

    const min = Math.min(homeCoach.user_id, awayCoach.user_id);
    const max = Math.max(homeCoach.user_id, awayCoach.user_id);
    const key = min + ":" + max;
    const aIsHome = homeCoach.user_id === min;
    const pair = pairs.get(key) ?? {
      a: aIsHome ? homeCoach : awayCoach,
      b: aIsHome ? awayCoach : homeCoach,
      aHome: aIsHome,
      winsA: 0,
      winsB: 0,
      ties: 0,
      total: 0,
      game,
      min,
    };
    pair.total += 1;
    if (tied) pair.ties += 1;
    else if (winner?.user_id === min) pair.winsA += 1;
    else pair.winsB += 1;
    pair.game = game;
    pair.aHome = aIsHome;
    pairs.set(key, pair);

    if (!tied) {
      const box = boxes.get(game.key)?.box_score ?? game.box_score;
      const homeQ = regulationQuarters(boxTeam(box, "Home"));
      const awayQ = regulationQuarters(boxTeam(box, "Away"));
      if (homeQ && awayQ) {
        let homeTotal = 0;
        let awayTotal = 0;
        let deficit = 0;
        let quarter = 0;
        for (let i = 0; i < 4; i += 1) {
          homeTotal += homeQ[i];
          awayTotal += awayQ[i];
          const d = homeWon ? awayTotal - homeTotal : homeTotal - awayTotal;
          if (d > deficit) {
            deficit = d;
            quarter = i + 1;
          }
        }
        const overtime = determineOvertime(box, {
          home: { score: game.home.score },
          away: { score: game.away.score },
        });
        if (deficit >= 8) {
          const winnerScore = homeWon ? game.home.score : game.away.score;
          const loserScore = homeWon ? game.away.score : game.home.score;
          pushBestCandidate(
            best,
            coachCandidate("comeback_pvp", deficit, game, homeWon, {
              displayValue:
                getRecordDefinition("comeback_pvp")!.formatValue(deficit) + (overtime ? " in Overtime" : ""),
              metadata: {
                deficit,
                quarter,
                overtime,
                scoreline: winnerScore + " to " + loserScore,
              },
            }),
          );
        }
      }
    }
  }

  const eligible = [...standings.values()].filter((s) => s.wins + s.losses + s.ties >= 5);
  eligible.sort((x, y) => {
    const xv = (x.wins + x.ties * 0.5) / (x.wins + x.losses + x.ties);
    const yv = (y.wins + y.ties * 0.5) / (y.wins + y.losses + y.ties);
    return yv - xv || y.wins - x.wins;
  });
  if (eligible.length > 0) {
    const top = eligible[0];
    const total = top.wins + top.losses + top.ties;
    const value = ((top.wins + top.ties * 0.5) / total) * 100;
    const record = top.wins + "-" + top.losses + (top.ties > 0 ? "-" + top.ties : "");
    best.set(
      "pvp_win_pct",
      coachCandidate("pvp_win_pct", value, top.game, top.isHome, {
        displayValue: getRecordDefinition("pvp_win_pct")!.formatValue(value) + " (" + record + ")",
        metadata: { wins: top.wins, losses: top.losses, ties: top.ties, games: total },
      }),
    );
  }

  for (const [key, pair] of pairs) {
    if (pair.total < (getRecordDefinition("rivalry_most_meetings")!.minSample ?? 1)) continue;
    const series =
      pair.a.user_name + " " + pair.winsA + ", " + pair.b.user_name + " " + pair.winsB +
      (pair.ties > 0 ? ", " + pair.ties + " tied" : "");
    pushBestCandidate(
      best,
      coachCandidate("rivalry_most_meetings", pair.total, pair.game, pair.aHome, {
        holderKey: "pair:" + key,
        displayValue: getRecordDefinition("rivalry_most_meetings")!.formatValue(pair.total) + " (" + series + ")",
        metadata: { winsA: pair.winsA, winsB: pair.winsB, ties: pair.ties, totalMeetings: pair.total },
      }),
    );
  }

  return [...best.values()];
}

export function computeNewRecordCandidates(input: ComputeRecordsInput): RecordCandidate[] {
  return computeAddedRecords(input, buildActiveCoachIndex(input.members));
}

export function computeRecordCandidates(input: ComputeRecordsInput): RecordCandidate[] {
  const index = buildActiveCoachIndex(input.members);
  const best = new Map<string, RecordCandidate>();

  computeScheduleRecords(input, index, best);
  computeEloRecords(input, index, best);
  computeBoxScoreRecords(input, index, best);
  computeSingleSeasonRecords(input, index, best);
  computeCareerRecords(input, index, best);
  computeChampionshipsAndAwards(input, index, best);
  computeRecruitingAndDraftRecords(input, index, best);

  for (const candidate of computeAddedRecords(input, index)) best.set(candidate.recordKey, candidate);
  /* The evaluator skips inactive categories; keeping their computation allows them to be restored. */
  return [...best.values()].sort((a, b) => a.recordKey.localeCompare(b.recordKey));
}
