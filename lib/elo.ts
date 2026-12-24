/** Rating every coach starts from. */
import { applyEloOffseasonReversion, ELO_OFFSEASON_REVERSION } from "@/lib/season/rollover";

export const ELO_START_RATING = 1500;
export const DEFAULT_ELO_K_FACTOR = 24;

/** Order of games within a season; `week` orders games within a stage. */
export const ELO_STAGE = {
  regular: 0,
  conferenceChampionship: 1,
  postseason: 2,
  nationalChampionship: 3,
} as const;

export interface EloPeriod {
  season: number;
  stage: number;
  week: number;
}

export interface EloSide {
  team: string;
  /** Dynasty team key, or 0 when the API does not know it. */
  teamKey: number;
  score?: number;
  memberUserId?: number;
  userName?: string;
  /** In-game coach name, which the API only lists for champions. */
  coachName?: string;
  /** The Discord member this result belongs to, once resolved. */
  discordUserId?: string;
}

export interface EloGame extends EloPeriod {
  gameKey: string;
  source: "schedule" | "history";
  weekLabel: string;
  sideOne: EloSide;
  sideTwo: EloSide;
  /** 0 for a tie. */
  winner: 0 | 1 | 2;
}

export interface EloCoach {
  discordUserId: string;
  memberUserId: number;
  userName: string;
  coachName: string;
  /** False while the coach name is inferred rather than supplied by the member. */
  confirmed: boolean;
  /** False once the member has been unlinked; past results stay theirs. */
  active: boolean;
}

export interface EloRating {
  /** `discord:<id>`, or a provisional key until the coach registers. */
  playerKey: string;
  discordUserId?: string;
  name: string;
  rating: number;
  games: number;
  wins: number;
  losses: number;
  ties: number;
}

export interface EloHistoryEntry extends EloPeriod {
  sequence: number;
  gameKey: string;
  weekLabel: string;
  playerKey: string;
  opponentKey: string;
  result: "win" | "loss" | "tie";
  winProbability: number;
  ratingBefore: number;
  ratingAfter: number;
}

export interface EloReplay {
  ratings: EloRating[];
  history: EloHistoryEntry[];
}

/** Expected score for `rating` against `opponentRating`: 1 / (1 + 10^((opponent - own) / 400)). */
export function eloWinProbability(rating: number, opponentRating: number): number {
  return 1 / (1 + 10 ** ((opponentRating - rating) / 400));
}

export function normalizeEloName(value: string): string {
  return value.replace(/\./g, "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function compareEloPeriods(a: EloPeriod, b: EloPeriod): number {
  return a.season - b.season || a.stage - b.stage || a.week - b.week;
}

export function sortEloGames(games: EloGame[]): EloGame[] {
  return [...games].sort((a, b) =>
    compareEloPeriods(a, b) || (a.gameKey < b.gameKey ? -1 : a.gameKey > b.gameKey ? 1 : 0));
}

/** Account names that belong to exactly one Dynasty member in the recorded games. */
export function memberIdsByUserName(games: EloGame[]): Map<string, number> {
  const ids = new Map<string, Set<number>>();
  for (const side of games.flatMap((game) => [game.sideOne, game.sideTwo])) {
    if (side.memberUserId === undefined || !side.userName) continue;
    const name = normalizeEloName(side.userName);
    ids.set(name, (ids.get(name) ?? new Set()).add(side.memberUserId));
  }
  return new Map([...ids].flatMap(([name, matches]) =>
    matches.size === 1 ? [[name, [...matches][0]] as const] : []));
}

function playerKey(side: EloSide, memberIds: Map<string, number>): string | undefined {
  if (side.discordUserId) return `discord:${side.discordUserId}`;
  const name = side.userName ? normalizeEloName(side.userName) : "";
  const memberUserId = side.memberUserId ?? memberIds.get(name);
  if (memberUserId !== undefined) return `member:${memberUserId}`;
  return name ? `user:${name}` : undefined;
}

/**
 * Rebuild every rating from the start in chronological order. Each game moves
 * both coaches by K × (result − expected result), where result is 1, 0.5, or 0.
 */
export function replayEloGames(
  games: EloGame[],
  coaches: EloCoach[],
  kFactor: number,
  offseasonReversionFactor: number = ELO_OFFSEASON_REVERSION,
): EloReplay {
  const ratings = new Map<string, EloRating>();
  const history: EloHistoryEntry[] = [];
  const add = (key: string, name: string, discordUserId?: string): EloRating => {
    let rating = ratings.get(key);
    if (!rating) {
      rating = {
        playerKey: key, ...(discordUserId ? { discordUserId } : {}), name,
        rating: ELO_START_RATING, games: 0, wins: 0, losses: 0, ties: 0,
      };
      ratings.set(key, rating);
    }
    return rating;
  };
  for (const coach of coaches) {
    add(`discord:${coach.discordUserId}`, coach.coachName, coach.discordUserId);
  }

  const memberIds = memberIdsByUserName(games);
  let lastSeason: number | undefined;
  for (const game of sortEloGames(games)) {
    if (lastSeason !== undefined && game.season > lastSeason && offseasonReversionFactor > 0) {
      for (const entry of ratings.values()) {
        entry.rating = applyEloOffseasonReversion(entry.rating, offseasonReversionFactor);
      }
    }
    lastSeason = game.season;
    const keyOne = playerKey(game.sideOne, memberIds);
    const keyTwo = playerKey(game.sideTwo, memberIds);
    if (!keyOne || !keyTwo || keyOne === keyTwo) continue;
    const nameOf = (side: EloSide) => side.coachName ?? side.userName ?? side.team;
    const one = add(keyOne, nameOf(game.sideOne), game.sideOne.discordUserId);
    const two = add(keyTwo, nameOf(game.sideTwo), game.sideTwo.discordUserId);
    const probability = eloWinProbability(one.rating, two.rating);
    const score = game.winner === 0 ? 0.5 : game.winner === 1 ? 1 : 0;
    const change = kFactor * (score - probability);
    for (const [player, opponent, own, expected, delta] of [
      [one, two, score, probability, change],
      [two, one, 1 - score, 1 - probability, -change],
    ] as const) {
      const result = own === 1 ? "win" : own === 0 ? "loss" : "tie";
      history.push({
        sequence: history.length + 1,
        gameKey: game.gameKey,
        season: game.season,
        stage: game.stage,
        week: game.week,
        weekLabel: game.weekLabel,
        playerKey: player.playerKey,
        opponentKey: opponent.playerKey,
        result,
        winProbability: expected,
        ratingBefore: player.rating,
        ratingAfter: player.rating + delta,
      });
      player.games++;
      if (result === "win") player.wins++;
      else if (result === "loss") player.losses++;
      else player.ties++;
    }
    one.rating += change;
    two.rating -= change;
  }
  return { ratings: [...ratings.values()], history };
}
