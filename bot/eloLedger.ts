import type { Game, GameSide, HistoryEntry, HistoryTeam, Member } from "cfb27-dynasty";
import type { DynastyMemberLink } from "@/bot/store/dynastyMemberLinks";
import {
  compareEloPeriods,
  ELO_STAGE,
  memberIdsByUserName,
  normalizeEloName,
} from "@/lib/elo";
import type { EloCoach, EloGame, EloPeriod, EloSide } from "@/lib/elo";

export type EloMember = Pick<Member, "user_id" | "user_name" | "team_key" | "team_name">;

const SYNC_ACCOUNT = "pc-sync-01";

function isUser(name: string | undefined): name is string {
  const normalized = name?.trim().toLowerCase();
  return Boolean(normalized) && normalized !== SYNC_ACCOUNT;
}

function isUserGame(game: Game): boolean {
  return [game.home, game.away].every((side) =>
    side.user_id > 0 && side.user_name?.trim().toLowerCase() !== SYNC_ACCOUNT);
}

export function eloPeriodOfGame(game: Game): EloPeriod {
  return periodOf(game);
}

function periodOf(game: Game): EloPeriod {
  const label = `${game.displayed_week} ${game.bowl_name ?? ""}`;
  const stage = /national\s+champ/i.test(label) ? ELO_STAGE.nationalChampionship
    : /champ/i.test(label) ? ELO_STAGE.conferenceChampionship
    : game.bowl_name || /bowl|playoff|cfp|quarter|semi/i.test(label) ? ELO_STAGE.postseason
    : ELO_STAGE.regular;
  return { season: game.season, stage, week: game.week };
}

/** Keep the member a result was already credited to when the API sends it again. */
function keepIdentity(side: EloSide, previous: EloSide | undefined): EloSide {
  if (!previous || previous.memberUserId !== side.memberUserId ||
    (side.memberUserId === undefined &&
      normalizeEloName(previous.userName ?? "") !== normalizeEloName(side.userName ?? ""))) return side;
  return {
    ...side,
    ...(side.coachName ?? previous.coachName ? { coachName: side.coachName ?? previous.coachName } : {}),
    ...(previous.discordUserId
      ? { discordUserId: previous.discordUserId }
      : {}),
  };
}

function scheduleSide(side: GameSide): EloSide {
  return {
    team: side.team,
    teamKey: side.team_key,
    score: side.score,
    memberUserId: side.user_id,
    ...(side.user_name ? { userName: side.user_name } : {}),
  };
}

/** Add completed user-vs-user games, dropping any that no longer qualify. */
export function ingestSchedule(games: EloGame[], schedule: Game[]): EloGame[] {
  const ledger = new Map(games.map((game) => [game.gameKey, game]));
  for (const game of schedule) {
    const gameKey = `schedule:${game.season}:${game.key}`;
    const { home, away } = game;
    if (!game.played || !isUserGame(game) || (home.score === 0 && away.score === 0)) {
      ledger.delete(gameKey);
      continue;
    }
    const previous = ledger.get(gameKey);
    ledger.set(gameKey, {
      gameKey,
      source: "schedule",
      ...periodOf(game),
      weekLabel: game.displayed_week,
      sideOne: keepIdentity(scheduleSide(home), previous?.sideOne),
      sideTwo: keepIdentity(scheduleSide(away), previous?.sideTwo),
      winner: home.score === away.score ? 0 : home.score > away.score ? 1 : 2,
    });
  }
  return [...ledger.values()];
}

function sameSide(history: EloSide, schedule: EloSide): boolean {
  if (history.userName && schedule.userName) {
    return normalizeEloName(history.userName) === normalizeEloName(schedule.userName);
  }
  return history.teamKey > 0 && schedule.teamKey > 0
    ? history.teamKey === schedule.teamKey
    : normalizeEloName(history.team) === normalizeEloName(schedule.team);
}

/** Find the schedule game that already records a championship from `/history`. */
function findScheduleGame(history: EloGame, games: Iterable<EloGame>): EloGame | undefined {
  const candidates = [...games].filter((game) => {
    if (game.source !== "schedule" || game.season !== history.season || game.winner === 0) return false;
    const [winner, loser] = game.winner === 1
      ? [game.sideOne, game.sideTwo] : [game.sideTwo, game.sideOne];
    return sameSide(history.sideOne, winner) && sameSide(history.sideTwo, loser);
  });
  return candidates.find((game) => game.stage === history.stage) ??
    candidates.find((game) => {
      const [winner, loser] = game.winner === 1
        ? [game.sideOne, game.sideTwo] : [game.sideTwo, game.sideOne];
      return history.sideOne.score !== undefined && history.sideTwo.score !== undefined &&
        winner.score === history.sideOne.score && loser.score === history.sideTwo.score;
    });
}

function historySide(team: HistoryTeam, coach?: string): EloSide {
  return {
    team: team.name,
    teamKey: team.team_key,
    ...(team.score !== undefined ? { score: team.score } : {}),
    ...(team.user ? { userName: team.user.trim() } : {}),
    ...(coach?.trim() ? { coachName: coach.trim() } : {}),
  };
}

/**
 * Add user-vs-user championships from `/history`. Run after `ingestSchedule`:
 * a title game the schedule already covers only contributes its coach name.
 */
export function ingestHistory(games: EloGame[], entries: HistoryEntry[]): EloGame[] {
  const ledger = new Map(games.map((game) => [game.gameKey, game]));
  for (const entry of entries) {
    const national = entry.kind === "national_championship";
    if (!national && entry.kind !== "conference_championship") continue;
    if (!entry.opponent || !isUser(entry.team.user) || !isUser(entry.opponent.user)) continue;
    const gameKey = `history:${entry.season}:${entry.kind}` +
      (national ? "" : `:${normalizeEloName(entry.conference)}`);
    const previous = ledger.get(gameKey);
    const game: EloGame = {
      gameKey,
      source: "history",
      season: entry.season,
      stage: national ? ELO_STAGE.nationalChampionship : ELO_STAGE.conferenceChampionship,
      week: 0,
      weekLabel: national ? "National Championship" : `${entry.conference} Championship`,
      sideOne: keepIdentity(historySide(entry.team, entry.coach), previous?.sideOne),
      sideTwo: keepIdentity(historySide(entry.opponent), previous?.sideTwo),
      winner: 1,
    };
    const duplicate = findScheduleGame(game, ledger.values());
    if (!duplicate) {
      ledger.set(gameKey, game);
      continue;
    }
    ledger.delete(gameKey);
    if (game.sideOne.coachName) {
      const side = duplicate.winner === 1 ? "sideOne" : "sideTwo";
      ledger.set(duplicate.gameKey, {
        ...duplicate, [side]: { ...duplicate[side], coachName: game.sideOne.coachName },
      });
    }
  }
  return [...ledger.values()];
}

/** The newest period whose user-vs-user games have all been played. */
export function latestCompletedPeriod(schedule: Game[]): EloPeriod | undefined {
  const periods = new Map<string, { period: EloPeriod; complete: boolean }>();
  for (const game of schedule) {
    if (!isUserGame(game)) continue;
    const period = periodOf(game);
    const key = `${period.season}:${period.stage}:${period.week}`;
    const existing = periods.get(key);
    periods.set(key, { period, complete: (existing?.complete ?? true) && game.played });
  }
  return [...periods.values()]
    .filter(({ complete }) => complete)
    .map(({ period }) => period)
    .sort(compareEloPeriods)
    .at(-1);
}

function uniqueCoach(coaches: EloCoach[], matches: (coach: EloCoach) => boolean): EloCoach | undefined {
  const found = coaches.filter(matches);
  return found.length === 1 ? found[0] : undefined;
}

/**
 * Bring coaches in line with the registered member links, then credit results
 * that have no owner yet. Credited results never move on their own, so a new
 * member taking over a team or account does not inherit the old one's rating.
 */
export function reconcileCoaches(
  coaches: EloCoach[],
  games: EloGame[],
  links: DynastyMemberLink[],
  members: EloMember[],
): { coaches: EloCoach[]; games: EloGame[] } {
  const userNames = new Map<number, string>();
  for (const side of games.flatMap((game) => [game.sideOne, game.sideTwo])) {
    if (side.memberUserId !== undefined && side.userName) userNames.set(side.memberUserId, side.userName);
  }
  for (const member of members) userNames.set(member.user_id, member.user_name);

  const linked = new Map(links.map((link) => [link.discordUserId, link]));
  const next: EloCoach[] = coaches.map((coach) => {
    const link = linked.get(coach.discordUserId);
    if (!link) return { ...coach, active: false };
    const relinked = link.memberUserId !== coach.memberUserId;
    const userName = userNames.get(link.memberUserId) ?? (relinked ? `Member ${link.memberUserId}` : coach.userName);
    // An assumed coach name follows the account name, including once it is first known.
    const assumed = !coach.confirmed && (relinked || coach.coachName === coach.userName);
    return {
      ...coach,
      active: true,
      memberUserId: link.memberUserId,
      userName,
      coachName: assumed ? userName : coach.coachName,
    };
  });
  const known = new Set(coaches.map((coach) => coach.discordUserId));
  for (const link of links) {
    if (known.has(link.discordUserId)) continue;
    const userName = userNames.get(link.memberUserId) ?? `Member ${link.memberUserId}`;
    next.push({
      discordUserId: link.discordUserId,
      memberUserId: link.memberUserId,
      userName,
      coachName: userName,
      confirmed: false,
      active: true,
    });
  }

  const active = next.filter((coach) => coach.active);
  const memberIds = memberIdsByUserName(games);
  const resolve = (side: EloSide): EloSide => {
    if (side.discordUserId) return side;
    if (side.memberUserId !== undefined) {
      const coach = active.find((candidate) => candidate.memberUserId === side.memberUserId);
      return coach ? { ...side, discordUserId: coach.discordUserId } : side;
    }
    const coachName = normalizeEloName(side.coachName ?? "");
    const userName = normalizeEloName(side.userName ?? "");
    const memberUserId = memberIds.get(userName);
    const coach =
      (coachName ? uniqueCoach(active, (candidate) => normalizeEloName(candidate.coachName) === coachName) : undefined) ??
      active.find((candidate) => candidate.memberUserId === memberUserId) ??
      (userName ? uniqueCoach(active, (candidate) => normalizeEloName(candidate.userName) === userName) : undefined) ??
      (userName ? uniqueCoach(active, (candidate) => normalizeEloName(candidate.coachName) === userName) : undefined);
    return coach ? { ...side, discordUserId: coach.discordUserId } : side;
  };
  const resolved = games.map((game) => ({
    ...game, sideOne: resolve(game.sideOne), sideTwo: resolve(game.sideTwo),
  }));

  for (const coach of active) {
    if (coach.confirmed) continue;
    const observed = resolved
      .flatMap((game) => [game.sideOne, game.sideTwo].map((side) => ({ game, side })))
      .filter(({ side }) => side.discordUserId === coach.discordUserId && side.coachName)
      .sort((a, b) => compareEloPeriods(a.game, b.game))
      .at(-1)?.side.coachName;
    if (observed && !isCoachNameTaken(next, coach.discordUserId, observed)) coach.coachName = observed;
  }
  return { coaches: next, games: resolved };
}

function isCoachNameTaken(coaches: EloCoach[], discordUserId: string, name: string): boolean {
  const normalized = normalizeEloName(name);
  return coaches.some((coach) => coach.active && coach.discordUserId !== discordUserId &&
    (normalizeEloName(coach.coachName) === normalized || normalizeEloName(coach.userName) === normalized));
}

export type ConfirmCoachResult = "saved" | "taken" | "unregistered";

/**
 * Record a member's in-game coach name; run `reconcileCoaches` afterwards. A
 * new name can claim unowned results but never gives up ones already credited.
 */
export function confirmCoachName(
  coaches: EloCoach[],
  discordUserId: string,
  coachName?: string,
): { result: ConfirmCoachResult; coaches: EloCoach[] } {
  const coach = coaches.find((candidate) => candidate.active && candidate.discordUserId === discordUserId);
  if (!coach) return { result: "unregistered", coaches };
  const name = coachName ?? coach.coachName;
  if (isCoachNameTaken(coaches, discordUserId, name)) return { result: "taken", coaches };
  return {
    result: "saved",
    coaches: coaches.map((candidate) =>
      candidate === coach ? { ...coach, coachName: name, confirmed: true } : candidate),
  };
}

/**
 * Move past results to a member, correcting a wrong registration or name claim:
 * those of a Dynasty account, plus history titles listed under `coachName`.
 */
export function transferMemberResults(
  games: EloGame[], memberUserId: number, discordUserId: string, coachName?: string,
): EloGame[] {
  const memberIds = memberIdsByUserName(games);
  const claimedName = normalizeEloName(coachName ?? "");
  const transfer = (side: EloSide): EloSide => {
    const owner = side.memberUserId ?? memberIds.get(normalizeEloName(side.userName ?? ""));
    const named = claimedName !== "" && side.memberUserId === undefined &&
      normalizeEloName(side.coachName ?? "") === claimedName;
    return owner === memberUserId || named ? { ...side, discordUserId } : side;
  };
  return games.map((game) => ({ ...game, sideOne: transfer(game.sideOne), sideTwo: transfer(game.sideTwo) }));
}

/** Describe teams whose user changed since the last `/members` snapshot. */
export function detectMemberChanges(previous: EloMember[], current: EloMember[]): string[] {
  if (!previous.length) return [];
  const before = new Map(previous.map((member) => [member.team_key, member]));
  return current.flatMap((member) => {
    const old = before.get(member.team_key);
    if (!isUser(member.user_name) || old?.user_id === member.user_id) return [];
    return [`${member.team_name} is now coached by ${member.user_name}` +
      (old ? ` (previously ${old.user_name})` : "")];
  });
}

/** Describe new title games whose coach name differs from the member's confirmed name. */
export function detectCoachNameChanges(previous: EloGame[], games: EloGame[], coaches: EloCoach[]): string[] {
  const seen = new Set(previous.flatMap((game) => [game.sideOne, game.sideTwo]
    .flatMap((side) => side.coachName ? [`${game.season}:${normalizeEloName(side.coachName)}`] : [])));
  return games.flatMap((game) => [game.sideOne, game.sideTwo].flatMap((side) => {
    const coach = coaches.find((candidate) => candidate.discordUserId === side.discordUserId);
    if (!coach?.confirmed || !side.coachName ||
      seen.has(`${game.season}:${normalizeEloName(side.coachName)}`) ||
      normalizeEloName(side.coachName) === normalizeEloName(coach.coachName)) return [];
    return [`${coach.userName} is registered as coach ${coach.coachName} but the ${game.season} ` +
      `${game.weekLabel} lists ${side.coachName}`];
  }));
}
