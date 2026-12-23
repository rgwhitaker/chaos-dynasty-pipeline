import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  type CoachNameLink,
} from "@/lib/dynasty/coachName";

export const DYNASTY_SYNC_ACCOUNT_NAME = "pc-sync-01";
export const ET_TIMEZONE = "America/New_York";

export type ReadyStatusKind = "ready" | "discord" | "not";

export interface RawCoachMember {
  user_id: number;
  user_name: string;
  team_key: number;
  team_name: string;
  ready_to_advance: boolean;
  opponent?: string;
  game_result?: string;
}

export interface RawTeamStanding {
  team_key: number;
  name: string;
  conference: string;
  overall: number;
  offense: number;
  defense: number;
  rank: number;
  record: string;
  conference_record: string;
  wins: number;
  losses: number;
  points_for: number;
  points_against: number;
}

export interface CoachPowerRow {
  rank: number;
  memberUserId: number;
  teamKey: number;
  coachName: string;
  teamName: string;
  teamSlug: string;
  conference: string;
  logoSlug?: string;
  accentColor: string;
  apRank?: number;
  overall?: number;
  offense?: number;
  defense?: number;
  elo: number;
  eloDelta: number;
  wins: number;
  losses: number;
  record: string;
  conferenceRecord: string;
  pointsFor: number;
  pointsAgainst: number;
  readyStatus: ReadyStatusKind;
}

export interface DataFeedStatus {
  name: string;
  live: boolean;
  detail?: string;
}

const TEAM_ACCENT_COLORS: Record<string, string> = {
  alabama: "#9E1B32",
  oregon: "#154733",
  "ohio state": "#BB0000",
  clemson: "#F56600",
  georgia: "#BA0C2F",
  miami: "#F47321",
  "miami (fl)": "#F47321",
  texas: "#BF5700",
};

export function isSyncAccount(userName?: string | null): boolean {
  return typeof userName === "string" && userName.trim().toLowerCase() === DYNASTY_SYNC_ACCOUNT_NAME;
}

const TEAM_SLUG_MAP: Record<string, string> = {
  "miami (fl)": "miami",
  "miami-fl": "miami",
  miami: "miami",
  alabama: "alabama",
  oregon: "oregon",
  "ohio state": "ohio-state",
  "ohio-state": "ohio-state",
  clemson: "clemson",
  georgia: "georgia",
  texas: "texas",
};

export function toTeamPageSlug(teamName: string): string {
  const key = teamName.trim().toLowerCase();
  if (key in TEAM_SLUG_MAP) return TEAM_SLUG_MAP[key];
  return key.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function teamAccentColor(teamName: string): string {
  const key = teamName.trim().toLowerCase();
  return TEAM_ACCENT_COLORS[key] ?? "#F6D37B";
}

/**
 * Normalize any period or week label to CFB 27 in-game terminology.
 * Never returns "Week 0" or raw Dynasty API period strings like "2026 PRE Wk 1".
 */
export function formatInGameWeekLabel(raw?: string | null): string {
  if (!raw || !raw.trim()) return "Preseason";
  const trimmed = raw.trim().replace(/\s+/g, " ");
  const strippedYear = trimmed.replace(/^\d{4}\s*[-:]?\s*/, "").trim();

  if (
    /^pre(?:season|[-\s]?season)?(?:\s*(?:wk\.?|week)\s*\d+)?$/i.test(strippedYear) ||
    /^week\s*0$/i.test(strippedYear) ||
    /^reg(?:ular)?(?:\s*season)?\s*(?:wk\.?|week)\s*1$/i.test(strippedYear)
  ) {
    if (/^reg/i.test(strippedYear)) return "Week 1";
    return "Preseason";
  }

  const regMatch = strippedYear.match(/^reg(?:ular)?(?:\s*season)?\s*[-:]?\s*(?:wk\.?|week)\s*(\d+)$/i);
  if (regMatch) {
    const n = Number(regMatch[1]);
    return n <= 1 ? "Preseason" : `Week ${n - 1}`;
  }

  if (/^(?:(?:post|postseason)\s+)?(?:conference\s+champ|conf\.?\s+champ|ccg)/i.test(strippedYear)) {
    return "Conference Championships";
  }
  if (/^(?:(?:post|postseason)\s+)?(?:national\s+champ|ncg|natty)/i.test(strippedYear)) {
    return "National Championship";
  }
  const bowlMatch = strippedYear.match(/^(?:(?:post|postseason)\s+)?bowls?\s*(?:wk\.?|week)?\s*([1-3])$/i);
  if (bowlMatch) {
    return `Bowl Week ${bowlMatch[1]}`;
  }

  if (/^week\s*0$/i.test(trimmed)) return "Preseason";
  return strippedYear || "Preseason";
}

export function formatEtDeadline(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: ET_TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  return `${formatted} ET`;
}

export function formatEtTimestamp(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: ET_TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  return `${formatted} ET`;
}

export function formatDurationSeconds(sec?: number | null): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return "Audio";
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export interface BuildCoachPowerRowsInput {
  members: readonly RawCoachMember[];
  links: readonly (CoachNameLink & { discordUserId?: string })[];
  standings: readonly RawTeamStanding[];
  eloByDiscordId: ReadonlyMap<string, { rating: number; delta: number }>;
  discordReadyMemberIds: ReadonlySet<number>;
  resolveLogoSlug?: (teamName: string) => string | undefined;
}

export function buildCoachPowerRows(input: BuildCoachPowerRowsInput): CoachPowerRow[] {
  const byMember = buildCoachDisplayNameMap(input.links);
  const byTeam = buildCoachDisplayNameByTeamKey(input.links);
  const discordByMember = new Map<number, string>();
  for (const link of input.links) {
    if (link.discordUserId) {
      discordByMember.set(link.memberUserId, link.discordUserId);
    }
  }
  const standingByTeamKey = new Map<number, RawTeamStanding>();
  const standingByName = new Map<string, RawTeamStanding>();
  for (const s of input.standings) {
    standingByTeamKey.set(s.team_key, s);
    standingByName.set(s.name.trim().toLowerCase(), s);
  }

  const activeMembers = input.members.filter((m) => !isSyncAccount(m.user_name));

  const unsorted: Omit<CoachPowerRow, "rank">[] = activeMembers.map((member) => {
    const standing =
      standingByTeamKey.get(member.team_key) ??
      standingByName.get(member.team_name.trim().toLowerCase());
    const coachName = coachDisplayNameForMember(member, byMember, byTeam);
    const discordId = discordByMember.get(member.user_id);
    const eloEntry = discordId ? input.eloByDiscordId.get(discordId) : undefined;
    const readyStatus: ReadyStatusKind = member.ready_to_advance
      ? "ready"
      : input.discordReadyMemberIds.has(member.user_id)
        ? "discord"
        : "not";

    const rawAp = standing?.rank;
    const apRank = typeof rawAp === "number" && rawAp >= 1 && rawAp <= 25 ? rawAp : undefined;

    return {
      memberUserId: member.user_id,
      teamKey: member.team_key,
      coachName,
      teamName: member.team_name,
      teamSlug: toTeamPageSlug(member.team_name),
      conference: standing?.conference ?? "FBS",
      logoSlug: input.resolveLogoSlug?.(member.team_name),
      accentColor: teamAccentColor(member.team_name),
      apRank,
      overall: standing?.overall,
      offense: standing?.offense,
      defense: standing?.defense,
      elo: eloEntry ? Math.round(eloEntry.rating) : 1500,
      eloDelta: eloEntry ? Math.round(eloEntry.delta) : 0,
      wins: standing?.wins ?? 0,
      losses: standing?.losses ?? 0,
      record: standing?.record ?? "0-0",
      conferenceRecord: standing?.conference_record ?? "0-0",
      pointsFor: standing?.points_for ?? 0,
      pointsAgainst: standing?.points_against ?? 0,
      readyStatus,
    };
  });

  unsorted.sort((a, b) => {
    if (b.elo !== a.elo) return b.elo - a.elo;
    const apA = a.apRank ?? 999;
    const apB = b.apRank ?? 999;
    if (apA !== apB) return apA - apB;
    const ovrA = a.overall ?? 0;
    const ovrB = b.overall ?? 0;
    if (ovrB !== ovrA) return ovrB - ovrA;
    return a.coachName.localeCompare(b.coachName);
  });

  return unsorted.map((row, index) => ({ ...row, rank: index + 1 }));
}

export function buildDataFeedStatuses(flags: {
  hasLeague: boolean;
  hasStandings: boolean;
  hasElo: boolean;
  hasReady: boolean;
  hasBlitzRoom: boolean;
  hasRosters: boolean;
  hasSchedule: boolean;
  hasRecruits: boolean;
  hasRecords: boolean;
}): DataFeedStatus[] {
  return [
    { name: "League", live: flags.hasLeague },
    { name: "Standings", live: flags.hasStandings },
    { name: "Elo Rankings", live: flags.hasElo },
    { name: "Ready Status", live: flags.hasReady },
    { name: "Blitz Room", live: flags.hasBlitzRoom },
    { name: "Rosters", live: flags.hasRosters },
    { name: "Schedule", live: flags.hasSchedule },
    { name: "Recruits", live: flags.hasRecruits },
    { name: "Record Book", live: flags.hasRecords },
  ];
}
