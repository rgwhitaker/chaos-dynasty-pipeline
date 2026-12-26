import { isDynastySyncAccount } from "@/bot/dynastyMembers";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import type { CoachIdentity, CoachTenure, CoachWithTenures } from "./types";

export const CURRENT_GAME_VERSION = "CFB 27";
export const DEFAULT_DYNASTY_ID = "default";
export const DEFAULT_LEAGUE_ID = 5659488;

export interface SeedCoachRecord {
  discordUserId: string;
  slug: string;
  displayName: string;
  gamertag: string;
  memberUserId: number;
  teamKey: number;
  schoolName: string;
  schoolSlug: string;
  startSeasonYear: number;
  gameVersion: string;
  dynastyId: string;
  leagueId: number;
  schoolColors: string;
}

export const SEED_COACHES: readonly SeedCoachRecord[] = [
  {
    discordUserId: "223514170543308800",
    slug: "rob",
    displayName: "Rob",
    gamertag: "RibFalcon",
    memberUserId: 169583228,
    teamKey: 832438274,
    schoolName: "Alabama",
    schoolSlug: "alabama",
    startSeasonYear: 2026,
    gameVersion: CURRENT_GAME_VERSION,
    dynastyId: DEFAULT_DYNASTY_ID,
    leagueId: DEFAULT_LEAGUE_ID,
    schoolColors: "deep crimson red and crisp white",
  },
  {
    discordUserId: "749815094547841034",
    slug: "al",
    displayName: "Al",
    gamertag: "Alonius38",
    memberUserId: 169580312,
    teamKey: 832438364,
    schoolName: "Oregon",
    schoolSlug: "oregon",
    startSeasonYear: 2026,
    gameVersion: CURRENT_GAME_VERSION,
    dynastyId: DEFAULT_DYNASTY_ID,
    leagueId: DEFAULT_LEAGUE_ID,
    schoolColors: "emerald forest green and vibrant lightning yellow",
  },
  {
    discordUserId: "1391142587934703717",
    slug: "tony",
    displayName: "Tony",
    gamertag: "vAutoBoard",
    memberUserId: 1005453896963,
    teamKey: 832438293,
    schoolName: "Clemson",
    schoolSlug: "clemson",
    startSeasonYear: 2026,
    gameVersion: CURRENT_GAME_VERSION,
    dynastyId: DEFAULT_DYNASTY_ID,
    leagueId: DEFAULT_LEAGUE_ID,
    schoolColors: "bright Clemson orange and regalia purple",
  },
  {
    discordUserId: "1262477200737828877",
    slug: "kevin",
    displayName: "Kevin",
    gamertag: "Buckeye3333",
    memberUserId: 246579300,
    teamKey: 832438359,
    schoolName: "Ohio State",
    schoolSlug: "ohio-state",
    startSeasonYear: 2026,
    gameVersion: CURRENT_GAME_VERSION,
    dynastyId: DEFAULT_DYNASTY_ID,
    leagueId: DEFAULT_LEAGUE_ID,
    schoolColors: "scarlet red and metallic silver gray",
  },
  {
    discordUserId: "368190541781008384",
    slug: "grice",
    displayName: "Grice",
    gamertag: "Dodgerblue2544",
    memberUserId: 2000474752,
    teamKey: 832438337,
    schoolName: "Miami",
    schoolSlug: "miami",
    startSeasonYear: 2026,
    gameVersion: CURRENT_GAME_VERSION,
    dynastyId: DEFAULT_DYNASTY_ID,
    leagueId: DEFAULT_LEAGUE_ID,
    schoolColors: "Miami hurricane orange, dark green, and white",
  },
  {
    discordUserId: "673571562334453796",
    slug: "derek",
    displayName: "Derek",
    gamertag: "HookJamORWeasel",
    memberUserId: 170550045,
    teamKey: 832438312,
    schoolName: "Georgia",
    schoolSlug: "georgia",
    startSeasonYear: 2026,
    gameVersion: CURRENT_GAME_VERSION,
    dynastyId: DEFAULT_DYNASTY_ID,
    leagueId: DEFAULT_LEAGUE_ID,
    schoolColors: "Georgia bulldog red, jet black, and silver",
  },
  {
    discordUserId: "356284036358078465",
    slug: "jpatt",
    displayName: "JPATT",
    gamertag: "I Jpatt I",
    memberUserId: 181907280,
    teamKey: 832438384,
    schoolName: "Texas",
    schoolSlug: "texas",
    startSeasonYear: 2026,
    gameVersion: CURRENT_GAME_VERSION,
    dynastyId: DEFAULT_DYNASTY_ID,
    leagueId: DEFAULT_LEAGUE_ID,
    schoolColors: "burnt orange and crisp white",
  },
];

const SCHOOL_COLOR_MAP = new Map<string, string>(
  SEED_COACHES.map((c) => [c.schoolName.toLowerCase(), c.schoolColors]),
);

export function schoolColorsForAvatar(schoolName: string): string {
  const key = schoolName.trim().toLowerCase();
  const known = SCHOOL_COLOR_MAP.get(key);
  if (known) return known;
  return `${schoolName} collegiate team colors with gold broadcast accents`;
}

export function coachSlugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isExcludedCoachCandidate(name: string | null | undefined): boolean {
  if (!name) return false;
  return isDynastySyncAccount({ user_name: name });
}

export function buildFallbackCoaches(): CoachWithTenures[] {
  const now = new Date(0).toISOString();
  return SEED_COACHES.map((seed) => {
    const id = `seed-coach-${seed.slug}`;
    const identity: CoachIdentity = {
      id,
      discordUserId: seed.discordUserId,
      slug: seed.slug,
      displayName: seed.displayName,
      gamertag: seed.gamertag,
      avatarUrl: null,
      avatarStoragePath: null,
      avatarUpdatedAt: null,
      bio: null,
      createdAt: now,
      updatedAt: now,
    };
    const tenure: CoachTenure = {
      id: `seed-tenure-${seed.slug}-2026`,
      coachId: id,
      gameVersion: seed.gameVersion,
      dynastyId: seed.dynastyId,
      leagueId: seed.leagueId,
      memberUserId: seed.memberUserId,
      teamKey: seed.teamKey,
      schoolName: seed.schoolName,
      schoolSlug: teamLogoSlug(seed.schoolName) ?? seed.schoolSlug,
      startSeasonYear: seed.startSeasonYear,
      endSeasonYear: null,
      isActive: true,
      notes: null,
    };
    return {
      ...identity,
      tenures: [tenure],
      activeTenure: tenure,
    };
  });
}

export function resolveActiveTenure(tenures: readonly CoachTenure[]): CoachTenure | null {
  if (tenures.length === 0) return null;
  const active = tenures.find((t) => t.isActive);
  if (active) return active;
  const sorted = [...tenures].sort((a, b) => b.startSeasonYear - a.startSeasonYear);
  return sorted[0] ?? null;
}
