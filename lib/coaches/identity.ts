import { isDynastySyncAccount } from "@/bot/dynastyMembers";
import { buildFallbackCoaches, isExcludedCoachCandidate, resolveActiveTenure } from "@/lib/coaches/seed";
import { getCoachStore, type CoachStore } from "@/lib/coaches/store";
import type { CoachWithTenures } from "@/lib/coaches/types";

export interface CoachRoastFlavor {
  /** Extra names people use in chat, matched case-insensitively. */
  readonly aliases?: readonly string[];
  readonly note?: string;
}

/**
 * Flavor notes and chat aliases keyed by canonical Discord user ID.
 * Identity (display name, current school, gamertag) always comes from the coaches table.
 */
export const COACH_ROAST_NOTES_BY_DISCORD_ID: Readonly<Record<string, CoachRoastFlavor>> = {
  "223514170543308800": {
    note: "the commissioner",
  },
  "749815094547841034": {
    aliases: ["Albert"],
    note: "the league's scorpion weasel: exploits every advantage that isn't technically illegal, morals be damned.",
  },
  "1391142587934703717": {
    note: "talks trash and loves pushing buttons.",
  },
  "1262477200737828877": {
    aliases: ["kev"],
    note: "a great recruiter and a weak player, who has come close to a natty but never won one; the only owner without a title.",
  },
  "368190541781008384": {
    note: "big liberal. impulsive and the easiest owner to tilt; often plays without marking ready, and the league suspects he does it so he's on when the week advances and gets an edge scheduling recruiting visits",
  },
  "673571562334453796": {
    note: "very skilled, but when anything goes wrong it is never his fault.",
  },
  "356284036358078465": {
    note: "the most dangerous owner with the sticks and in player movement on offense.",
  },
};

export interface CanonicalCoachIdentity {
  readonly discordUserId: string;
  readonly slug: string;
  readonly displayName: string;
  readonly teamName: string;
  readonly gamertag: string | null;
  readonly memberUserId: number | null;
  readonly teamKey: number | null;
  readonly aliases?: readonly string[];
  readonly note?: string;
}

/** Convert coaches + tenures rows into canonical identities, excluding sync accounts like pc-sync-01. */
export function buildCanonicalCoachesFromRows(
  rows: readonly CoachWithTenures[],
): CanonicalCoachIdentity[] {
  const result: CanonicalCoachIdentity[] = [];
  for (const row of rows) {
    if (
      isExcludedCoachCandidate(row.displayName) ||
      isExcludedCoachCandidate(row.gamertag) ||
      isDynastySyncAccount({ user_name: row.slug })
    ) {
      continue;
    }
    const active = resolveActiveTenure(row.tenures);
    const flavor = COACH_ROAST_NOTES_BY_DISCORD_ID[row.discordUserId];
    result.push({
      discordUserId: row.discordUserId,
      slug: row.slug,
      displayName: row.displayName,
      teamName: active?.schoolName ?? "",
      gamertag: row.gamertag,
      memberUserId: active?.memberUserId ?? null,
      teamKey: active?.teamKey ?? null,
      ...(flavor?.aliases ? { aliases: [...flavor.aliases] } : {}),
      ...(flavor?.note ? { note: flavor.note } : {}),
    });
  }
  return result;
}

export const DEFAULT_CANONICAL_COACHES: readonly CanonicalCoachIdentity[] =
  buildCanonicalCoachesFromRows(buildFallbackCoaches());

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedCoaches: { value: readonly CanonicalCoachIdentity[]; expiresAt: number } | null = null;

/**
 * Load canonical coach identities from the Supabase coaches table, falling back to
 * the seed snapshot when Supabase is unavailable or empty.
 */
export async function loadCanonicalCoaches(options?: {
  store?: CoachStore | null;
  forceRefresh?: boolean;
  nowMs?: number;
}): Promise<readonly CanonicalCoachIdentity[]> {
  const nowMs = options?.nowMs ?? Date.now();
  if (!options?.store && !options?.forceRefresh && cachedCoaches && cachedCoaches.expiresAt > nowMs) {
    return cachedCoaches.value;
  }
  const store = options?.store !== undefined ? options.store : getCoachStore();
  if (!store) {
    return DEFAULT_CANONICAL_COACHES;
  }
  try {
    const rows = await store.listCoachesWithTenures();
    const built = buildCanonicalCoachesFromRows(rows);
    const resolved = built.length > 0 ? built : DEFAULT_CANONICAL_COACHES;
    if (!options?.store) {
      cachedCoaches = { value: resolved, expiresAt: nowMs + CACHE_TTL_MS };
    }
    return resolved;
  } catch {
    return DEFAULT_CANONICAL_COACHES;
  }
}

/** Resolve a canonical coach by Discord user ID. */
export function findCanonicalCoachByDiscordId(
  discordUserId: string | null | undefined,
  coaches: readonly CanonicalCoachIdentity[] = DEFAULT_CANONICAL_COACHES,
): CanonicalCoachIdentity | undefined {
  const key = discordUserId?.trim();
  if (!key) return undefined;
  return coaches.find((c) => c.discordUserId === key);
}

/** Resolve preferred display name from canonical coaches first, never returning pc-sync-01. */
export function resolveCanonicalCoachDisplayName(input: {
  discordUserId?: string | null;
  fallbackName?: string | null;
  coaches?: readonly CanonicalCoachIdentity[];
}): string | undefined {
  const byDiscord = findCanonicalCoachByDiscordId(input.discordUserId, input.coaches);
  if (byDiscord) return byDiscord.displayName;
  const fallback = input.fallbackName?.trim();
  if (!fallback || isExcludedCoachCandidate(fallback)) return undefined;
  return fallback;
}
