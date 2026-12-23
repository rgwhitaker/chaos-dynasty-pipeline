export const MAX_DISPLAY_NAME_LENGTH = 32;

const DYNASTY_SYNC_ACCOUNT = "pc-sync-01";
const MENTION_REGEX = /<@!?\d+>|<@&\d+>|<#\d+>/g;
const CONTROL_AND_ZERO_WIDTH_REGEX = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\u2060\uFEFF]/g;

function isSyncAccountName(raw?: string | null): boolean {
  return typeof raw === "string" && raw.trim().toLowerCase() === DYNASTY_SYNC_ACCOUNT;
}

/**
 * Trim, collapse whitespace, strip Discord mention syntax and @ < >, cap at 32
 * Unicode code points; returns null if blank.
 */
export function normalizeDisplayName(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\t\n\r]+/g, " ")
    .replace(CONTROL_AND_ZERO_WIDTH_REGEX, "")
    .replace(MENTION_REGEX, "")
    .replace(/[@<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  const codePoints = Array.from(cleaned);
  const capped = codePoints.length > MAX_DISPLAY_NAME_LENGTH
    ? codePoints.slice(0, MAX_DISPLAY_NAME_LENGTH).join("").trim()
    : cleaned;

  return capped.length > 0 ? capped : null;
}

export function resolveCoachDisplayName(input: {
  displayName?: string | null;
  userName?: string | null;
  discordDisplayName?: string | null;
  fallback?: string;
}): string {
  const fallback = input.fallback?.trim() || "Coach";
  if (isSyncAccountName(input.userName)) {
    return fallback;
  }
  return (
    normalizeDisplayName(input.displayName) ??
    normalizeDisplayName(input.userName) ??
    normalizeDisplayName(input.discordDisplayName) ??
    fallback
  );
}

export interface CoachNameLink {
  memberUserId: number;
  teamKey: number;
  displayName?: string | null;
}

/** Only links with a non-null normalized display name are included. */
export function buildCoachDisplayNameMap(
  links: readonly CoachNameLink[],
): Map<number, string> {
  const map = new Map<number, string>();
  for (const link of links) {
    const normalized = normalizeDisplayName(link.displayName);
    if (normalized) {
      map.set(link.memberUserId, normalized);
    }
  }
  return map;
}

/** Only links with a non-null normalized display name are included. */
export function buildCoachDisplayNameByTeamKey(
  links: readonly CoachNameLink[],
): Map<number, string> {
  const map = new Map<number, string>();
  for (const link of links) {
    const normalized = normalizeDisplayName(link.displayName);
    if (normalized) {
      map.set(link.teamKey, normalized);
    }
  }
  return map;
}

/** Convenience for call sites that have a Member + links. */
export function coachDisplayNameForMember(
  member: { user_id: number; team_key?: number; user_name: string },
  byMember: ReadonlyMap<number, string>,
  byTeam?: ReadonlyMap<number, string>,
): string {
  if (isSyncAccountName(member.user_name)) {
    return "Coach";
  }
  const displayName =
    byMember.get(member.user_id) ??
    (member.team_key !== undefined ? byTeam?.get(member.team_key) : undefined);
  return resolveCoachDisplayName({
    displayName,
    userName: member.user_name,
  });
}
