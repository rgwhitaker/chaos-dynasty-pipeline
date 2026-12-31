import type { FactSheet } from "./types";

export const HOST_NAMES = [
  'Marcus "Big Moe" Tolliver',
  "Marcus Big Moe Tolliver",
  "Marcus Tolliver",
  "Big Moe",
  "Moe",
  'Dana "Ice" Reyes',
  "Dana Ice Reyes",
  "Dana Reyes",
  "Dana",
  "Ice",
  "Vinny Castellano",
  "Vinny",
  'Devon "Dev" Brooks',
  "Devon Dev Brooks",
  "Devon Brooks",
  "Dev",
];

export const COACH_NAMES = ["Rob", "Al", "Tony", "Kevin", "Grice", "Derek", "JPATT"];

function norm(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,;:\s]+|[.,;:!?,\s]+$/g, "");
}

const HOSTS = new Set(HOST_NAMES.map(norm));
const COACHES = new Set(COACH_NAMES.map(norm));

function teamNames(sheet: FactSheet): Set<string> {
  const teams = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string" && v.trim()) teams.add(norm(v));
  };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if (/^(?:team|awayTeam|homeTeam|opponent|favoriteTeam|pickedTeam|awayTeamName|homeTeamName|pickedTeamName)$/.test(k)) add(v);
      walk(v);
    }
  };
  walk({
    coaches: sheet.coaches,
    lastPvpWeek: sheet.lastPvpWeek,
    pvpHistory: sheet.pvpHistory,
    thisWeekPvp: sheet.thisWeekPvp,
    otherResults: sheet.otherResults,
    vinny: sheet.vinny,
  });
  return teams;
}

export function buildNameWhitelist(sheet: FactSheet): {
  isWhitelisted(candidate: string): boolean;
} {
  const teams = teamNames(sheet);
  const stripPossessive = (s: string) => s.replace(/'s$/, "");
  return {
    isWhitelisted(candidate: string): boolean {
      const c = norm(candidate);
      if (!c) return false;
      const base = stripPossessive(c);
      if (HOSTS.has(c) || HOSTS.has(base)) return true;
      if (COACHES.has(c) || COACHES.has(base)) return true;
      if (teams.has(c) || teams.has(base)) return true;
      const m = c.match(/^([a-z]+)'s\s+(.+)$/);
      if (m && COACHES.has(m[1])) {
        const team = stripPossessive(m[2]);
        if (teams.has(m[2]) || teams.has(team)) return true;
      }
      return false;
    },
  };
}
