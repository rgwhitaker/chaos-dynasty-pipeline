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
import { buildWeekAdvancedActionRow } from "@/bot/instantAdvanceButtons";
import { siteUrl } from "@/lib/website/siteLinks";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";
import type { DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import {
  renderDynastyStatusPoster,
  type DynastyStatusPosterMember,
} from "@/bot/ui/dynastyStatusPoster";
import { formatInGameWeekLabelFromRaw } from "@/lib/season/labels";
import { getWeekName } from "@/lib/weekSchedule";
import type { EloRankings } from "@/bot/elo";
import type { Standing, StandingsResponse } from "cfb27-dynasty";

/* Display only: schedule index 0 shows the granular label "Preseason Setup". */
function displayWeekName(index: number): string {
  return index === 0 ? "Preseason Setup" : getWeekName(index);
}

export const DYNASTY_STATUS_PAGE_SIZE = 12;
const BUTTON_PREFIX = "dynasty-status";
const POSTER_FILE_NAME = "dynasty-status.png";

/** Optional data sources for the Elo-sorted status card (injectable for tests). */
export interface DynastyMembersMessageDeps {
  listStandings?: () => Promise<StandingsResponse>;
  getEloRankings?: (leagueId?: number) => Promise<EloRankings | undefined>;
  getLeagueName?: () => Promise<string | undefined>;
}

/**
 * Strict in-game week label. Raw API period text such as "2026 PRE Wk 1"
 * becomes "Preseason"; labels that already mirror the game pass through.
 */
export function toInGameWeekLabel(label: string, season?: number): string {
  const trimmed = label.trim();
  if (!trimmed) return "Current week";
  const stripped =
    season !== undefined
      ? trimmed.replace(new RegExp(`^${season}\\s*[-:]?\\s*`, "i"), "").trim()
      : trimmed;
  return formatInGameWeekLabelFromRaw(stripped || trimmed);
}

interface StatusDataClient {
  listStandings: (query?: { period?: string }) => Promise<StandingsResponse>;
  getLeague: () => Promise<{ data?: { name?: string } }>;
}

/**
 * Default standings / league-name source. Loaded lazily so importing this
 * module never pulls the Dynasty API client (and its snapshot cache) eagerly.
 */
async function getDefaultDataClient(): Promise<StatusDataClient> {
  const status = await import("@/bot/dynastyStatus");
  return status.getDynastyApiClient() as unknown as StatusDataClient;
}

async function getDefaultEloRankings(leagueId?: number): Promise<EloRankings | undefined> {
  const elo = await import("@/bot/elo");
  return elo.getEloRankings(leagueId);
}

interface RankedStatusCoach {
  member: MembersResponse["data"][number];
  coachName: string;
  elo: number;
  apRank?: number;
  rankSort: number;
  overall?: number;
  eloPosition: number;
}

/**
 * Same ordering as the #lobby Option C card (`sortCoachesByElo`): Elo rating
 * descending, equal-Elo ties (e.g. Preseason at 1,500) broken by AP rank
 * ascending, then team OVR descending, then team name and coach name.
 */
export function sortStatusCoachesByElo(params: {
  activeCoaches: readonly MembersResponse["data"][number][];
  eloRankings?: EloRankings;
  standingsByTeamKey: ReadonlyMap<number, Standing>;
  displayNameByMember: ReadonlyMap<number, string>;
  displayNameByTeam: ReadonlyMap<number, string>;
}): RankedStatusCoach[] {
  const { activeCoaches, eloRankings, standingsByTeamKey, displayNameByMember, displayNameByTeam } = params;
  const eloByMemberId = new Map(
    (eloRankings?.rankings ?? []).map((entry) => [entry.memberUserId, Math.round(entry.rating)]),
  );
  const entries = activeCoaches.map((member) => {
    const standing = standingsByTeamKey.get(member.team_key);
    const rawRank = standing?.rank;
    const apRank = rawRank !== undefined && rawRank >= 1 && rawRank <= 25 ? rawRank : undefined;
    const rankSort = rawRank !== undefined && rawRank > 0 ? rawRank : 999;
    const overall = standing?.overall && standing.overall > 0 ? standing.overall : undefined;
    return {
      member,
      coachName: coachDisplayNameForMember(member, displayNameByMember, displayNameByTeam),
      elo: eloByMemberId.get(member.user_id) ?? 1500,
      apRank,
      rankSort,
      overall,
      eloPosition: 0,
    };
  });
  entries.sort(
    (a, b) =>
      b.elo - a.elo ||
      a.rankSort - b.rankSort ||
      (b.overall ?? 0) - (a.overall ?? 0) ||
      a.member.team_name.localeCompare(b.member.team_name) ||
      a.coachName.localeCompare(b.coachName),
  );
  return entries.map((entry, idx) => ({ ...entry, eloPosition: idx + 1 }));
}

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
  deps: DynastyMembersMessageDeps = {},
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
  const displayNameByMember = buildCoachDisplayNameMap(snapshot.links);
  const displayNameByTeam = buildCoachDisplayNameByTeamKey(snapshot.links);

  // Elo ratings and standings (AP rank, team OVR, record) for the Elo-sorted rows.
  const [standingsRes, eloRes, leagueNameRes] = await Promise.allSettled([
    deps.listStandings
      ? deps.listStandings()
      : getDefaultDataClient().then((client) => client.listStandings({ period: "current" })),
    deps.getEloRankings
      ? deps.getEloRankings(response.league_id)
      : getDefaultEloRankings(response.league_id),
    deps.getLeagueName
      ? deps.getLeagueName()
      : getDefaultDataClient().then(async (client) => (await client.getLeague()).data?.name),
  ]);
  const standings = standingsRes.status === "fulfilled" ? standingsRes.value : undefined;
  const eloRankings = eloRes.status === "fulfilled" ? eloRes.value : undefined;
  const dynastyName = leagueNameRes.status === "fulfilled" ? leagueNameRes.value?.trim() || undefined : undefined;
  const standingsByTeamKey = new Map<number, Standing>(
    (standings?.data ?? []).map((standing) => [standing.team_key, standing]),
  );
  const gamesPlayed = (standings?.data ?? []).some((standing) => (standing.wins ?? 0) + (standing.losses ?? 0) > 0);

  // Option C ordering: Elo desc, then AP rank, then team OVR. No truncation.
  const ranked = sortStatusCoachesByElo({
    activeCoaches: visibleMembers,
    eloRankings,
    standingsByTeamKey,
    displayNameByMember,
    displayNameByTeam,
  });
  const sortedMembers = ranked.map((entry) => entry.member);
  const rankedByUserId = new Map(ranked.map((entry) => [entry.member.user_id, entry]));
  const isReady = (member: MembersResponse["data"][number]) =>
    Boolean(member.ready_to_advance) || validDeclarations.has(member.user_id);
  const readyCount = visibleMembers.filter(isReady).length;
  const pages = Math.max(1, Math.ceil(sortedMembers.length / DYNASTY_STATUS_PAGE_SIZE));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const start = page * DYNASTY_STATUS_PAGE_SIZE;
  const members = sortedMembers.slice(start, start + DYNASTY_STATUS_PAGE_SIZE);
  let deadline: string | undefined;
  let deadlinePaused = false;
  let deadlineByCommissioner = false;
  let effectivePeriodDisplayName = snapshot.periodDisplayName;
  let effectiveWeekIndex = getWeekIndexFromApiPeriod(response.period);
  try {
    const weekState = await getReadyStore().getWeekState();
    const weekNumber = getWeekIndexFromApiPeriod(response.period);
    const matchesPeriod = weekState.apiPeriodKey === periodKey;
    const weekOverridden = Boolean(weekState.overrideActive && weekState.overrideWeekSet);
    const matchesWeek = (weekNumber !== undefined && weekState.weekNumber === weekNumber) || weekOverridden;
    if (matchesPeriod && matchesWeek) {
      if (weekOverridden) {
        effectivePeriodDisplayName = displayWeekName(weekState.weekNumber);
        effectiveWeekIndex = weekState.weekNumber;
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
  effectivePeriodDisplayName = toInGameWeekLabel(effectivePeriodDisplayName, response.period.season);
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
    weekIndex: effectiveWeekIndex,
    dynastyName,
    readyCount,
    coachCount: visibleMembers.length,
    members: members.map((member) => {
      const base = toPosterMember(
        member,
        validDeclarations.has(member.user_id),
        displayNameByMember,
        displayNameByTeam,
      );
      const entry = rankedByUserId.get(member.user_id);
      const standing = standingsByTeamKey.get(member.team_key);
      const record = gamesPlayed && standing
        ? `${standing.wins ?? 0}-${standing.losses ?? 0}`
        : undefined;
      return {
        ...base,
        elo: entry?.elo,
        eloPosition: entry?.eloPosition,
        apRank: entry?.apRank,
        overall: entry?.overall,
        record,
      };
    }),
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
  if (controls.length < 5) {
    controls.push(
      new ButtonBuilder()
        .setLabel("View Dashboard")
        .setStyle(ButtonStyle.Link)
        .setURL(siteUrl("/")),
    );
  }

  return {
    content: "",
    embeds: [],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(...controls),
      buildWeekAdvancedActionRow(),
    ],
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
