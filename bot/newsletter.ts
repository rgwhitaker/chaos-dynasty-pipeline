import { filterActiveRecords } from "@/lib/records/types";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
} from "discord.js";
import { NotFoundError, type Award, type Game, type HeismanRank, type Standing } from "cfb27-dynasty";
import {
  getGuildId,
  getNewsletterMaxWaitPolls,
  isNewsletterAutoPostEnabled,
  getLeagueConfig,
} from "@/bot/config";
import { loadCoachSeasons } from "@/bot/coachHistory";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
} from "@/bot/dynastyMembers";
import { getDynastyApiClient, getDynastyStatusSnapshot, type DynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { getApiPeriodDisplayName } from "@/bot/dynastyWeekSync";
import { siteUrl } from "@/lib/website/siteLinks";
import { getEloRankings } from "@/bot/elo";
import { eloPeriodOfGame, latestCompletedPeriod } from "@/bot/eloLedger";
import { logBot, logError } from "@/bot/logger";
import { loadMatchupHeadToHead } from "@/bot/matchups";
import { approvedMemoryChannels, loadSharedMemories } from "@/bot/memory";
import { loadAllPvpScores } from "@/bot/pvpScores";
import { getWeeklyRecruitingHighlights } from "@/bot/recruiting";
import { formatRecordBookNewsletterSection, getWeeklyRecordBookWatch } from "@/bot/records";
import { getRosterTalentReport, isDynastyNotSyncedError } from "@/bot/rosterTalent";
import { getRecordBookStore } from "@/bot/store/recordBookStore";
import { getRumorMillStore } from "@/lib/rumorMill";
import type { NewsletterRumorHighlight } from "@/lib/newsletter/packet";
import { getEloStore } from "@/bot/store/eloStore";
import {
  getNewsletterEditionStore,
  type NewsletterEdition,
  type NewsletterEditionKey,
} from "@/bot/store/newsletterEditionStore";
import {
  buildPosterInputFromPacket,
  renderNewsletterPoster,
} from "@/bot/ui/newsletterPoster";
import { compareEloPeriods, type EloPeriod } from "@/lib/elo";
import { generateNewsletterEditorial } from "@/lib/grok/newspaper";
import {
  buildNewsletterPacket,
  isPreseasonPeriod,
  type NewsletterPacket,
  type NewsletterPacketInput,
  type NewsletterSectionId,
} from "@/lib/newsletter/packet";
import {
  formatFrontPageText,
  renderNewsletterSections,
  type NewsletterEditorial,
} from "@/lib/newsletter/render";
import { formatRecruitingNewsletterSection } from "@/lib/recruiting/news";

const SYNC_ACCOUNT = "pc-sync-01";
const DAILY_DRIVE_COLOR = 0xb8293d;

export interface NewsletterPublishResult {
  outcome: "published" | "updated" | "skipped" | "failed" | "not_eligible";
  edition?: NewsletterEdition;
  omitted?: Array<{ section: NewsletterSectionId; reason: string }>;
  reason?: string;
}

const globalForNewsletter = globalThis as typeof globalThis & {
  newsletterLoggedMissingSources?: Set<string>;
  newsletterLoggedSkippedPeriods?: Set<string>;
  newsletterWaitPollsByPeriod?: Map<string, number>;
};

function missingSourcesSet(): Set<string> {
  if (!globalForNewsletter.newsletterLoggedMissingSources) {
    globalForNewsletter.newsletterLoggedMissingSources = new Set();
  }
  return globalForNewsletter.newsletterLoggedMissingSources;
}

function skippedPeriodsSet(): Set<string> {
  if (!globalForNewsletter.newsletterLoggedSkippedPeriods) {
    globalForNewsletter.newsletterLoggedSkippedPeriods = new Set();
  }
  return globalForNewsletter.newsletterLoggedSkippedPeriods;
}

function waitPollsMap(): Map<string, number> {
  if (!globalForNewsletter.newsletterWaitPollsByPeriod) {
    globalForNewsletter.newsletterWaitPollsByPeriod = new Map();
  }
  return globalForNewsletter.newsletterWaitPollsByPeriod;
}

export function resetNewsletterStateForTests(): void {
  globalForNewsletter.newsletterLoggedMissingSources = new Set();
  globalForNewsletter.newsletterLoggedSkippedPeriods = new Set();
  globalForNewsletter.newsletterWaitPollsByPeriod = new Map();
}

function isOptionalNotSynced(error: unknown): boolean {
  if (isDynastyNotSyncedError(error)) return true;
  return error instanceof NotFoundError && error.status === 404;
}

function logOptionalSourceMissingOnce(source: string, detail: string): void {
  const seen = missingSourcesSet();
  if (seen.has(source)) return;
  seen.add(source);
  logBot(`Daily Drive: ${source} unavailable (${detail}); omitting section.`);
}

function logPeriodSkipOnce(periodKey: string, message: string): void {
  const seen = skippedPeriodsSet();
  if (seen.has(periodKey)) return;
  seen.add(periodKey);
  logBot(message);
}

async function loadOptionalSource<T>(
  source: string,
  loader: () => Promise<T>,
  omissionHints: Partial<Record<NewsletterSectionId, string>>,
  section: NewsletterSectionId,
  notSyncedReason: string,
): Promise<T | undefined> {
  try {
    return await loader();
  } catch (error) {
    if (isOptionalNotSynced(error)) {
      logOptionalSourceMissingOnce(source, notSyncedReason);
      omissionHints[section] = notSyncedReason;
      return undefined;
    }
    logError(`Daily Drive failed to load optional source "${source}"`, error);
    omissionHints[section] = `${source} unavailable`;
    return undefined;
  }
}

export function buildNewsletterButtonRows(
  key: NewsletterEditionKey,
  sections: Partial<Record<NewsletterSectionId, string>>,
): ActionRowBuilder<ButtonBuilder>[] {
  const suffix = `${key.leagueId}:${key.season}:${key.periodId}`;
  const buttons: ButtonBuilder[] = [];

  if (sections.results || sections.standouts) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`newsletter:recap:${suffix}`)
        .setLabel("Recap & Upsets")
        .setStyle(ButtonStyle.Primary),
    );
  }
  if (sections.elo) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`newsletter:elo:${suffix}`)
        .setLabel("Elo Movers")
        .setStyle(ButtonStyle.Secondary),
    );
  }
  if (sections.recruiting) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`newsletter:recruiting:${suffix}`)
        .setLabel("Recruiting")
        .setStyle(ButtonStyle.Secondary),
    );
  }
  if (sections.slate || sections.storylines) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`newsletter:slate:${suffix}`)
        .setLabel("Next Week's Slate")
        .setStyle(ButtonStyle.Secondary),
    );
  }

  buttons.push(
    new ButtonBuilder()
      .setCustomId(`newsletter:prev:${suffix}`)
      .setLabel("Previous Edition")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setLabel("Read on Web")
      .setStyle(ButtonStyle.Link)
      .setURL(siteUrl("/newsletter")),
  );

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + 5)));
  }
  return rows;
}

export async function buildNewsletterFrontPagePayload(options: {
  packet: NewsletterPacket;
  editorial: NewsletterEditorial;
  sections: Partial<Record<NewsletterSectionId, string>>;
  topTalentTeam?: { teamName: string; ownerName?: string; lineupAverage: number };
}) {
  const { packet, editorial, sections, topTalentTeam } = options;
  const periodDisplayName = getApiPeriodDisplayName({
    id: packet.periodId,
    season: packet.season,
    season_text: packet.periodText,
    first_seen_at: "",
    last_seen_at: "",
  });

  const posterInput = buildPosterInputFromPacket(packet, editorial, {
    periodDisplayName,
    topTalentTeam,
  });
  const posterBuffer = await renderNewsletterPoster(posterInput);
  const fileName = `daily-drive-${packet.season}-p${packet.periodId}.png`;
  const attachment = new AttachmentBuilder(posterBuffer, { name: fileName });

  const editionLabel =
    packet.editionKind === "season_preview"
      ? `${packet.season} · Season Preview`
      : `${packet.season} · ${periodDisplayName}`;

  const embed = new EmbedBuilder()
    .setColor(DAILY_DRIVE_COLOR)
    .setTitle(editorial.headline)
    .setDescription(formatFrontPageText(packet, editorial))
    .setImage(`attachment://${fileName}`)
    .setFooter({ text: `The Daily Drive · ${editionLabel}` })
    .setTimestamp(new Date(packet.generatedAt));

  const components = buildNewsletterButtonRows(
    { leagueId: packet.leagueId, season: packet.season, periodId: packet.periodId },
    sections,
  );

  return {
    embeds: [embed],
    files: [attachment],
    components,
  };
}

export async function loadNewsletterInputs(options: {
  snapshot: DynastyStatusSnapshot;
  guildId?: string;
  channelId?: string;
  editionKind?: "weekly" | "season_preview";
  omitElo?: boolean;
  preloadedSchedule?: Game[];
  preloadedRecap?: EloPeriod;
}): Promise<{
  input: NewsletterPacketInput;
  memoryContext: string[];
  topTalentTeam?: { teamName: string; ownerName?: string; lineupAverage: number };
}> {
  const { snapshot } = options;
  const api = getDynastyApiClient();
  const leagueId = snapshot.response.league_id;
  const period = snapshot.response.period;
  const members = snapshot.response.data;
  if (!members || members.length === 0) {
    throw new Error("Dynasty API returned no members.");
  }

  const omissionHints: Partial<Record<NewsletterSectionId, string>> = {};

  // Required: schedule for current season (failure aborts the edition)
  const [schedule, heisman, standings] = await Promise.all([
    options.preloadedSchedule
      ? Promise.resolve(options.preloadedSchedule)
      : api.listSchedule({ season: period.season, user_games: true }).then((r) => r.data),
    loadOptionalSource<HeismanRank[]>(
      "heisman_watch",
      async () => (await api.listHeismanWatch({ period: "current" })).data,
      omissionHints,
      "standouts",
      "no Heisman Watch data yet",
    ),
    loadOptionalSource<Standing[]>(
      "standings",
      async () => (await api.listStandings({ period: "current" })).data,
      omissionHints,
      "slate",
      "standings not synced yet",
    ),
  ]);

  const rawRecap = options.preloadedRecap ?? latestCompletedLeaguePeriod(schedule);
  const recapPeriod =
    rawRecap && rawRecap.season === period.season ? rawRecap : undefined;

  const editionKind: "weekly" | "season_preview" =
    options.editionKind ??
    (isPreseasonPeriod(period) || !recapPeriod ? "season_preview" : "weekly");

  const currentSlateLabel = getApiPeriodDisplayName(period);

  // Parallel optional sources: awards (only when weekly & recap exists), Elo, talent, recruiting
  const [awards, elo, eloState, talent, recruitingHighlights] = await Promise.all([
    editionKind === "weekly" && recapPeriod
      ? loadOptionalSource<Award[]>(
          "awards",
          async () =>
            (await api.listAwards({ season: recapPeriod.season, week: recapPeriod.week })).data,
          omissionHints,
          "standouts",
          "no awards for this week",
        )
      : Promise.resolve(undefined),
    editionKind === "weekly" && !options.omitElo
      ? loadOptionalSource(
          "elo",
          async () => getEloRankings(leagueId),
          omissionHints,
          "elo",
          "Elo backfill incomplete",
        )
      : Promise.resolve(undefined),
    editionKind === "weekly" && !options.omitElo
      ? getEloStore()
          .load(leagueId)
          .catch((error) => {
            logError("Daily Drive failed to load Elo games for streaks", error);
            return undefined;
          })
      : Promise.resolve(undefined),
    loadOptionalSource(
      "roster_talent",
      async () => getRosterTalentReport(),
      omissionHints,
      "slate",
      "roster talent not synced yet",
    ),
    loadOptionalSource(
      "recruiting",
      async () => getWeeklyRecruitingHighlights({ includeSeenEvents: true }),
      omissionHints,
      "recruiting",
      "no recruiting data yet",
    ),
  ]);

  // Recruiting markdown (read-only)
  const recruitingMarkdown = recruitingHighlights
    ? formatRecruitingNewsletterSection(recruitingHighlights)
    : undefined;
  const recordBookWatch = await getWeeklyRecordBookWatch(leagueId, period.season, period.id, {
    links: snapshot.links,
  }).catch((error) => {
    logError("Daily Drive failed to load Record Book Watch", error);
    return undefined;
  });
  let recordBookMarkdown = recordBookWatch
    ? formatRecordBookNewsletterSection(recordBookWatch)?.markdown
    : undefined;
  // Include marks still waiting on an organic Discord drop, so the recap lists every new mark.
  try {
    const events = await getRecordBookStore().listEventsForPeriod(leagueId, period.season, period.id, [
      "posted",
      "rolled_to_digest",
      "pending",
    ]);
    const pending = filterActiveRecords(events).filter((e) => e.alertStatus === "pending");
    if (pending.length > 0) {
      const byMember = buildCoachDisplayNameMap(snapshot.links);
      const byTeam = buildCoachDisplayNameByTeamKey(snapshot.links);
      const lines = pending.map((evt) => {
        const coach =
          (evt.holderMemberUserId !== undefined ? byMember.get(evt.holderMemberUserId) : undefined) ??
          (evt.holderTeamKey !== undefined ? byTeam.get(evt.holderTeamKey) : undefined) ??
          evt.holderTeamName ??
          "League";
        const who = evt.holderPlayerName ? `${evt.holderPlayerName} (${coach})` : coach;
        const team = evt.holderTeamName ? ` (${evt.holderTeamName})` : "";
        return `• **${evt.newDisplayValue}** by ${who}${team}`;
      });
      recordBookMarkdown = [recordBookMarkdown, "**New Marks This Week**", ...lines].filter(Boolean).join("\n");
    }
  } catch (error) {
    logError("Daily Drive failed to load pending Record Book marks", error);
  }

  let rumors: NewsletterRumorHighlight[] = [];
  try {
    const periodKey = `${leagueId}:${period.season}:${period.id}`;
    const rows = await getRumorMillStore().listRumorsForPeriod(getLeagueConfig().dynastyId, periodKey);
    rumors = rows
      .filter((r) => r.xpostStatus !== "skipped")
      .sort((a, b) => b.heatScore - a.heatScore)
      .slice(0, 5)
      .map((r) => ({
        headline: r.headline,
        text: r.rumorText,
        recruitName: r.recruitName,
        subjectTeamName: r.subjectTeamName,
        subjectCoachName: r.subjectCoachName,
        ...(r.rivalTeamName ? { rivalTeamName: r.rivalTeamName } : {}),
        heatScore: r.heatScore,
      }));
  } catch (error) {
    logError("Daily Drive failed to load Rumor Mill highlights", error);
  }
  const recruitingLeaderTeamKey = recruitingHighlights?.leader?.teamKey;

  // Approved memory channel check for PvP scores, coach history, and memories
  const guildId = options.guildId ?? getGuildId();
  const channelId = options.channelId;
  const approvedChannels = channelId ? approvedMemoryChannels(channelId) : [];
  const allowMemoryContext = Boolean(guildId && channelId && approvedChannels.length > 0);

  const [pvpScores, coachSeasons, memories] = allowMemoryContext
    ? await Promise.all([
        loadAllPvpScores(guildId!, channelId!).catch((error) => {
          logError("Daily Drive failed to load PvP scores", error);
          return [];
        }),
        loadCoachSeasons(guildId!, channelId!).catch((error) => {
          logError("Daily Drive failed to load coach history", error);
          return [];
        }),
        loadSharedMemories(guildId!, channelId!, period.season_text, []).catch((error) => {
          logError("Daily Drive failed to load shared memories", error);
          return [];
        }),
      ])
    : [[], [], []];

  const memoryContext = memories
    .slice(0, 5)
    .map((m) => (m.userText ? `${m.userText}: ${m.botText}` : m.botText))
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0);

  // Load head-to-head for upcoming human-vs-human slate games
  const slateLabelNorm = currentSlateLabel.trim().toLowerCase();
  const upcomingHumanGames = schedule.filter(
    (g) =>
      !g.played &&
      g.displayed_week.trim().toLowerCase() === slateLabelNorm &&
      g.home.user_id > 0 &&
      g.away.user_id > 0 &&
      g.home.user_name?.trim().toLowerCase() !== SYNC_ACCOUNT &&
      g.away.user_name?.trim().toLowerCase() !== SYNC_ACCOUNT,
  );

  const headToHead: Record<string, { homeWins: number; awayWins: number; ties: number }> = {};
  if (upcomingHumanGames.length > 0) {
    const h2hResults = await Promise.all(
      upcomingHumanGames.slice(0, 8).map(async (game) => {
        const res = await loadMatchupHeadToHead(
          api,
          period.season,
          game.home.team_key,
          game.away.team_key,
        );
        return { game, res };
      }),
    );
    for (const { game, res } of h2hResults) {
      if (res) {
        headToHead[`${game.away.team_key}-${game.home.team_key}`] = {
          homeWins: res.wins,
          awayWins: res.losses,
          ties: res.ties,
        };
      }
    }
  }

  let topTalentTeam: { teamName: string; ownerName?: string; lineupAverage: number } | undefined;
  const firstTalent = talent?.teams.find((t) => t.lineupAverage !== null);
  if (firstTalent && firstTalent.lineupAverage !== null) {
    const matchedMember = members.find((m) => m.team_key === firstTalent.teamKey);
    const byMember = buildCoachDisplayNameMap(snapshot.links);
    const byTeam = buildCoachDisplayNameByTeamKey(snapshot.links);
    topTalentTeam = {
      teamName: firstTalent.teamName,
      ownerName: matchedMember
        ? coachDisplayNameForMember(matchedMember, byMember, byTeam)
        : byTeam.get(firstTalent.teamKey) ?? firstTalent.ownerName,
      lineupAverage: firstTalent.lineupAverage,
    };
  }

  const slateWeekIndex = schedule.find(
    (g) => g.displayed_week.trim().toLowerCase() === currentSlateLabel.trim().toLowerCase(),
  )?.week;
  const gameOfTheWeekKey =
    typeof slateWeekIndex === "number"
      ? await import("@/lib/gameOfTheWeek/service")
          .then(({ getStoredGameOfTheWeekKey }) => getStoredGameOfTheWeekKey(period.season, slateWeekIndex))
          .catch(() => null)
      : null;

  const input: NewsletterPacketInput = {
    ...(gameOfTheWeekKey ? { gameOfTheWeekKey } : {}),
    leagueId,
    period,
    editionKind,
    generatedAt: new Date().toISOString(),
    currentSlateLabel,
    members,
    links: snapshot.links,
    schedule,
    ...(recapPeriod ? { recapPeriod } : {}),
    periodOfGame: eloPeriodOfGame,
    ...(awards ? { awards } : {}),
    ...(heisman ? { heisman } : {}),
    ...(elo ? { elo } : {}),
    ...(eloState?.games ? { eloGames: eloState.games } : {}),
    ...(recruitingMarkdown ? { recruitingMarkdown } : {}),
    ...(recordBookMarkdown ? { recordBookMarkdown } : {}),
    ...(rumors.length > 0 ? { rumors } : {}),
    ...(recruitingLeaderTeamKey !== undefined ? { recruitingLeaderTeamKey } : {}),
    ...(standings ? { standings } : {}),
    ...(talent ? { talent } : {}),
    ...(Object.keys(headToHead).length > 0 ? { headToHead } : {}),
    ...(pvpScores.length > 0 ? { pvpScores } : {}),
    ...(coachSeasons.length > 0 ? { coachSeasons } : {}),
    omissionHints,
  };

  return { input, memoryContext, topTalentTeam };
}

export async function buildEdition(
  input: NewsletterPacketInput,
  options?: { memoryContext?: string[] },
): Promise<{
  packet: NewsletterPacket;
  editorial: NewsletterEditorial;
  sections: Partial<Record<NewsletterSectionId, string>>;
  model: string;
}> {
  const packet = buildNewsletterPacket(input);
  const { editorial, model } = await generateNewsletterEditorial(packet, {
    memoryContext: options?.memoryContext,
  });
  const sections = renderNewsletterSections(packet, editorial);
  return { packet, editorial, sections, model };
}

const BANNED_OUTPUT: Array<[RegExp, string]> = [
  [/\s*[\u2014\u2013]\s*/g, ": "],
  [/\s*--\s*/g, ", "],
];

/** Strip dashes and the sync account from stored recap text. */
export function sanitizeDailyDriveText(value: string): string {
  let out = value;
  for (const [re, replacement] of BANNED_OUTPUT) out = out.replace(re, replacement);
  return out.replace(/\bpc-sync-01\b/gi, "the league");
}

function sanitizeEditorial(editorial: NewsletterEditorial): NewsletterEditorial {
  const sections: Partial<Record<NewsletterSectionId, string>> = {};
  for (const [key, value] of Object.entries(editorial.sections)) {
    if (typeof value === "string") sections[key as NewsletterSectionId] = sanitizeDailyDriveText(value);
  }
  return {
    headline: sanitizeDailyDriveText(editorial.headline),
    subhead: sanitizeDailyDriveText(editorial.subhead),
    sections,
    storylineCallouts: editorial.storylineCallouts.map(sanitizeDailyDriveText),
  };
}

function sanitizeSections(
  sections: Partial<Record<NewsletterSectionId, string>>,
): Partial<Record<NewsletterSectionId, string>> {
  const out: Partial<Record<NewsletterSectionId, string>> = {};
  for (const [key, value] of Object.entries(sections)) {
    if (typeof value === "string") out[key as NewsletterSectionId] = sanitizeDailyDriveText(value);
  }
  return out;
}

/**
 * Publishes The Daily Drive as a website edition. Nothing is posted to Discord:
 * members reach the edition from the site and the Daily Drive button on the week advance card.
 */
export async function publishNewsletterEdition(
  _client: Client | null,
  options: {
    trigger: "auto" | "admin";
    force?: boolean;
    snapshot?: DynastyStatusSnapshot;
    omitElo?: boolean;
    preloadedSchedule?: Game[];
    preloadedRecap?: EloPeriod;
    editionKind?: "weekly" | "season_preview";
  },
): Promise<NewsletterPublishResult> {
  let snapshot: DynastyStatusSnapshot;
  try {
    snapshot = options.snapshot ?? (await getDynastyStatusSnapshot());
  } catch (error) {
    logError("Daily Drive failed to load Dynasty API members snapshot", error);
    return { outcome: "failed", reason: "Could not load Dynasty API status." };
  }

  const period = snapshot.response.period;
  const key: NewsletterEditionKey = {
    leagueId: snapshot.response.league_id,
    season: period.season,
    periodId: period.id,
  };

  const store = getNewsletterEditionStore();
  const existing = await store.get(key);
  if (!options.force && existing?.status === "published") {
    return { outcome: "skipped", reason: "Edition already published.", edition: existing };
  }

  const token = await store.claim(key, period.season_text, options.trigger, Boolean(options.force));
  if (!token) {
    return { outcome: "skipped", reason: "Edition already published or currently generating." };
  }

  try {
    const { input, memoryContext } = await loadNewsletterInputs({
      snapshot,
      guildId: getGuildId(),
      omitElo: options.omitElo,
      preloadedSchedule: options.preloadedSchedule,
      preloadedRecap: options.preloadedRecap,
      editionKind: options.editionKind,
    });

    const built = await buildEdition(input, { memoryContext });
    const editorial = sanitizeEditorial(built.editorial);
    const sections = sanitizeSections(built.sections);

    await store.markPublished(key, token, {
      periodText: period.season_text,
      editionKind: built.packet.editionKind,
      ...(built.packet.recap
        ? {
            recap: {
              season: built.packet.recap.season,
              stage: built.packet.recap.stage,
              week: built.packet.recap.week,
              label: built.packet.recap.weekLabel,
            },
          }
        : {}),
      packet: built.packet,
      editorial,
      sections,
      model: built.model,
      headline: editorial.headline,
      channelId: "",
      messageId: "",
    });

    const saved = await store.get(key);
    logBot(
      `Daily Drive ${existing?.status === "published" ? "updated" : "published"} on the website for ${built.packet.editionLabel ?? period.season_text} (model: ${built.model}, omitted: ${built.packet.omitted.map((o) => o.section).join(", ") || "none"}).`,
    );

    return {
      outcome: existing?.status === "published" ? "updated" : "published",
      edition: saved,
      omitted: built.packet.omitted,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Unknown error";
    await store.release(key, token, message).catch((releaseError) => {
      logError("Failed to release Daily Drive edition claim", releaseError);
    });
    logError("Failed to publish Daily Drive edition", error);
    return { outcome: "failed", reason: "Failed to generate edition." };
  }
}


/**
 * Latest fully played league period, counting member games against CPU opponents too.
 * The Elo ledger only counts member vs member games, which leaves early weeks with no recap.
 */
export function latestCompletedLeaguePeriod(schedule: Game[]): EloPeriod | undefined {
  const periods = new Map<string, { period: EloPeriod; complete: boolean }>();
  for (const game of schedule) {
    if (game.kind === "cpu_vs_cpu") continue;
    const involvesSync = [game.home, game.away].some(
      (side) => side.user_name?.trim().toLowerCase() === SYNC_ACCOUNT,
    );
    if (involvesSync) continue;
    const period = eloPeriodOfGame(game);
    const key = `${period.season}:${period.stage}:${period.week}`;
    const existing = periods.get(key);
    periods.set(key, { period, complete: (existing?.complete ?? true) && game.played });
  }
  return [...periods.values()]
    .filter(({ complete }) => complete)
    .map(({ period }) => period)
    .sort(compareEloPeriods)
    .at(-1);
}

export async function processScheduledNewsletter(
  client: Client,
  snapshot: DynastyStatusSnapshot,
): Promise<void> {
  if (!isNewsletterAutoPostEnabled()) return;

  const leagueId = snapshot.response.league_id;
  const period = snapshot.response.period;
  const periodKey = `${leagueId}:${period.season}:${period.id}`;

  // Eligibility 2a: Skip preseason periods on auto-post
  if (isPreseasonPeriod(period)) {
    logPeriodSkipOnce(periodKey, `Daily Drive skipped: preseason (${period.season_text}).`);
    return;
  }

  // Fast exit if already published
  const existing = await getNewsletterEditionStore().get({
    leagueId,
    season: period.season,
    periodId: period.id,
  });
  if (existing?.status === "published") return;

  let schedule: Game[];
  try {
    const api = getDynastyApiClient();
    schedule = (await api.listSchedule({ season: period.season, user_games: true })).data;
  } catch (error) {
    logError("Daily Drive scheduled check failed to load schedule", error);
    return;
  }

  // Eligibility 2b: Require a completed recap period R in P's season
  const recap = latestCompletedLeaguePeriod(schedule);
  if (!recap || recap.season !== period.season) {
    logPeriodSkipOnce(
      periodKey,
      `Daily Drive skipped: no completed games yet for ${period.season_text}.`,
    );
    return;
  }

  const maxWaitPolls = getNewsletterMaxWaitPolls();
  const polls = waitPollsMap();
  const seenCount = (polls.get(periodKey) ?? 0) + 1;
  polls.set(periodKey, seenCount);

  // Eligibility 3: Every user_vs_cpu and user_vs_user game in R must be played (up to maxWaitPolls)
  const recapGames = schedule.filter((g) => {
    if (g.kind === "cpu_vs_cpu") return false;
    const p = eloPeriodOfGame(g);
    return p.season === recap.season && p.stage === recap.stage && p.week === recap.week;
  });
  const hasUnplayed = recapGames.some((g) => !g.played);
  if (hasUnplayed && seenCount < maxWaitPolls) {
    return;
  }

  // Eligibility 4: Elo caught up (latestWeek >= R), up to maxWaitPolls
  let eloCaughtUp = false;
  // When no head to head result has been rated yet, Elo has no week to catch up to.
  // Waiting would only delay the recap, so publish now and leave Elo movers out.
  let eloHasRatedWeek = true;
  try {
    const rankings = await getEloRankings(leagueId);
    eloHasRatedWeek = rankings === undefined ? true : Boolean(rankings.latestWeek);
    eloCaughtUp = Boolean(
      rankings?.latestWeek && compareEloPeriods(rankings.latestWeek, recap) >= 0,
    );
  } catch (error) {
    logError("Daily Drive scheduled check failed to check Elo rankings", error);
  }

  if (!eloCaughtUp && eloHasRatedWeek && seenCount < maxWaitPolls) {
    return;
  }

  await publishNewsletterEdition(client, {
    trigger: "auto",
    snapshot,
    omitElo: !eloCaughtUp,
    preloadedSchedule: schedule,
    preloadedRecap: recap,
  });
}
