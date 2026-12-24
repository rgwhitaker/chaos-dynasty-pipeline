import type { MembersResponse } from "cfb27-dynasty";
import { listActiveHumanCoaches } from "@/bot/dynastyMembers";
import { computeCoachReadiness, type CoachReadiness } from "@/bot/dynastyReadiness";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { getApiPeriodKey } from "@/bot/dynastyWeekSync";
import {
  getDynastyAdvanceStore,
  type ReadyDeclaration,
} from "@/bot/store/dynastyAdvanceStore";
import {
  getDynastyMemberLinkStore,
  type DynastyMemberLink,
} from "@/bot/store/dynastyMemberLinks";
import { getReadyProcessDiscordClient } from "./botClient";
import { formatEtDateTime } from "./etTime";

export interface ToggleCoachReadyInput {
  memberUserId: number;
  ready: boolean;
  actorDiscordId: string;
}

export type ToggleCoachReadyResult =
  | {
      ok: true;
      status: 200;
      coach: CoachReadiness;
      note: string | null;
    }
  | {
      ok: false;
      status: 400 | 404 | 409;
      error: string;
    };

export interface ToggleCoachReadyDeps {
  loadMembers?: () => Promise<MembersResponse>;
  listLinks?: (leagueId: number) => Promise<DynastyMemberLink[]>;
  listDeclarations?: (leagueId: number, periodKey: string) => Promise<ReadyDeclaration[]>;
  setDeclaration?: (
    leagueId: number,
    periodKey: string,
    memberUserId: number,
    discordUserId: string,
    ready: boolean,
  ) => Promise<void>;
  refreshDiscordSideEffects?: () => Promise<void>;
  logLine?: (payload: Record<string, unknown>) => void;
  now?: () => Date;
}

async function defaultRefreshDiscordSideEffects(): Promise<void> {
  const client = getReadyProcessDiscordClient();
  if (!client) return;
  try {
    const [{ updateStatusDashboard }, { checkAllReadyAfterDeclaration }] = await Promise.all([
      import("@/bot/statusDashboard"),
      import("@/bot/dynastyAdvanceNotifications"),
    ]);
    await updateStatusDashboard(client);
    await checkAllReadyAfterDeclaration(client);
  } catch (error) {
    console.error("Failed to run Discord side effects after web ready toggle", error);
  }
}

export async function toggleCoachReady(
  input: ToggleCoachReadyInput,
  deps: ToggleCoachReadyDeps = {},
): Promise<ToggleCoachReadyResult> {
  if (!Number.isInteger(input.memberUserId) || input.memberUserId <= 0) {
    return { ok: false, status: 400, error: "Invalid memberUserId." };
  }
  if (typeof input.ready !== "boolean") {
    return { ok: false, status: 400, error: "Ready must be a boolean." };
  }

  const loadMembers = deps.loadMembers ?? (() => getDynastyApiClient().listMembers());
  const listLinks =
    deps.listLinks ?? ((leagueId) => getDynastyMemberLinkStore().listForLeague(leagueId));
  const listDeclarations =
    deps.listDeclarations ??
    ((leagueId, periodKey) => getDynastyAdvanceStore().listDeclarations(leagueId, periodKey));
  const setDeclaration =
    deps.setDeclaration ??
    ((leagueId, periodKey, memberUserId, discordUserId, ready) =>
      getDynastyAdvanceStore().setDeclaration(
        leagueId,
        periodKey,
        memberUserId,
        discordUserId,
        ready,
      ));
  const refreshDiscord = deps.refreshDiscordSideEffects ?? defaultRefreshDiscordSideEffects;
  const logLine =
    deps.logLine ?? ((payload) => console.info(JSON.stringify(payload)));
  const now = deps.now ?? (() => new Date());

  const membersResponse = await loadMembers();
  const leagueId = membersResponse.league_id;
  const periodKey = getApiPeriodKey(membersResponse);

  const activeCoaches = listActiveHumanCoaches(membersResponse.data);
  const targetMember = activeCoaches.find((m) => m.user_id === input.memberUserId);
  if (!targetMember) {
    return { ok: false, status: 404, error: "Coach not found in active roster." };
  }

  const links = await listLinks(leagueId);
  const link = links.find((candidate) => candidate.memberUserId === input.memberUserId);
  if (!link) {
    return { ok: false, status: 409, error: "Coach is not linked." };
  }

  await setDeclaration(
    leagueId,
    periodKey,
    input.memberUserId,
    link.discordUserId,
    input.ready,
  );

  const timestampIso = now().toISOString();
  logLine({
    event: "commissioner_web_ready_toggle",
    actorDiscordId: input.actorDiscordId,
    memberUserId: input.memberUserId,
    coachDiscordUserId: link.discordUserId,
    teamName: targetMember.team_name,
    ready: input.ready,
    atEt: formatEtDateTime(timestampIso),
  });

  const updatedDeclarations = await listDeclarations(leagueId, periodKey);
  const readiness = computeCoachReadiness(membersResponse.data, links, updatedDeclarations);
  const updatedCoach = readiness.find((c) => c.memberUserId === input.memberUserId);
  if (!updatedCoach) {
    return { ok: false, status: 404, error: "Coach not found after update." };
  }

  const note =
    !input.ready && updatedCoach.readyInGame
      ? "Ready in game, cannot be cleared from Discord or the web."
      : null;

  await refreshDiscord().catch(() => {});

  return {
    ok: true,
    status: 200,
    coach: updatedCoach,
    note,
  };
}
