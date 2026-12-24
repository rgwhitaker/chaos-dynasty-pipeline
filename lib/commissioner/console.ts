import { getLeagueConfig } from "@/bot/config";
import { computeCoachReadiness } from "@/bot/dynastyReadiness";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { getApiPeriodKey } from "@/bot/dynastyWeekSync";
import {
  resolveEffectiveDeadline,
  type EffectiveDeadline,
} from "@/bot/effectiveDeadline";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { getReadyStore } from "@/bot/store/readyStore";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { toTeamPageSlug } from "@/lib/website/dashboardHelpers";
import { formatGranularWeekLabel } from "@/lib/season/labels";
import { formatEtDateTime } from "./etTime";

export interface CommissionerCoachRow {
  memberUserId: number;
  userName: string;
  displayName: string;
  storedDisplayName: string | null;
  teamKey: number;
  teamName: string;
  teamSlug: string;
  logoSlug: string | null;
  discordUserId: string | null;
  linked: boolean;
  readyInGame: boolean;
  declaredInDiscord: boolean;
  ready: boolean;
  displayNameUpdatedAt: string | null;
  displayNameUpdatedAtEt: string | null;
}

export interface CommissionerAuditRow {
  id: number;
  action: string;
  actorDiscordId: string | null;
  apiPeriodKey: string | null;
  reason: string | null;
  createdAt: string;
  createdAtEt: string;
}

export interface CommissionerTimerState {
  weekNumber: number;
  weekName: string;
  isGameWeek: boolean;
  apiPeriodKey: string | null;
  effectiveDeadline: EffectiveDeadline;
  effectiveDeadlineEt: string;
  rawDeadline: string | null;
  rawDeadlineEt: string;
  overrideActive: boolean;
  overridePaused: boolean;
  overrideDeadlineSet: boolean;
  overrideByDiscordId: string | null;
  overrideAt: string | null;
  overrideAtEt: string | null;
  overrideReason: string | null;
  updatedAt: string | null;
}

export interface CommissionerConsoleState {
  leagueId: number;
  periodKey: string;
  coaches: CommissionerCoachRow[];
  timer: CommissionerTimerState;
  recentAudit: CommissionerAuditRow[];
}

interface RawAuditRow {
  id: number;
  action: string;
  actor_discord_id: string | null;
  api_period_key: string | null;
  reason: string | null;
  created_at: string;
}

interface RawLinkUpdatedAtRow {
  member_user_id: number | string;
  updated_at: string | null;
}

export async function loadRecentOverrideAudit(
  dynastyId: string,
  limit: number = 10,
): Promise<CommissionerAuditRow[]> {
  if (!hasSupabaseServiceCredentials()) return [];
  try {
    const client = getSupabaseServiceClient();
    const { data, error } = await client
      .from("dynasty_commissioner_overrides")
      .select("id, action, actor_discord_id, api_period_key, reason, created_at")
      .eq("dynasty_id", dynastyId)
      .order("created_at", { ascending: false })
      .limit(limit)
      .returns<RawAuditRow[]>();
    if (error || !data) return [];
    return data.map((row) => ({
      id: row.id,
      action: row.action,
      actorDiscordId: row.actor_discord_id,
      apiPeriodKey: row.api_period_key,
      reason: row.reason,
      createdAt: row.created_at,
      createdAtEt: formatEtDateTime(row.created_at),
    }));
  } catch {
    return [];
  }
}

async function loadLinkUpdatedAtMap(leagueId: number): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (!hasSupabaseServiceCredentials()) return map;
  try {
    const client = getSupabaseServiceClient();
    const { data, error } = await client
      .from("dynasty_member_links")
      .select("member_user_id, updated_at")
      .eq("league_id", leagueId)
      .returns<RawLinkUpdatedAtRow[]>();
    if (error || !data) return map;
    for (const row of data) {
      const id = Number(row.member_user_id);
      if (Number.isFinite(id) && row.updated_at) {
        map.set(id, row.updated_at);
      }
    }
  } catch {
    return map;
  }
  return map;
}

export async function loadCommissionerConsoleState(): Promise<CommissionerConsoleState> {
  const dynastyId = getLeagueConfig().dynastyId;
  const membersResponse = await getDynastyApiClient().listMembers();
  const leagueId = membersResponse.league_id;
  const periodKey = getApiPeriodKey(membersResponse);

  const linkStore = getDynastyMemberLinkStore();
  const advanceStore = getDynastyAdvanceStore();
  const readyStore = getReadyStore();

  const [links, declarations, weekState, earlyDeadline, earlyAnnounced, recentAudit, updatedAtMap] =
    await Promise.all([
      linkStore.listForLeague(leagueId),
      advanceStore.listDeclarations(leagueId, periodKey),
      readyStore.getWeekState(),
      advanceStore.getDeadline(leagueId, periodKey).catch(() => undefined),
      advanceStore.notificationSent(leagueId, periodKey, "all_ready").catch(() => false),
      loadRecentOverrideAudit(dynastyId, 10),
      loadLinkUpdatedAtMap(leagueId),
    ]);

  const readiness = computeCoachReadiness(membersResponse.data, links, declarations);
  const memberById = new Map(membersResponse.data.map((m) => [m.user_id, m]));
  const linkByMemberId = new Map(links.map((l) => [l.memberUserId, l]));

  const coaches: CommissionerCoachRow[] = readiness.map((item) => {
    const member = memberById.get(item.memberUserId);
    const link = linkByMemberId.get(item.memberUserId);
    const updatedAt = updatedAtMap.get(item.memberUserId) ?? null;
    return {
      memberUserId: item.memberUserId,
      userName: item.userName,
      displayName: item.displayName ?? item.userName,
      storedDisplayName: link?.displayName ?? null,
      teamKey: member?.team_key ?? link?.teamKey ?? 0,
      teamName: item.teamName,
      teamSlug: toTeamPageSlug(item.teamName),
      logoSlug: teamLogoSlug(item.teamName) ?? null,
      discordUserId: item.discordUserId ?? null,
      linked: Boolean(item.discordUserId),
      readyInGame: item.readyInGame,
      declaredInDiscord: item.declaredInDiscord,
      ready: item.ready,
      displayNameUpdatedAt: updatedAt,
      displayNameUpdatedAtEt: updatedAt ? formatEtDateTime(updatedAt) : null,
    };
  });

  const effectiveDeadline = resolveEffectiveDeadline({
    week: weekState,
    earlyDeadline,
    earlyAnnounced,
  });

  const effectiveDeadlineEt =
    effectiveDeadline.kind === "paused"
      ? "Paused by commissioner"
      : effectiveDeadline.kind === "deadline"
        ? formatEtDateTime(effectiveDeadline.iso)
        : "Not set";

  return {
    leagueId,
    periodKey,
    coaches,
    timer: {
      weekNumber: weekState.weekNumber,
      weekName: formatGranularWeekLabel(weekState.weekNumber),
      isGameWeek: weekState.isGameWeek,
      apiPeriodKey: weekState.apiPeriodKey ?? null,
      effectiveDeadline,
      effectiveDeadlineEt,
      rawDeadline: weekState.deadline ?? null,
      rawDeadlineEt: formatEtDateTime(weekState.deadline),
      overrideActive: Boolean(weekState.overrideActive),
      overridePaused: Boolean(weekState.overridePaused),
      overrideDeadlineSet: Boolean(weekState.overrideDeadlineSet),
      overrideByDiscordId: weekState.overrideByDiscordId ?? null,
      overrideAt: weekState.overrideAt ?? null,
      overrideAtEt: weekState.overrideAt ? formatEtDateTime(weekState.overrideAt) : null,
      overrideReason: weekState.overrideReason ?? null,
      updatedAt: weekState.overrideAt ?? weekState.deadline ?? null,
    },
    recentAudit,
  };
}
