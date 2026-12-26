import type {
  Award,
  Game,
  GameSide,
  HeismanRank,
  Member,
  Period,
  Standing,
} from "cfb27-dynasty";
import {
  ELO_STAGE,
  eloWinProbability,
  type EloGame,
  type EloHistoryEntry,
  type EloPeriod,
  type EloRating,
} from "@/lib/elo";
import {
  normalizeDisplayName,
  resolveCoachDisplayName,
} from "@/lib/dynasty/coachName";
import { findLeagueOwner } from "@/lib/grok/roasts";
import type { RosterTalentReport } from "@/lib/roster/talent";

const SYNC_ACCOUNT = "pc-sync-01";
const PRESEASON_REGEX = /^pre(?:season|[-\s]?season)?(?:\s*(?:wk\.?|week)\s*\d+)?$/i;

export type NewsletterSectionId =
  | "results"
  | "standouts"
  | "elo"
  | "recruiting"
  | "records"
  | "rumors"
  | "slate"
  | "storylines";

export interface NewsletterTeamRef {
  teamKey: number;
  teamName: string;
  ownerName?: string;
  memberUserId?: number;
  discordUserId?: string;
  registered: boolean;
}

export interface NewsletterResultGame {
  gameKey: number;
  weekLabel: string;
  kind: "user_vs_user" | "user_vs_cpu";
  home: { team: NewsletterTeamRef; score: number; rankAtGame?: number };
  away: { team: NewsletterTeamRef; score: number; rankAtGame?: number };
  winnerTeamKey?: number;
  margin: number;
  upset?: {
    underdogTeamKey: number;
    underdogWinProbability?: number;
    basis: "elo" | "rank";
  };
  reportedPvpScore?: { teamOneScore: number; teamTwoScore: number };
}

export interface NewsletterStandout {
  source: "award" | "heisman";
  award?: string;
  playerName: string;
  position: string;
  teamKey: number;
  teamName: string;
  statLine: string;
  game?: string;
  heismanRank?: number;
  movement?: number;
}

export interface NewsletterEloSection {
  weekLabel?: string;
  rankings: Array<{
    rank: number;
    coachName: string;
    teamName?: string;
    rating: number;
    record: string;
    ratingChange: number;
    rankChange: number;
  }>;
  topRiser?: { coachName: string; ratingChange: number; rankChange: number };
  topFaller?: { coachName: string; ratingChange: number; rankChange: number };
  leader?: { coachName: string; teamName?: string; rating: number };
}

export interface NewsletterSlateGame {
  gameKey: number;
  weekLabel: string;
  away: NewsletterTeamRef;
  home: NewsletterTeamRef;
  awayWinProbability?: number;
  homeWinProbability?: number;
  probabilityBasis?: "elo" | "overall";
  talent?: {
    awayLineupAverage: number | null;
    homeLineupAverage: number | null;
    edgeTeamKey?: number;
  };
  headToHead?: { homeWins: number; awayWins: number; ties: number };
  rivalry: boolean;
  marqueeScore: number;
  /** True when this game is the stored Game of the Week. */
  gameOfTheWeek?: boolean;
  /** True when both sides are league members. */
  memberVsMember: boolean;
  /** Set when a late backfill finds the slate game already played. */
  finalScore?: { away: number; home: number };
}

export interface NewsletterRumorHighlight {
  headline: string;
  text: string;
  recruitName: string;
  subjectTeamName: string;
  subjectCoachName: string;
  rivalTeamName?: string;
  heatScore: number;
}

export interface NewsletterStoryline {
  kind: "streak" | "new_leader" | "rank_jump" | "coach_move" | "recap";
  text: string;
  teamKeys: number[];
}

export interface NewsletterPacket {
  version: 1;
  leagueId: number;
  season: number;
  periodId: number;
  periodText: string;
  editionKind: "weekly" | "season_preview";
  recap?: { season: number; stage: number; week: number; weekLabel: string };
  teams: NewsletterTeamRef[];
  results?: {
    games: NewsletterResultGame[];
    upsets: NewsletterResultGame[];
    userVsCpu: NewsletterResultGame[];
    unplayedCount?: number;
  };
  standouts?: NewsletterStandout[];
  elo?: NewsletterEloSection;
  recruiting?: { markdown: string; leaderTeamKey?: number };
  records?: { markdown: string };
  rumors?: NewsletterRumorHighlight[];
  /** In-game label for this edition, such as Week 1. */
  editionLabel?: string;
  slate?: { games: NewsletterSlateGame[]; marquee?: NewsletterSlateGame };
  storylines?: NewsletterStoryline[];
  omitted: Array<{ section: NewsletterSectionId; reason: string }>;
  generatedAt: string;
}

/** Structural match for DynastyMemberLink (avoids bot/ import in lib/). */
export interface NewsletterMemberLink {
  discordUserId: string;
  leagueId: number;
  memberUserId: number;
  teamKey: number;
  displayName?: string | null;
}

/** Structural match for EloRankings (avoids bot/ import in lib/). */
export interface NewsletterEloRankingItem extends EloRating {
  discordUserId: string;
  memberUserId: number;
  userName: string;
  coachName: string;
  ratingChange: number;
  rank: number;
  rankChange: number;
}

export interface NewsletterEloRankingsInput {
  leagueId: number;
  kFactor: number;
  latestWeek?: EloPeriod & { weekLabel: string };
  rankings: NewsletterEloRankingItem[];
  unregistered: EloRating[];
  recentChanges: Array<EloHistoryEntry & { name: string; opponentName: string }>;
}

/** Structural match for PvpScore (avoids bot/ import in lib/). */
export interface NewsletterPvpScoreInput {
  year: number;
  week: string;
  teamOneName: string;
  teamOneScore: number;
  teamTwoName: string;
  teamTwoScore: number;
}

/** Structural match for CoachSeason (avoids bot/ import in lib/). */
export interface NewsletterCoachSeasonInput {
  year: number;
  assignments: Array<{ coach: string; program: string }>;
}

export interface NewsletterPacketInput {
  leagueId: number;
  period: Period;
  editionKind: "weekly" | "season_preview";
  generatedAt: string;
  currentSlateLabel: string;
  members: Member[];
  links: NewsletterMemberLink[];
  schedule: Game[];
  recapPeriod?: EloPeriod & { weekLabel?: string };
  periodOfGame?: (game: Game) => EloPeriod;
  awards?: Award[];
  heisman?: HeismanRank[];
  elo?: NewsletterEloRankingsInput;
  eloGames?: EloGame[];
  recruitingMarkdown?: string;
  recordBookMarkdown?: string;
  rumors?: NewsletterRumorHighlight[];
  recruitingLeaderTeamKey?: number;
  standings?: Standing[];
  talent?: RosterTalentReport;
  headToHead?: Record<string, { homeWins: number; awayWins: number; ties: number }>;
  pvpScores?: NewsletterPvpScoreInput[];
  coachSeasons?: NewsletterCoachSeasonInput[];
  /** Stored Game of the Week key for the current slate, when known. */
  gameOfTheWeekKey?: number | null;
  /** Optional explicit omission reasons from I/O loaders. */
  omissionHints?: Partial<Record<NewsletterSectionId, string>>;
}

export function isPreseasonPeriod(period: Pick<Period, "season" | "season_text">): boolean {
  const yearPrefix = new RegExp(`^${period.season}\\s*[-:]?\\s*`, "i");
  const label = period.season_text
    .trim()
    .replace(yearPrefix, "")
    .trim()
    .replace(/\s+/g, " ");
  return PRESEASON_REGEX.test(label);
}

function defaultPeriodOfGame(game: Game): EloPeriod {
  const label = `${game.displayed_week} ${game.bowl_name ?? ""}`;
  const stage = /national\s+champ/i.test(label)
    ? ELO_STAGE.nationalChampionship
    : /champ/i.test(label)
      ? ELO_STAGE.conferenceChampionship
      : game.bowl_name || /bowl|playoff|cfp|quarter|semi/i.test(label)
        ? ELO_STAGE.postseason
        : ELO_STAGE.regular;
  return { season: game.season, stage, week: game.week };
}

function samePeriod(a: EloPeriod, b: EloPeriod): boolean {
  return a.season === b.season && a.stage === b.stage && a.week === b.week;
}

function isHumanSide(side: GameSide): boolean {
  return side.user_id > 0 && side.user_name?.trim().toLowerCase() !== SYNC_ACCOUNT;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function sameProgramPure(first: string, second: string): boolean {
  if (normalizeText(first) === normalizeText(second)) return true;
  const firstProgram = findLeagueOwner(first)?.team;
  return firstProgram !== undefined && firstProgram === findLeagueOwner(second)?.team;
}

function cleanRank(rank: number | undefined): number | undefined {
  return typeof rank === "number" && rank > 0 ? rank : undefined;
}

function formatRecord(r: { wins: number; losses: number; ties: number }): string {
  return r.ties > 0 ? `${r.wins}-${r.losses}-${r.ties}` : `${r.wins}-${r.losses}`;
}

function matchReportedPvpScore(
  game: Game,
  pvpScores: NewsletterPvpScoreInput[] | undefined,
): { teamOneScore: number; teamTwoScore: number } | undefined {
  if (!pvpScores || pvpScores.length === 0) return undefined;
  const homeNorm = normalizeText(game.home.team);
  const awayNorm = normalizeText(game.away.team);
  const weekNorm = normalizeText(game.displayed_week);

  for (const score of pvpScores) {
    if (score.year !== game.season) continue;
    if (normalizeText(score.week) !== weekNorm) continue;
    const t1 = normalizeText(score.teamOneName);
    const t2 = normalizeText(score.teamTwoName);
    if (t1 === homeNorm && t2 === awayNorm) {
      if (score.teamOneScore === game.home.score && score.teamTwoScore === game.away.score) {
        return { teamOneScore: score.teamOneScore, teamTwoScore: score.teamTwoScore };
      }
      return undefined;
    }
    if (t1 === awayNorm && t2 === homeNorm) {
      if (score.teamOneScore === game.away.score && score.teamTwoScore === game.home.score) {
        return { teamOneScore: score.teamOneScore, teamTwoScore: score.teamTwoScore };
      }
      return undefined;
    }
  }
  return undefined;
}

function computeStreaks(
  elo: NewsletterEloRankingsInput | undefined,
  eloGames: EloGame[] | undefined,
  teamKeyByDiscordId: Map<string, number>,
  resolveEloCoachName: (entry: {
    discordUserId?: string;
    memberUserId?: number;
    coachName?: string;
    name?: string;
  }) => string,
): NewsletterStoryline[] {
  if (!elo || elo.rankings.length === 0) return [];
  const storylines: NewsletterStoryline[] = [];

  if (eloGames && eloGames.length > 0) {
    // Walk games newest-first per registered coach (discordUserId)
    const sorted = [...eloGames].sort(
      (a, b) =>
        b.season - a.season ||
        b.stage - a.stage ||
        b.week - a.week ||
        b.gameKey.localeCompare(a.gameKey),
    );
    for (const ranking of elo.rankings) {
      const discordId = ranking.discordUserId;
      if (!discordId) continue;
      let streakType: "W" | "L" | undefined;
      let streakLen = 0;
      for (const game of sorted) {
        const isSideOne = game.sideOne.discordUserId === discordId;
        const isSideTwo = game.sideTwo.discordUserId === discordId;
        if (!isSideOne && !isSideTwo) continue;
        if (game.winner === 0) break;
        const won = (isSideOne && game.winner === 1) || (isSideTwo && game.winner === 2);
        const result: "W" | "L" = won ? "W" : "L";
        if (!streakType) {
          streakType = result;
          streakLen = 1;
        } else if (streakType === result) {
          streakLen += 1;
        } else {
          break;
        }
      }
      if (streakType && streakLen >= 3) {
        const teamKey = teamKeyByDiscordId.get(discordId);
        const coach = resolveEloCoachName(ranking);
        storylines.push({
          kind: "streak",
          text:
            streakType === "W"
              ? `${coach} is on a ${streakLen}-game winning streak.`
              : `${coach} has dropped ${streakLen} straight games.`,
          teamKeys: teamKey !== undefined ? [teamKey] : [],
        });
      }
    }
    return storylines;
  }

  // Fallback to recentChanges grouped by playerKey (already newest first)
  const byPlayer = new Map<string, Array<{ result: "win" | "loss" | "tie" }>>();
  for (const change of elo.recentChanges) {
    const arr = byPlayer.get(change.playerKey) ?? [];
    arr.push({ result: change.result });
    byPlayer.set(change.playerKey, arr);
  }
  for (const ranking of elo.rankings) {
    const entries = byPlayer.get(ranking.playerKey);
    if (!entries || entries.length < 3) continue;
    let streakType: "W" | "L" | undefined;
    let streakLen = 0;
    for (const entry of entries) {
      if (entry.result === "tie") break;
      const res: "W" | "L" = entry.result === "win" ? "W" : "L";
      if (!streakType) {
        streakType = res;
        streakLen = 1;
      } else if (streakType === res) {
        streakLen += 1;
      } else {
        break;
      }
    }
    if (streakType && streakLen >= 3) {
      const teamKey = ranking.discordUserId ? teamKeyByDiscordId.get(ranking.discordUserId) : undefined;
      const coach = resolveEloCoachName(ranking);
      storylines.push({
        kind: "streak",
        text:
          streakType === "W"
            ? `${coach} is on a ${streakLen}-game winning streak.`
            : `${coach} has dropped ${streakLen} straight games.`,
        teamKeys: teamKey !== undefined ? [teamKey] : [],
      });
    }
  }
  return storylines;
}


/** Drop the sync account's team and swap raw API period text for the in-game week label. */
function cleanRecruitingMarkdown(
  markdown: string | undefined,
  syncTeamNames: string[],
  slateLabel: string,
): string | undefined {
  const trimmed = markdown?.trim();
  if (!trimmed) return undefined;
  const lines = trimmed.split("\n").filter((line) => {
    const lower = line.toLowerCase();
    const isStanding = /^\s*[-*]?\s*#\d+\b/.test(line);
    if (!isStanding) return true;
    return !syncTeamNames.some((team) => lower.includes(team.toLowerCase()));
  });
  const label = slateLabel.trim();
  return lines
    .map((line) => (label ? line.replace(/\b\d{4}\s+(?:wk\.?|week)\s*\d+\b/gi, label) : line))
    .join("\n")
    .trim();
}

export function buildNewsletterPacket(input: NewsletterPacketInput): NewsletterPacket {
  const periodOf = input.periodOfGame ?? defaultPeriodOfGame;
  const omitted: Array<{ section: NewsletterSectionId; reason: string }> = [];

  // 1. Teams from /members + links (never drop unregistered members; ignore sync account)
  const linksByMemberId = new Map<number, NewsletterMemberLink>();
  const linksByDiscordId = new Map<string, NewsletterMemberLink>();
  for (const link of input.links) {
    linksByMemberId.set(link.memberUserId, link);
    linksByDiscordId.set(link.discordUserId, link);
  }

  const resolveEloCoachName = (entry: {
    discordUserId?: string;
    memberUserId?: number;
    coachName?: string;
    name?: string;
  }): string => {
    const link =
      (entry.discordUserId ? linksByDiscordId.get(entry.discordUserId) : undefined) ??
      (entry.memberUserId !== undefined ? linksByMemberId.get(entry.memberUserId) : undefined);
    return normalizeDisplayName(link?.displayName) ?? entry.coachName ?? entry.name ?? "Coach";
  };

  const leagueMembers = input.members.filter(
    (m) => m.user_name?.trim().toLowerCase() !== SYNC_ACCOUNT,
  );
  const teams: NewsletterTeamRef[] = leagueMembers.map((member) => {
    const link = linksByMemberId.get(member.user_id);
    const ownerName = resolveCoachDisplayName({
      displayName: link?.displayName,
      userName: member.user_name,
    });
    return {
      teamKey: member.team_key,
      teamName: member.team_name,
      ownerName,
      memberUserId: member.user_id,
      ...(link ? { discordUserId: link.discordUserId } : {}),
      registered: Boolean(link),
    };
  });

  const teamByKey = new Map<number, NewsletterTeamRef>();
  const teamByMemberId = new Map<number, NewsletterTeamRef>();
  const teamKeyByDiscordId = new Map<string, number>();
  for (const team of teams) {
    teamByKey.set(team.teamKey, team);
    if (team.memberUserId !== undefined) {
      teamByMemberId.set(team.memberUserId, team);
    }
    if (team.discordUserId) {
      teamKeyByDiscordId.set(team.discordUserId, team.teamKey);
    }
  }

  const resolveSideTeam = (side: GameSide): NewsletterTeamRef => {
    const byKey = teamByKey.get(side.team_key);
    if (byKey) return byKey;
    if (side.user_id > 0) {
      const byUser = teamByMemberId.get(side.user_id);
      if (byUser) return byUser;
    }
    const sideLink = side.user_id > 0 ? linksByMemberId.get(side.user_id) : undefined;
    const sideOwnerName = side.user_name
      ? resolveCoachDisplayName({
          displayName: sideLink?.displayName,
          userName: side.user_name,
          fallback: side.team,
        })
      : normalizeDisplayName(sideLink?.displayName) ?? undefined;
    return {
      teamKey: side.team_key,
      teamName: side.team,
      ...(sideOwnerName ? { ownerName: sideOwnerName } : {}),
      ...(side.user_id > 0 ? { memberUserId: side.user_id } : {}),
      registered: false,
    };
  };

  // Determine recap period
  const validRecap =
    input.editionKind === "weekly" &&
    input.recapPeriod &&
    input.recapPeriod.season === input.period.season
      ? input.recapPeriod
      : undefined;

  let recapInfo: NewsletterPacket["recap"];
  if (validRecap) {
    const sampleGame = input.schedule.find((g) => samePeriod(periodOf(g), validRecap));
    const weekLabel = validRecap.weekLabel ?? sampleGame?.displayed_week ?? `Week ${validRecap.week}`;
    recapInfo = {
      season: validRecap.season,
      stage: validRecap.stage,
      week: validRecap.week,
      weekLabel,
    };
  }

  // 2. Results and upsets
  let resultsSection: NewsletterPacket["results"];
  if (input.editionKind === "season_preview") {
    omitted.push({ section: "results", reason: "season preview edition" });
  } else if (!recapInfo) {
    omitted.push({ section: "results", reason: input.omissionHints?.results ?? "no completed games yet" });
  } else {
    const isSyncGame = (g: Game): boolean =>
      [g.home, g.away].some((side) => side.user_name?.trim().toLowerCase() === SYNC_ACCOUNT);
    // Member results only. The sync account's games are never part of the recap.
    const periodGames = input.schedule.filter(
      (g) => g.kind !== "cpu_vs_cpu" && samePeriod(periodOf(g), recapInfo!) && !isSyncGame(g),
    );
    const playedGames = periodGames.filter((g) => g.played);
    const unplayedCount = periodGames.length - playedGames.length;

    if (playedGames.length === 0) {
      omitted.push({ section: "results", reason: "no completed games yet" });
    } else {
      const recentChangesByGameKey = new Map<
        string,
        Array<EloHistoryEntry & { name: string; opponentName: string }>
      >();
      for (const change of input.elo?.recentChanges ?? []) {
        const list = recentChangesByGameKey.get(change.gameKey) ?? [];
        list.push(change);
        recentChangesByGameKey.set(change.gameKey, list);
      }

      const userVsUser: NewsletterResultGame[] = [];
      const userVsCpu: NewsletterResultGame[] = [];

      for (const game of playedGames) {
        const kind: "user_vs_user" | "user_vs_cpu" =
          game.kind === "user_vs_user" ? "user_vs_user" : "user_vs_cpu";
        const homeTeam = resolveSideTeam(game.home);
        const awayTeam = resolveSideTeam(game.away);
        const homeRank = cleanRank(game.home.rank_at_game);
        const awayRank = cleanRank(game.away.rank_at_game);
        const margin = Math.abs(game.home.score - game.away.score);
        const winnerTeamKey =
          game.home.score > game.away.score
            ? homeTeam.teamKey
            : game.away.score > game.home.score
              ? awayTeam.teamKey
              : undefined;

        let upset: NewsletterResultGame["upset"];
        if (winnerTeamKey !== undefined) {
          const winnerIsHome = winnerTeamKey === homeTeam.teamKey;
          const winnerRank = winnerIsHome ? homeRank : awayRank;
          const loserRank = winnerIsHome ? awayRank : homeRank;

          // Elo upset (user_vs_user only)
          let checkedElo = false;
          if (kind === "user_vs_user" && input.elo) {
            const eloKey = `schedule:${game.season}:${game.key}`;
            const entries = recentChangesByGameKey.get(eloKey) ?? [];
            const winnerEntry = entries.find((e) => e.result === "win");
            if (winnerEntry) {
              checkedElo = true;
              if (winnerEntry.winProbability < 0.4) {
                upset = {
                  underdogTeamKey: winnerTeamKey,
                  underdogWinProbability: winnerEntry.winProbability,
                  basis: "elo",
                };
              }
            }
          }

          // Rank upset fallback (only when no Elo entry)
          if (!checkedElo) {
            const unrankedBeatRanked = winnerRank === undefined && loserRank !== undefined;
            const rankJumpUpset =
              winnerRank !== undefined &&
              loserRank !== undefined &&
              winnerRank - loserRank >= 10;
            if (unrankedBeatRanked || rankJumpUpset) {
              upset = {
                underdogTeamKey: winnerTeamKey,
                basis: "rank",
              };
            }
          }
        }

        const reportedPvpScore =
          kind === "user_vs_user" ? matchReportedPvpScore(game, input.pvpScores) : undefined;

        const resultGame: NewsletterResultGame = {
          gameKey: game.key,
          weekLabel: game.displayed_week,
          kind,
          home: {
            team: homeTeam,
            score: game.home.score,
            ...(homeRank !== undefined ? { rankAtGame: homeRank } : {}),
          },
          away: {
            team: awayTeam,
            score: game.away.score,
            ...(awayRank !== undefined ? { rankAtGame: awayRank } : {}),
          },
          ...(winnerTeamKey !== undefined ? { winnerTeamKey } : {}),
          margin,
          ...(upset ? { upset } : {}),
          ...(reportedPvpScore ? { reportedPvpScore } : {}),
        };

        if (kind === "user_vs_user") {
          userVsUser.push(resultGame);
        } else {
          userVsCpu.push(resultGame);
        }
      }

      userVsUser.sort((a, b) => a.gameKey - b.gameKey);
      userVsCpu.sort((a, b) => a.gameKey - b.gameKey);
      const cappedUserVsCpu = userVsCpu.slice(0, 8);

      const allPlayed = [...userVsUser, ...cappedUserVsCpu];
      const upsets = allPlayed
        .filter((g) => g.upset !== undefined)
        .sort((a, b) => {
          const aIsElo = a.upset?.basis === "elo" ? 0 : 1;
          const bIsElo = b.upset?.basis === "elo" ? 0 : 1;
          if (aIsElo !== bIsElo) return aIsElo - bIsElo;
          if (aIsElo === 0) {
            const pA = a.upset?.underdogWinProbability ?? 1;
            const pB = b.upset?.underdogWinProbability ?? 1;
            if (pA !== pB) return pA - pB;
          }
          return b.margin - a.margin || a.gameKey - b.gameKey;
        });

      resultsSection = {
        games: userVsUser,
        upsets,
        userVsCpu: cappedUserVsCpu,
        ...(unplayedCount > 0 ? { unplayedCount } : {}),
      };
    }
  }

  // 3. Standouts (Awards for recap R + Heisman Watch where user_team is true)
  let standoutsSection: NewsletterStandout[] | undefined;
  const standouts: NewsletterStandout[] = [];
  if (recapInfo && input.awards && input.awards.length > 0) {
    for (const award of input.awards) {
      if (
        award.season === recapInfo.season &&
        award.week === recapInfo.week &&
        teamByKey.has(award.team_key)
      ) {
        standouts.push({
          source: "award",
          award: award.award,
          playerName: award.name,
          position: award.position,
          teamKey: award.team_key,
          teamName: award.team_name,
          statLine: award.stat_line,
          ...(award.game ? { game: award.game } : {}),
        });
      }
    }
  }
  if (input.heisman && input.heisman.length > 0) {
    for (const entry of input.heisman) {
      if (!entry.user_team) continue;
      standouts.push({
        source: "heisman",
        playerName: entry.name,
        position: entry.position,
        teamKey: entry.team_key,
        teamName: entry.team_name,
        statLine: entry.stat_line,
        ...(entry.last_game ? { game: entry.last_game } : {}),
        heismanRank: entry.rank,
        movement: entry.movement,
      });
    }
  }
  if (standouts.length > 0) {
    standoutsSection = standouts;
  } else {
    omitted.push({
      section: "standouts",
      reason: input.omissionHints?.standouts ?? "no awards for this week",
    });
  }

  // 4. Elo section
  let eloSection: NewsletterEloSection | undefined;
  if (input.editionKind === "season_preview") {
    omitted.push({ section: "elo", reason: "season preview edition" });
  } else if (!input.elo || input.elo.rankings.length === 0) {
    omitted.push({
      section: "elo",
      reason: input.omissionHints?.elo ?? "Elo backfill incomplete",
    });
  } else {
    const top10 = input.elo.rankings.slice(0, 10).map((r) => {
      const team =
        r.memberUserId !== undefined ? teamByMemberId.get(r.memberUserId) : undefined;
      return {
        rank: r.rank,
        coachName: resolveEloCoachName(r),
        ...(team ? { teamName: team.teamName } : {}),
        rating: r.rating,
        record: formatRecord(r),
        ratingChange: r.ratingChange,
        rankChange: r.rankChange,
      };
    });

    const leaderEntry = top10[0];
    const hasMovement = top10.some((r) => r.ratingChange !== 0);

    let topRiser: NewsletterEloSection["topRiser"];
    let topFaller: NewsletterEloSection["topFaller"];
    if (hasMovement) {
      const positive = top10
        .filter((r) => r.ratingChange > 0)
        .sort(
          (a, b) =>
            b.ratingChange - a.ratingChange ||
            b.rankChange - a.rankChange ||
            a.rank - b.rank,
        );
      if (positive[0]) {
        topRiser = {
          coachName: positive[0].coachName,
          ratingChange: positive[0].ratingChange,
          rankChange: positive[0].rankChange,
        };
      }

      const negative = top10
        .filter((r) => r.ratingChange < 0)
        .sort(
          (a, b) =>
            a.ratingChange - b.ratingChange ||
            a.rankChange - b.rankChange ||
            a.rank - b.rank,
        );
      if (negative[0]) {
        topFaller = {
          coachName: negative[0].coachName,
          ratingChange: negative[0].ratingChange,
          rankChange: negative[0].rankChange,
        };
      }
    }

    eloSection = {
      ...(input.elo.latestWeek?.weekLabel ? { weekLabel: input.elo.latestWeek.weekLabel } : {}),
      rankings: top10,
      ...(leaderEntry
        ? {
            leader: {
              coachName: leaderEntry.coachName,
              ...(leaderEntry.teamName ? { teamName: leaderEntry.teamName } : {}),
              rating: leaderEntry.rating,
            },
          }
        : {}),
      ...(topRiser ? { topRiser } : {}),
      ...(topFaller ? { topFaller } : {}),
    };
  }

  // 5. Recruiting section
  let recruitingSection: NewsletterPacket["recruiting"];
  const syncTeamNames = input.members
    .filter((m) => m.user_name?.trim().toLowerCase() === SYNC_ACCOUNT)
    .map((m) => m.team_name?.trim())
    .filter((name): name is string => Boolean(name));
  const recruitingMd = cleanRecruitingMarkdown(
    input.recruitingMarkdown,
    syncTeamNames,
    input.currentSlateLabel,
  );
  if (recruitingMd) {
    recruitingSection = {
      markdown: recruitingMd,
      ...(input.recruitingLeaderTeamKey !== undefined
        ? { leaderTeamKey: input.recruitingLeaderTeamKey }
        : {}),
    };
  } else {
    omitted.push({
      section: "recruiting",
      reason: input.omissionHints?.recruiting ?? "no recruiting data yet",
    });
  }

  // 6. Upcoming slate
  let slateSection: NewsletterPacket["slate"];
  const slateLabelNorm = normalizeText(input.currentSlateLabel);
  const standingsByTeamKey = new Map<number, Standing>(
    (input.standings ?? []).map((s) => [s.team_key, s]),
  );
  const talentByTeamKey = new Map(
    (input.talent?.teams ?? []).map((t) => [t.teamKey, t]),
  );
  const eloByDiscordId = new Map(
    (input.elo?.rankings ?? [])
      .filter((r) => Boolean(r.discordUserId))
      .map((r) => [r.discordUserId!, r]),
  );
  const totalEloRanked = input.elo?.rankings.length ?? 0;

  const isSyncSide = (side: GameSide): boolean =>
    side.user_name?.trim().toLowerCase() === SYNC_ACCOUNT;
  // Next slate: every league member game in the current in-game week, including games
  // against CPU opponents. Games already played (late backfill) stay listed with the final score.
  const upcomingHumanGames = input.schedule.filter(
    (g) =>
      g.kind !== "cpu_vs_cpu" &&
      normalizeText(g.displayed_week) === slateLabelNorm &&
      !isSyncSide(g.home) &&
      !isSyncSide(g.away) &&
      (isHumanSide(g.home) || isHumanSide(g.away)),
  );

  if (upcomingHumanGames.length > 0) {
    const slateGames: NewsletterSlateGame[] = upcomingHumanGames.map((game) => {
      const away = resolveSideTeam(game.away);
      const home = resolveSideTeam(game.home);

      let homeWinProbability: number | undefined;
      let awayWinProbability: number | undefined;
      let probabilityBasis: "elo" | "overall" | undefined;

      const awayElo = away.discordUserId ? eloByDiscordId.get(away.discordUserId) : undefined;
      const homeElo = home.discordUserId ? eloByDiscordId.get(home.discordUserId) : undefined;

      if (awayElo && homeElo && awayElo !== homeElo) {
        homeWinProbability = eloWinProbability(homeElo.rating, awayElo.rating);
        awayWinProbability = 1 - homeWinProbability;
        probabilityBasis = "elo";
      } else {
        const homeStanding = standingsByTeamKey.get(home.teamKey);
        const awayStanding = standingsByTeamKey.get(away.teamKey);
        if (homeStanding && awayStanding) {
          const diff = homeStanding.overall - awayStanding.overall;
          homeWinProbability = 1 / (1 + Math.pow(10, -diff / 400));
          awayWinProbability = 1 - homeWinProbability;
          probabilityBasis = "overall";
        }
      }

      const awayTalent = talentByTeamKey.get(away.teamKey);
      const homeTalent = talentByTeamKey.get(home.teamKey);
      let talent: NewsletterSlateGame["talent"];
      if (awayTalent || homeTalent) {
        const awayAvg = awayTalent?.lineupAverage ?? null;
        const homeAvg = homeTalent?.lineupAverage ?? null;
        let edgeTeamKey: number | undefined;
        if (awayAvg !== null && homeAvg !== null && Math.abs(awayAvg - homeAvg) >= 1.0) {
          edgeTeamKey = awayAvg > homeAvg ? away.teamKey : home.teamKey;
        }
        talent = {
          awayLineupAverage: awayAvg,
          homeLineupAverage: homeAvg,
          ...(edgeTeamKey !== undefined ? { edgeTeamKey } : {}),
        };
      }

      const h2hKey = `${away.teamKey}-${home.teamKey}`;
      const headToHead = input.headToHead?.[h2hKey];
      const totalMeetings = headToHead
        ? headToHead.homeWins + headToHead.awayWins + headToHead.ties
        : 0;
      const rivalry = totalMeetings >= 2;

      const pHome = homeWinProbability ?? 0.5;
      const closeness = 1 - Math.abs(pHome - 0.5) * 2;
      const rankStrength =
        totalEloRanked > 0 && awayElo && homeElo
          ? (totalEloRanked - awayElo.rank + totalEloRanked - homeElo.rank) /
            (2 * totalEloRanked)
          : 0;
      const marqueeScore = Number(
        (closeness + (rivalry ? 0.5 : 0) + 0.25 * rankStrength).toFixed(4),
      );

      return {
        gameKey: game.key,
        weekLabel: game.displayed_week,
        away,
        home,
        ...(awayWinProbability !== undefined ? { awayWinProbability } : {}),
        ...(homeWinProbability !== undefined ? { homeWinProbability } : {}),
        ...(probabilityBasis ? { probabilityBasis } : {}),
        ...(talent ? { talent } : {}),
        ...(headToHead ? { headToHead } : {}),
        rivalry,
        marqueeScore,
        memberVsMember: isHumanSide(game.home) && isHumanSide(game.away),
        ...(game.played ? { finalScore: { away: game.away.score, home: game.home.score } } : {}),
      };
    });

    if (input.gameOfTheWeekKey) {
      for (const g of slateGames) {
        if (g.gameKey === input.gameOfTheWeekKey) g.gameOfTheWeek = true;
      }
    }
    slateGames.sort(
      (a, b) =>
        Number(Boolean(b.gameOfTheWeek)) - Number(Boolean(a.gameOfTheWeek)) ||
        Number(b.memberVsMember) - Number(a.memberVsMember) ||
        a.gameKey - b.gameKey,
    );
    const marquee = [...slateGames].sort(
      (a, b) => b.marqueeScore - a.marqueeScore || a.gameKey - b.gameKey,
    )[0];

    slateSection = {
      games: slateGames,
      ...(marquee ? { marquee } : {}),
    };
  } else {
    omitted.push({
      section: "slate",
      reason: input.omissionHints?.slate ?? "no upcoming user-vs-user games on the slate",
    });
  }

  // 7. Storylines (deterministic, max 4)
  const storylines: NewsletterStoryline[] = [];

  // 7a. Win or losing streaks of 3+
  storylines.push(
    ...computeStreaks(input.elo, input.eloGames, teamKeyByDiscordId, resolveEloCoachName),
  );

  // 7b. New #1 in Elo or rank jump >= 3
  if (input.elo && input.elo.rankings.length > 0 && input.editionKind === "weekly") {
    const leader = input.elo.rankings[0];
    if (leader.rankChange > 0) {
      const teamKey = leader.discordUserId ? teamKeyByDiscordId.get(leader.discordUserId) : undefined;
      const coach = resolveEloCoachName(leader);
      storylines.push({
        kind: "new_leader",
        text: `${coach} took over #1 in the Elo rankings (${Math.round(leader.rating)}).`,
        teamKeys: teamKey !== undefined ? [teamKey] : [],
      });
    }
    for (const r of input.elo.rankings) {
      if (Math.abs(r.rankChange) >= 3) {
        const teamKey = r.discordUserId ? teamKeyByDiscordId.get(r.discordUserId) : undefined;
        const coach = resolveEloCoachName(r);
        const dir = r.rankChange > 0 ? `climbed ${r.rankChange} spots` : `dropped ${Math.abs(r.rankChange)} spots`;
        storylines.push({
          kind: "rank_jump",
          text: `${coach} ${dir} to #${r.rank} in Elo.`,
          teamKeys: teamKey !== undefined ? [teamKey] : [],
        });
      }
    }
  }

  // 7c. Coach program changes between latest two coachSeasons
  if (input.coachSeasons && input.coachSeasons.length >= 2) {
    const sortedSeasons = [...input.coachSeasons].sort((a, b) => b.year - a.year);
    const newest = sortedSeasons[0];
    const previous = sortedSeasons[1];
    const prevByCoach = new Map(
      previous.assignments.map((a) => [normalizeText(a.coach), a]),
    );
    for (const current of newest.assignments) {
      const prev = prevByCoach.get(normalizeText(current.coach));
      if (prev && !sameProgramPure(prev.program, current.program)) {
        const matchedTeam = teams.find((t) => sameProgramPure(t.teamName, current.program));
        storylines.push({
          kind: "coach_move",
          text: `${current.coach} moved from ${prev.program} to ${current.program} for ${newest.year}.`,
          teamKeys: matchedTeam ? [matchedTeam.teamKey] : [],
        });
      }
    }
  }

  // When no streak, Elo, or program change storyline exists, build storylines from this edition's real results.
  if (storylines.length === 0 && input.editionKind === "weekly") {
    const coachOf = (team: NewsletterTeamRef): string =>
      team.ownerName ? `${team.teamName} (${team.ownerName})` : team.teamName;
    const played = [...(resultsSection?.games ?? []), ...(resultsSection?.userVsCpu ?? [])];
    const featured = [...played].sort((a, b) => b.margin - a.margin || a.gameKey - b.gameKey)[0];
    if (featured && featured.winnerTeamKey !== undefined) {
      const winner = featured.winnerTeamKey === featured.home.team.teamKey ? featured.home : featured.away;
      const loser = featured.winnerTeamKey === featured.home.team.teamKey ? featured.away : featured.home;
      storylines.push({
        kind: "recap",
        text: `${coachOf(winner.team)} beat ${loser.team.teamName} ${Math.max(winner.score, loser.score)} to ${Math.min(winner.score, loser.score)} in ${featured.weekLabel}.`,
        teamKeys: [winner.team.teamKey],
      });
    }
    const rumor = input.rumors?.[0];
    if (rumor) {
      storylines.push({
        kind: "recap",
        text: `Rumor Mill: ${rumor.headline}.`,
        teamKeys: [],
      });
    }
    const marquee = slateSection?.marquee;
    if (marquee) {
      storylines.push({
        kind: "recap",
        text: `${input.currentSlateLabel} spotlight: ${coachOf(marquee.away)} at ${coachOf(marquee.home)}.`,
        teamKeys: [marquee.away.teamKey, marquee.home.teamKey],
      });
    }
  }

  const cappedStorylines = storylines.slice(0, 4);
  const storylinesSection = cappedStorylines.length > 0 ? cappedStorylines : undefined;
  if (!storylinesSection) {
    omitted.push({
      section: "storylines",
      reason: input.omissionHints?.storylines ?? "no major storylines detected",
    });
  }

  return {
    version: 1,
    leagueId: input.leagueId,
    season: input.period.season,
    periodId: input.period.id,
    periodText: input.period.season_text,
    editionKind: input.editionKind,
    ...(recapInfo ? { recap: recapInfo } : {}),
    teams,
    ...(resultsSection ? { results: resultsSection } : {}),
    ...(standoutsSection ? { standouts: standoutsSection } : {}),
    ...(eloSection ? { elo: eloSection } : {}),
    ...(recruitingSection ? { recruiting: recruitingSection } : {}),
    ...(input.recordBookMarkdown?.trim() ? { records: { markdown: input.recordBookMarkdown.trim() } } : {}),
    ...(input.rumors && input.rumors.length > 0 ? { rumors: input.rumors.slice(0, 5) } : {}),
    editionLabel: input.currentSlateLabel,
    ...(slateSection ? { slate: slateSection } : {}),
    ...(storylinesSection ? { storylines: storylinesSection } : {}),
    omitted,
    generatedAt: input.generatedAt,
  };
}
