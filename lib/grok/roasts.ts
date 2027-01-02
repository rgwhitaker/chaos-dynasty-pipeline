import {
  buildCanonicalCoachesFromRows,
  DEFAULT_CANONICAL_COACHES,
  loadCanonicalCoaches,
  type CanonicalCoachIdentity,
} from "@/lib/coaches/identity";
import type { CoachWithTenures } from "@/lib/coaches/types";
import { generateNarrative } from "@/lib/grok/client";

export interface LeagueOwnerEntry {
  discordUserId: string;
  owner: string;
  team: string;
  note?: string;
  /** Extra names people use in chat, matched case-insensitively (e.g. "kev"). */
  aliases?: readonly string[];
}

function toLeagueOwnerEntry(coach: CanonicalCoachIdentity): LeagueOwnerEntry {
  return {
    discordUserId: coach.discordUserId,
    owner: coach.displayName,
    team: coach.teamName,
    ...(coach.note ? { note: coach.note } : {}),
    ...(coach.aliases ? { aliases: coach.aliases } : {}),
  };
}

const leagueOwnersBacking: LeagueOwnerEntry[] =
  DEFAULT_CANONICAL_COACHES.map(toLeagueOwnerEntry);

/**
 * Canonical league owners derived from the coaches table (keyed by Discord user ID).
 * Hydrated on startup/runtime via syncLeagueOwnersFromCoaches / refreshLeagueOwnersFromStore.
 */
export const LEAGUE_OWNERS: ReadonlyArray<LeagueOwnerEntry> = leagueOwnersBacking;

/** Replace the live LEAGUE_OWNERS snapshot from canonical coaches table rows. */
export function syncLeagueOwnersFromCoaches(coaches: readonly CoachWithTenures[]): void {
  const canonical = buildCanonicalCoachesFromRows(coaches);
  if (canonical.length === 0) return;
  leagueOwnersBacking.splice(0, leagueOwnersBacking.length, ...canonical.map(toLeagueOwnerEntry));
}

/** Refresh LEAGUE_OWNERS from the Supabase coaches table (cached with a 5 minute TTL). */
export async function refreshLeagueOwnersFromStore(): Promise<ReadonlyArray<LeagueOwnerEntry>> {
  const canonical = await loadCanonicalCoaches();
  if (canonical.length > 0) {
    leagueOwnersBacking.splice(0, leagueOwnersBacking.length, ...canonical.map(toLeagueOwnerEntry));
  }
  return LEAGUE_OWNERS;
}

/** Look up a league owner by their canonical Discord user ID. */
export function findLeagueOwnerByDiscordId(discordUserId: string): LeagueOwnerEntry | undefined {
  const key = discordUserId.trim();
  if (!key) return undefined;
  return LEAGUE_OWNERS.find((entry) => entry.discordUserId === key);
}

const MAX_ROAST_LENGTH = 300;

/** Resolve a coach nickname or alias without guessing from a partial name. */
export function findLeagueOwnerByName(name: string): (typeof LEAGUE_OWNERS)[number] | undefined {
  const normalized = name.trim().replace(/\s+/g, " ").toLowerCase();
  if (!normalized) return undefined;
  const matches = LEAGUE_OWNERS.filter((entry) =>
    [entry.owner, ...(entry.aliases ?? [])].some((value) => value.toLowerCase() === normalized));
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Resolve the owner nickname for a team ("Iowa Hawkeyes" → Rob). Matches the
 * whole name or a leading word boundary so "Oregon" does not match "Oregon State".
 */
export function findLeagueOwner(
  teamName: string,
  abbreviation?: string,
): (typeof LEAGUE_OWNERS)[number] | undefined {
  const name = teamName.trim().toLowerCase();
  const abbr = abbreviation?.trim().toLowerCase();
  return LEAGUE_OWNERS.find((entry) => {
    const team = entry.team.toLowerCase();
    if (name === team || abbr === team) {
      return true;
    }
    if (!name.startsWith(`${team} `)) {
      return false;
    }
    // Reject "Oregon State" / "Florida State"-style schools.
    return !/^(state|st\.?|tech|international|atlantic)\b/.test(name.slice(team.length + 1));
  });
}

/** Owner nickname for a target, or undefined when the team isn't in LEAGUE_OWNERS. */
export function ownerNameFor(target: { teamName: string; abbreviation?: string }): string | undefined {
  return findLeagueOwner(target.teamName, target.abbreviation)?.owner;
}

/** The owner's nickname plus any chat aliases, for matching names in messages. */
export function mentionTermsFor(target: {
  teamName: string;
  abbreviation?: string;
}): { owner: string; terms: string[] } | undefined {
  const entry = findLeagueOwner(target.teamName, target.abbreviation);
  if (!entry) {
    return undefined;
  }
  return { owner: entry.owner, terms: [entry.owner, ...(entry.aliases ?? [])] };
}

/**
 * True when a message names someone by name or alias. Words of 4+ letters match
 * as a prefix of the term, so "kevi" hits Kevin but "ton" doesn't hit Tony.
 * Shorter words must match exactly, so "al" hits Al but "all" doesn't.
 */
export function messageMentionsName(content: string, name: string): boolean {
  const target = name.trim().toLowerCase();
  if (!target) {
    return false;
  }
  const words = content.toLowerCase().match(/[a-z]+/g) ?? [];
  return words.some(
    (word) => word === target || (word.length >= 4 && target.startsWith(word)),
  );
}

const SYSTEM_PROMPT = [
  "You are a witty college football video-game league announcer writing generic reminder banter.",
  "Write fresh, spicy, punchy jokes or a loud, exaggerated comic rant about waiting to advance.",
  "Adult profanity is welcome when it lands, but keep the humor playful rather than cruel or personally degrading.",
  "A player may already have finished their game and simply forgotten to mark ready in the bot;",
  "do not claim to know whether anyone played, why they are late, or anything personal.",
  "Do not use names, teams, user IDs, personal details, real events, scores, or Discord mentions.",
  "Use varied jokes, 1-2 short sentences each, and avoid repeating the supplied recent lines.",
  "No slurs, protected-class attacks, threats, self-harm, or sexual content involving minors.",
  "Never use em dashes, en dashes, or double hyphens. Use commas, periods, colons, or rewrite the sentence.",
  'Return only a JSON object shaped like {"roasts":["<text>","<text>"]}.',
].join("\n");

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

/** Remove pings and tidy the text so a roast can't mass-mention or overflow. */
function sanitizeRoast(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  let text = raw
    .replace(/<@[!&]?\d+>/g, "")
    .replace(/@(everyone|here)/gi, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“]+|["'”]+$/g, "")
    .trim();
  if (text.length > MAX_ROAST_LENGTH) {
    text = `${text.slice(0, MAX_ROAST_LENGTH - 1).trimEnd()}…`;
  }
  return text || undefined;
}

/** Parse unique generic lines without associating them with league members. */
export function parseRoasts(raw: string, limit: number): string[] {
  if (limit <= 0) return [];
  const text = stripCodeFence(raw);
  const objectStart = text.indexOf("{");
  const arrayStart = text.indexOf("[");
  const start = objectStart < 0 ? arrayStart : arrayStart < 0 ? objectStart : Math.min(objectStart, arrayStart);
  const end = start < 0 ? -1 : text.lastIndexOf(text[start] === "{" ? "}" : "]");
  let candidates: unknown[] = [];
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
      const roasts = Array.isArray(parsed) ? parsed
        : parsed && typeof parsed === "object" && "roasts" in parsed ? parsed.roasts : undefined;
      if (Array.isArray(roasts)) candidates = roasts;
    } catch {
      return [];
    }
  }
  const seen = new Set<string>();
  const roasts: string[] = [];
  for (const candidate of candidates) {
    const roast = sanitizeRoast(candidate);
    const key = roast?.toLowerCase();
    if (!roast || !key || seen.has(key)) continue;
    seen.add(key);
    roasts.push(roast);
    if (roasts.length >= limit) break;
  }
  return roasts;
}

export async function generateRoasts(count: number, recentRoasts: readonly string[] = []): Promise<string[]> {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Roast count must be a non-negative integer.");
  if (count === 0) return [];
  const prompt = [
    `Write ${count} different generic reminder lines.`,
    ...(recentRoasts.length ? ["Avoid repeating these recently posted generic lines:", JSON.stringify(recentRoasts)] : []),
    'Return only {"roasts":["..."]}.',
  ].join("\n");
  const previous = new Set(recentRoasts.map((roast) => roast.toLowerCase()));
  return parseRoasts(await generateNarrative({ feature: "roasts" }, prompt, SYSTEM_PROMPT), count + recentRoasts.length)
    .filter((roast) => !previous.has(roast.toLowerCase()))
    .slice(0, count);
}
