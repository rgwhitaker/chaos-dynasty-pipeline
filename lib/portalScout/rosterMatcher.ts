import type { PortalAbilityInfo } from "./types";

export interface RawFullRosterPlayer {
  player_key?: number;
  team_key?: number;
  team_name?: string;
  school?: string;
  name?: string;
  first_name?: string;
  last_name?: string;
  position?: string;
  archetype?: string;
  overall?: number;
  class_year?: string;
  hometown?: string | null;
  height?: number | null;
  weight?: number | null;
  dev_trait?: string;
  ratings?: Record<string, number> | null;
  abilities?: Array<{ name?: string; tier?: string; level?: string }> | null;
  skill_groups?: Array<{
    name?: string;
    caps?: number;
    max_caps?: number;
    current?: number;
    max?: number;
    remaining?: number;
  }> | null;
}

export interface RosterMatchEnrichment {
  overall: number | null;
  devTrait: string | null;
  ratings: Record<string, number>;
  abilities: PortalAbilityInfo[];
  skillCapHeadroom: number | null;
  matchedTeamName: string | null;
}

function normalizeToken(raw?: string | null): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/(jr|sr|ii|iii|iv|v)/g, "")
    .replace(/s+/g, " ")
    .trim();
}

function normalizeSchool(raw?: string | null): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/(fl)|(oh)|(ny)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function fullPlayerName(row: RawFullRosterPlayer): string {
  const first = String(row.first_name ?? "").trim();
  const last = String(row.last_name ?? "").trim();
  if (first && last) return `${first} ${last}`;
  return String(row.name ?? "").trim();
}

function normalizeAbilityTier(raw?: string | null): string {
  const cleaned = String(raw ?? "").trim().toLowerCase();
  if (cleaned.includes("plat")) return "Platinum";
  if (cleaned.includes("gold")) return "Gold";
  if (cleaned.includes("silv")) return "Silver";
  if (cleaned.includes("bron")) return "Bronze";
  return raw ? String(raw).trim() : "Bronze";
}

function computeSkillCapHeadroom(
  skillGroups?: RawFullRosterPlayer["skill_groups"],
): number | null {
  if (!Array.isArray(skillGroups) || skillGroups.length === 0) return null;
  let totalRemaining = 0;
  let sawMetric = false;
  for (const g of skillGroups) {
    if (typeof g.remaining === "number" && Number.isFinite(g.remaining)) {
      totalRemaining += Math.max(0, g.remaining);
      sawMetric = true;
    } else if (
      typeof g.max === "number" &&
      typeof g.current === "number" &&
      Number.isFinite(g.max) &&
      Number.isFinite(g.current)
    ) {
      totalRemaining += Math.max(0, g.max - g.current);
      sawMetric = true;
    } else if (
      typeof g.max_caps === "number" &&
      typeof g.caps === "number" &&
      Number.isFinite(g.max_caps) &&
      Number.isFinite(g.caps)
    ) {
      totalRemaining += Math.max(0, g.max_caps - g.caps);
      sawMetric = true;
    }
  }
  return sawMetric ? totalRemaining : null;
}

export interface RosterLookupIndex {
  byNameAndSchool: Map<string, RawFullRosterPlayer[]>;
  byNameOnly: Map<string, RawFullRosterPlayer[]>;
  teamNameByKey: Map<number, string>;
}

export function buildRosterLookupIndex(
  players: readonly RawFullRosterPlayer[],
  teamNameByKey: ReadonlyMap<number, string> = new Map(),
): RosterLookupIndex {
  const byNameAndSchool = new Map<string, RawFullRosterPlayer[]>();
  const byNameOnly = new Map<string, RawFullRosterPlayer[]>();

  for (const p of players) {
    const normName = normalizeToken(fullPlayerName(p));
    if (!normName) continue;

    const byNameList = byNameOnly.get(normName) ?? [];
    byNameList.push(p);
    byNameOnly.set(normName, byNameList);

    const schoolRaw =
      p.team_name ??
      p.school ??
      (typeof p.team_key === "number" ? teamNameByKey.get(p.team_key) : undefined);
    const normSchool = normalizeSchool(schoolRaw);
    if (normSchool) {
      const key = `${normName}::${normSchool}`;
      const list = byNameAndSchool.get(key) ?? [];
      list.push(p);
      byNameAndSchool.set(key, list);
    }
  }

  return {
    byNameAndSchool,
    byNameOnly,
    teamNameByKey: new Map(teamNameByKey),
  };
}

function pickBestCandidate(
  candidates: readonly RawFullRosterPlayer[],
  position: string,
): RawFullRosterPlayer | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0]!;
  const posUpper = position.trim().toUpperCase();
  const exactPos = candidates.find(
    (c) => String(c.position ?? "").trim().toUpperCase() === posUpper,
  );
  if (exactPos) return exactPos;
  return [...candidates].sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))[0] ?? null;
}

export function matchTransferToRoster(
  index: RosterLookupIndex,
  input: { name: string; transferFrom: string | null; position: string },
): RosterMatchEnrichment | null {
  const normName = normalizeToken(input.name);
  if (!normName) return null;

  let matched: RawFullRosterPlayer | null = null;

  if (input.transferFrom) {
    const normSchool = normalizeSchool(input.transferFrom);
    if (normSchool) {
      const exact = index.byNameAndSchool.get(`${normName}::${normSchool}`);
      if (exact && exact.length > 0) {
        matched = pickBestCandidate(exact, input.position);
      }
    }
  }

  if (!matched) {
    const byName = index.byNameOnly.get(normName);
    if (byName && byName.length === 1) {
      const only = byName[0]!;
      const posUpper = input.position.trim().toUpperCase();
      const candPos = String(only.position ?? "").trim().toUpperCase();
      if (!posUpper || !candPos || posUpper === candPos) {
        matched = only;
      }
    }
  }

  if (!matched) return null;

  const ratings: Record<string, number> = {};
  if (matched.ratings && typeof matched.ratings === "object") {
    for (const [k, v] of Object.entries(matched.ratings)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        ratings[k] = v;
      }
    }
  }

  const abilities: PortalAbilityInfo[] = Array.isArray(matched.abilities)
    ? matched.abilities
        .filter((a) => a && typeof a.name === "string" && a.name.trim().length > 0)
        .map((a) => ({
          name: String(a.name).trim(),
          tier: normalizeAbilityTier(a.tier ?? a.level),
        }))
    : [];

  const matchedTeamName =
    matched.team_name ??
    matched.school ??
    (typeof matched.team_key === "number"
      ? (index.teamNameByKey.get(matched.team_key) ?? null)
      : null);

  return {
    overall:
      typeof matched.overall === "number" && Number.isFinite(matched.overall)
        ? Math.round(matched.overall)
        : null,
    devTrait: matched.dev_trait ? String(matched.dev_trait).trim() : null,
    ratings,
    abilities,
    skillCapHeadroom: computeSkillCapHeadroom(matched.skill_groups),
    matchedTeamName,
  };
}
