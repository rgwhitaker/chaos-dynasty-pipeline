import type { DynastyRosterPlayer } from "./readOnlySources";
import { buildRosterNameIndex, mapShortPlayerName } from "./boxScore";

const INITIAL_NAME_RE = /\b([A-Z])\.\s?([A-Z][A-Za-z'\u2019-]+(?:\s+(?:Jr\.|Sr\.|Jr|Sr|II|III|IV|V))?)(?![A-Za-z])/g;

export interface InitialNameResolver {
  byTeam(shortName: string, teamKey: number): string;
  anywhere(shortName: string): string;
}

export function createInitialNameResolver(rosters: readonly DynastyRosterPlayer[]): InitialNameResolver {
  const index = buildRosterNameIndex(rosters);
  const league = new Map<string, Set<string>>();
  for (const p of rosters) {
    const first = typeof p.first_name === "string" ? p.first_name.trim() : "";
    const last = typeof p.last_name === "string" ? p.last_name.trim() : "";
    if (!first || !last) continue;
    const short = typeof p.name === "string" ? p.name.trim() : "";
    const key = (short || first[0] + "." + last).toLowerCase().replace(/\s+/g, " ");
    const set = league.get(key) ?? new Set<string>();
    set.add(first + " " + last);
    league.set(key, set);
  }
  const lastOnly = (short: string) => {
    const m = short.match(/^([A-Za-z])\.\s*(.+)$/);
    return m ? m[2].trim() : short;
  };
  return {
    byTeam(shortName, teamKey) {
      return mapShortPlayerName(shortName, teamKey, index);
    },
    anywhere(shortName) {
      const key = shortName.trim().toLowerCase().replace(/\s+/g, " ");
      const set = league.get(key);
      if (set && set.size === 1) return Array.from(set)[0];
      if (!/^[A-Za-z]\.\s?/.test(shortName.trim())) return shortName;
      return lastOnly(shortName.trim());
    },
  };
}

function teamKeyOf(obj: Record<string, unknown>): number | null {
  for (const k of ["teamKey", "team_key", "team_id", "teamId"]) {
    const v = obj[k];
    if (typeof v === "number") return v;
    if (typeof v === "string" && /^\d+$/.test(v)) return Number(v);
  }
  return null;
}

/**
 * Replace every initial style player name (B.Jackson) in a fact sheet with the full roster name,
 * or the last name only when the match is ambiguous or missing. shortName fields are rewritten too,
 * so no initials reach the talking points model, the writer, or the fact checker.
 */
export function replaceInitialPlayerNames<T>(value: T, resolver: InitialNameResolver, inheritedTeam: number | null = null): T {
  const fixString = (s: string, team: number | null): string =>
    s.replace(INITIAL_NAME_RE, (match) => (team !== null ? resolver.byTeam(match, team) : resolver.anywhere(match)));

  const walk = (node: unknown, team: number | null, sideTeam: { away: number | null; home: number | null }): unknown => {
    if (typeof node === "string") return fixString(node, team);
    if (Array.isArray(node)) return node.map((n) => walk(n, team, sideTeam));
    if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      const own = teamKeyOf(obj);
      const nextSide = { ...sideTeam };
      if (typeof obj.awayTeamKey === "number") nextSide.away = obj.awayTeamKey;
      if (typeof obj.homeTeamKey === "number") nextSide.home = obj.homeTeamKey;
      const away = obj.away as Record<string, unknown> | undefined;
      const home = obj.home as Record<string, unknown> | undefined;
      if (away && typeof away === "object" && typeof away.teamKey === "number") nextSide.away = away.teamKey;
      if (home && typeof home === "object" && typeof home.teamKey === "number") nextSide.home = home.teamKey;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        let childTeam = own ?? team;
        if (k === "away" && nextSide.away !== null) childTeam = nextSide.away;
        if (k === "home" && nextSide.home !== null) childTeam = nextSide.home;
        if ((k === "awayTeam" || k === "homeTeam") && typeof v !== "object") childTeam = team;
        out[k] = walk(v, childTeam, nextSide);
      }
      return out;
    }
    return node;
  };
  return walk(value, inheritedTeam, { away: null, home: null }) as T;
}

export function countInitialPlayerNames(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return (text.match(INITIAL_NAME_RE) ?? []).length;
}
