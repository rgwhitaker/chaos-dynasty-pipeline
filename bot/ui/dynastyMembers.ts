import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
} from "discord.js";
import type { MessageMentionOptions } from "discord.js";
import type { MembersResponse } from "cfb27-dynasty";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  listActiveHumanCoaches,
} from "@/bot/dynastyMembers";
import { getApiPeriodKey, getWeekIndexFromApiPeriod } from "@/bot/dynastyWeekSync";
import { resolveEffectiveDeadline } from "@/bot/effectiveDeadline";
import { logError, logWarn } from "@/bot/logger";
import { getReadyStore } from "@/bot/store/readyStore";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import {
  renderDynastyStatusPoster,
  type DynastyStatusPosterMember,
} from "@/bot/ui/dynastyStatusPoster";
import { getWeekName } from "@/lib/weekSchedule";

export const DYNASTY_STATUS_PAGE_SIZE = 12;
const BUTTON_PREFIX = "dynasty-status";
const POSTER_FILE_NAME = "dynasty-status.png";

export interface DynastyMembersMessage {
  content: string;
  embeds: [];
  components: ActionRowBuilder<ButtonBuilder>[];
  files: AttachmentBuilder[];
  allowedMentions: MessageMentionOptions;
}

function toPosterMember(
  member: MembersResponse["data"][number],
  declaredReady: boolean,
  displayNameByMember: ReadonlyMap<number, string>,
  displayNameByTeam: ReadonlyMap<number, string>,
): DynastyStatusPosterMember {
  return {
    teamName: member.team_name,
    userName: coachDisplayNameForMember(member, displayNameByMember, displayNameByTeam),
    role: member.role,
    ready: member.ready_to_advance,
    declaredReady,
    gameResult: member.game_result,
    opponent: member.opponent,
    recruitingHours: member.recruiting_hours,
    autoPilot: member.auto_pilot,
  };
}

export async function buildDynastyMembersMessage(
  snapshot: DynastyStatusSnapshot,
  requestedPage = 0,
): Promise<DynastyMembersMessage> {
  const { response } = snapshot;
  const periodKey = getApiPeriodKey(response);
  const advanceStore = getDynastyAdvanceStore();
  const declarations = await advanceStore.listDeclarations(response.league_id, periodKey);
  const validDeclarations = new Set(declarations.filter((declaration) =>
    snapshot.links.some((link) => link.memberUserId === declaration.memberUserId &&
      link.discordUserId === declaration.discordUserId),
  ).map((declaration) => declaration.memberUserId));
  const visibleMembers = listActiveHumanCoaches(response.data);
  const sortedMembers = [...visibleMembers].sort(
    (left, right) => Number(right.ready_to_advance) - Number(left.ready_to_advance) ||
      Number(validDeclarations.has(right.user_id)) - Number(validDeclarations.has(left.user_id)),
  );
  const pages = Math.max(1, Math.ceil(sortedMembers.length / DYNASTY_STATUS_PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * DYNASTY_STATUS_PAGE_SIZE;
  const members = sortedMembers.slice(start, start + DYNASTY_STATUS_PAGE_SIZE);
  let deadline: string | undefined;
  let deadlinePaused = false;
  let deadlineByCommissioner = false;
  let effectivePeriodDisplayName = snapshot.periodDisplayName;
  try {
    const weekState = await getReadyStore().getWeekState();
    const weekNumber = getWeekIndexFromApiPeriod(response.period);
    const matchesPeriod = weekState.apiPeriodKey === periodKey;
    const weekOverridden = Boolean(weekState.overrideActive && weekState.overrideWeekSet);
    const matchesWeek = (weekNumber !== undefined && weekState.weekNumber === weekNumber) || weekOverridden;
    if (matchesPeriod && matchesWeek) {
      if (weekOverridden) {
        effectivePeriodDisplayName = getWeekName(weekState.weekNumber);
      }
      const earlyAnnounced =
        !weekState.overridePaused &&
        !weekState.overrideDeadlineSet &&
        (await advanceStore.notificationSent(response.league_id, periodKey, "announcement"));
      const earlyDeadline = earlyAnnounced
        ? await advanceStore.getDeadline(response.league_id, periodKey)
        : undefined;
      const effective = resolveEffectiveDeadline({
        week: weekState,
        earlyDeadline,
        earlyAnnounced,
      });
      if (effective.kind === "paused") {
        deadlinePaused = true;
      } else if (effective.kind === "deadline") {
        deadline = effective.iso;
        deadlineByCommissioner = effective.source === "commissioner";
      } else {
        logWarn("The synchronized Dynasty calendar has no valid advance deadline.");
      }
    } else {
      logWarn("The Dynasty calendar does not match the API period; advance deadline is unavailable.");
    }
  } catch (error) {
    logError("Failed to load the Dynasty advance deadline", error);
  }
  const displayNameByMember = buildCoachDisplayNameMap(snapshot.links);
  const displayNameByTeam = buildCoachDisplayNameByTeamKey(snapshot.links);
  const poster = await renderDynastyStatusPoster({
    leagueId: response.league_id,
    periodDisplayName: effectivePeriodDisplayName,
    season: response.period.season,
    dataVersion: response.data_version,
    pulledAt: snapshot.pulledAt,
    firstSeenAt: response.period.first_seen_at,
    lastSeenAt: response.period.last_seen_at,
    deadline,
    deadlinePaused,
    deadlineByCommissioner,
    members: members.map((member) =>
      toPosterMember(member, validDeclarations.has(member.user_id), displayNameByMember, displayNameByTeam),
    ),
  });
  const altText =
    `Dynasty member status, ${effectivePeriodDisplayName}, ${members.length} members. ` +
    `API snapshot fetched ${snapshot.pulledAt}.`;
  const attachment = new AttachmentBuilder(poster, {
    name: POSTER_FILE_NAME,
    description: altText.slice(0, 1024),
  });

  const controls: ButtonBuilder[] = [];
  if (pages > 1) {
    controls.push(
      new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}:page:${page - 1}`)
        .setLabel("Previous")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 0),
      new ButtonBuilder()
        .setCustomId(`${BUTTON_PREFIX}:page:${page + 1}`)
        .setLabel("Next")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === pages - 1),
    );
  }
  controls.push(
    new ButtonBuilder()
      .setCustomId(`${BUTTON_PREFIX}:refresh:${page}`)
      .setLabel(pages > 1 ? `Refresh (${page + 1}/${pages})` : "Refresh")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`dynasty-ready:ready:${periodKey}`)
      .setLabel("Declare ready")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`dynasty-ready:undo:${periodKey}`)
      .setLabel("Undo ready")
      .setStyle(ButtonStyle.Secondary),
  );

  return {
    content: "",
    embeds: [],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(...controls)],
    files: [attachment],
    allowedMentions: { parse: [] },
  };
}

export function getDynastyStatusPageFromCustomId(customId: string): number | undefined {
  const match = customId.match(/^dynasty-status:(?:page|refresh):(\d+)$/);
  if (!match) {
    return undefined;
  }
  const page = Number(match[1]);
  return Number.isSafeInteger(page) ? page : undefined;
}
