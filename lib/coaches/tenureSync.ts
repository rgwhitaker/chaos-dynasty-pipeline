import { isDynastySyncAccount } from "@/bot/dynastyMembers";
import { getDynastyStatusSnapshot, type DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import {
  coachSlugFromName,
  CURRENT_GAME_VERSION,
  DEFAULT_DYNASTY_ID,
  DEFAULT_LEAGUE_ID,
} from "./seed";
import { getCoachStore, type CoachStore } from "./store";
import type { CoachIdentity, CoachTenure } from "./types";

/* Keeps coach_tenures current after the seed: school changes close the old tenure and
   open a new one, and newly linked league members get a coach row and a tenure. */

export interface TenureSyncMember {
  memberUserId: number;
  userName: string;
  teamKey: number;
  teamName: string;
}

export interface TenureSyncLink {
  discordUserId: string;
  memberUserId: number;
  displayName?: string | null;
}

export interface TenureSyncInput {
  coaches: readonly CoachIdentity[];
  tenures: readonly CoachTenure[];
  members: readonly TenureSyncMember[];
  links: readonly TenureSyncLink[];
  seasonYear: number;
  gameVersion: string;
  dynastyId: string;
  leagueId: number;
  /** Season rollover: a school change closes the old tenure at the previous season. */
  rollover?: boolean;
}

export type TenureSyncAction =
  | {
      kind: "create_coach";
      discordUserId: string;
      slug: string;
      displayName: string;
      gamertag: string | null;
    }
  | { kind: "close_tenure"; tenureId: string; endSeasonYear: number }
  | {
      kind: "open_tenure";
      discordUserId: string;
      memberUserId: number;
      teamKey: number;
      schoolName: string;
      schoolSlug: string | null;
      startSeasonYear: number;
    }
  | {
      kind: "refresh_tenure";
      tenureId: string;
      memberUserId: number;
      teamKey: number;
      schoolSlug: string | null;
    };

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function uniqueSlug(base: string, taken: Set<string>, discordUserId: string): string {
  const root = base || "coach";
  if (!taken.has(root)) return root;
  const suffix = discordUserId.replace(/[^a-z0-9]/gi, "").slice(-4) || "2";
  let candidate = root + "-" + suffix;
  let n = 2;
  while (taken.has(candidate)) {
    candidate = root + "-" + suffix + "-" + n;
    n += 1;
  }
  return candidate;
}

/**
 * Pure planner. Compares the live league members (joined to Discord ids through
 * dynasty_member_links) with stored coaches and tenures and returns the writes needed.
 */
export function planCoachTenureSync(input: TenureSyncInput): TenureSyncAction[] {
  const actions: TenureSyncAction[] = [];
  const coachByDiscord = new Map(input.coaches.map((c) => [c.discordUserId, c]));
  const linkByMember = new Map(input.links.map((l) => [l.memberUserId, l]));
  const takenSlugs = new Set(input.coaches.map((c) => c.slug.toLowerCase()));
  const plannedNewCoaches = new Set<string>();

  for (const member of input.members) {
    if (isDynastySyncAccount({ user_name: member.userName })) continue;
    const schoolName = (member.teamName ?? "").trim();
    if (!schoolName || !member.teamKey) continue;
    const link = linkByMember.get(member.memberUserId);
    if (!link || !link.discordUserId) continue;

    const coach = coachByDiscord.get(link.discordUserId);
    if (!coach && !plannedNewCoaches.has(link.discordUserId)) {
      const displayName = (link.displayName ?? "").trim() || member.userName.trim() || "Coach";
      const slug = uniqueSlug(coachSlugFromName(displayName), takenSlugs, link.discordUserId);
      takenSlugs.add(slug);
      plannedNewCoaches.add(link.discordUserId);
      actions.push({
        kind: "create_coach",
        discordUserId: link.discordUserId,
        slug,
        displayName,
        gamertag: member.userName.trim() || null,
      });
    }

    const schoolSlug = teamLogoSlug(schoolName) ?? null;
    const coachTenures = coach
      ? input.tenures.filter(
          (t) =>
            t.coachId === coach.id &&
            t.gameVersion === input.gameVersion &&
            t.dynastyId === input.dynastyId,
        )
      : [];
    const active = coachTenures.filter((t) => t.isActive);
    const matching = active.find((t) => norm(t.schoolName) === norm(schoolName));

    if (matching) {
      for (const other of active) {
        if (other.id !== matching.id) {
          actions.push({
            kind: "close_tenure",
            tenureId: other.id,
            endSeasonYear: Math.max(other.startSeasonYear, input.seasonYear),
          });
        }
      }
      if (
        matching.memberUserId !== member.memberUserId ||
        matching.teamKey !== member.teamKey ||
        (schoolSlug !== null && matching.schoolSlug !== schoolSlug)
      ) {
        actions.push({
          kind: "refresh_tenure",
          tenureId: matching.id,
          memberUserId: member.memberUserId,
          teamKey: member.teamKey,
          schoolSlug: schoolSlug ?? matching.schoolSlug,
        });
      }
      continue;
    }

    /* School changed (or no active tenure yet). Close every active tenure for this dynasty. */
    for (const old of active) {
      const end = input.rollover
        ? Math.max(old.startSeasonYear, input.seasonYear - 1)
        : Math.max(old.startSeasonYear, input.seasonYear);
      actions.push({ kind: "close_tenure", tenureId: old.id, endSeasonYear: end });
    }

    actions.push({
      kind: "open_tenure",
      discordUserId: link.discordUserId,
      memberUserId: member.memberUserId,
      teamKey: member.teamKey,
      schoolName,
      schoolSlug,
      startSeasonYear: input.seasonYear,
    });
  }

  return actions;
}

export interface TenureSyncResult {
  createdCoaches: number;
  openedTenures: number;
  closedTenures: number;
  refreshedTenures: number;
  skipped?: string;
}

export interface TenureSyncDeps {
  store?: CoachStore;
  loadSnapshot?: () => Promise<DynastyStatusSnapshot>;
  loadLinks?: (leagueId: number) => Promise<TenureSyncLink[]>;
}

export async function syncCoachTenures(input: {
  seasonYear: number;
  dynastyId?: string;
  gameVersion?: string;
  rollover?: boolean;
  deps?: TenureSyncDeps;
}): Promise<TenureSyncResult> {
  const deps = input.deps ?? {};
  const result: TenureSyncResult = {
    createdCoaches: 0,
    openedTenures: 0,
    closedTenures: 0,
    refreshedTenures: 0,
  };
  if (!deps.store && !hasSupabaseServiceCredentials()) {
    return { ...result, skipped: "no supabase credentials" };
  }
  const store = deps.store ?? getCoachStore();
  const snapshot = deps.loadSnapshot
    ? await deps.loadSnapshot()
    : await getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000 });
  const leagueId = snapshot.response.league_id || DEFAULT_LEAGUE_ID;
  const links = deps.loadLinks
    ? await deps.loadLinks(leagueId)
    : snapshot.links.length > 0
      ? snapshot.links
      : await getDynastyMemberLinkStore().listForLeague(leagueId);

  const { coaches, tenures } = await store.listCoachTenureRows();
  const actions = planCoachTenureSync({
    coaches,
    tenures,
    members: snapshot.response.data.map((m) => ({
      memberUserId: Number(m.user_id),
      userName: m.user_name,
      teamKey: m.team_key,
      teamName: m.team_name,
    })),
    links,
    seasonYear: input.seasonYear,
    gameVersion: input.gameVersion ?? CURRENT_GAME_VERSION,
    dynastyId: input.dynastyId ?? DEFAULT_DYNASTY_ID,
    leagueId,
    rollover: input.rollover,
  });

  const idByDiscord = new Map(coaches.map((c) => [c.discordUserId, c.id]));
  for (const action of actions) {
    if (action.kind === "create_coach") {
      const id = await store.insertCoach({
        discordUserId: action.discordUserId,
        slug: action.slug,
        displayName: action.displayName,
        gamertag: action.gamertag,
      });
      idByDiscord.set(action.discordUserId, id);
      result.createdCoaches += 1;
    } else if (action.kind === "close_tenure") {
      await store.closeTenure(action.tenureId, action.endSeasonYear);
      result.closedTenures += 1;
    } else if (action.kind === "refresh_tenure") {
      await store.refreshTenure(action.tenureId, {
        memberUserId: action.memberUserId,
        teamKey: action.teamKey,
        schoolSlug: action.schoolSlug,
        leagueId,
      });
      result.refreshedTenures += 1;
    } else if (action.kind === "open_tenure") {
      const coachId = idByDiscord.get(action.discordUserId);
      if (!coachId) continue;
      await store.openTenure({
        coachId,
        gameVersion: input.gameVersion ?? CURRENT_GAME_VERSION,
        dynastyId: input.dynastyId ?? DEFAULT_DYNASTY_ID,
        leagueId,
        memberUserId: action.memberUserId,
        teamKey: action.teamKey,
        schoolName: action.schoolName,
        schoolSlug: action.schoolSlug,
        startSeasonYear: action.startSeasonYear,
      });
      result.openedTenures += 1;
    }
  }
  return result;
}

/** Weekly gate release hook. */
export async function syncCoachTenuresForGate(
  gate: { dynastyId: string; seasonYear: number },
  deps?: TenureSyncDeps,
): Promise<TenureSyncResult> {
  return syncCoachTenures({
    seasonYear: gate.seasonYear,
    dynastyId: gate.dynastyId,
    rollover: false,
    deps,
  });
}
