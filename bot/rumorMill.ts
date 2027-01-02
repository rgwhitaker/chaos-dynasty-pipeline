import { withAiUsageScope } from "@/lib/ai/metering";
import { AttachmentBuilder, MessageFlags, type Client } from "discord.js";
import { fetchSendableTextChannel } from "@/bot/channels";
import { getAnnounceChannelId } from "@/bot/config";
import {
  buildCoachDisplayNameByTeamKey,
  buildCoachDisplayNameMap,
  coachDisplayNameForMember,
  isDynastySyncAccount,
} from "@/bot/dynastyMembers";
import { logBot, logError, logWarn } from "@/bot/logger";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import type { ScheduledDropRow } from "@/bot/store/scheduledDropStore";
import {
  buildRumorMillCardFallbackText,
  renderRumorMillCardPng,
  type RumorMillCardInput,
} from "@/bot/ui/rumorMillCard";
import {
  CFB_MEDIA_PERSONALITIES,
  getCommentaryPersonalityById,
} from "@/lib/commentary/personalities";
import type { WeekSyncGateRow } from "@/lib/pacing/syncGate";
import {
  RUMOR_MILL_HEADER_PILL,
  evaluateRecruitingRumorCandidates,
  generateRumorCopy,
  chooseRumorAngle,
  buildFallbackRumorHeadline,
  getRumorMillStore,
  routeRumorPersonality,
  type HumanCoachTarget,
  type PeriodRecruitingSnapshots,
  type RawPlayingStyleCategory,
  type RawProPotentialCategory,
  type RawRecruitSnapshotItem,
  type RawSchoolGradeCategory,
  type RecentRumorPhrase,
  type RumorAngle,
  type RumorMillStore,
} from "@/lib/rumorMill";
import { SEVERITY_HEAT_LABELS } from "@/lib/rumorMill/config";
import { decodeGzipPayload, type PeriodSnapshotRow } from "@/lib/season/archiveStore";
import { formatInGameWeekLabel, parsePeriodKey } from "@/lib/season/labels";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { siteUrl } from "@/lib/website/siteLinks";

function unwrapSnapshotData<T>(row: PeriodSnapshotRow | undefined): T[] {
  if (!row) return [];
  const raw =
    row.payloadEncoding === "gzip_base64" && row.payloadGzipBase64
      ? decodeGzipPayload<unknown>(row.payloadGzipBase64)
      : row.payloadJson;
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data)) {
    return (raw as { data: T[] }).data;
  }
  return [];
}

async function loadSnapshotsForPeriodFromSupabase(
  dynastyId: string,
  periodKey: string,
): Promise<PeriodSnapshotRow[]> {
  if (!hasSupabaseServiceCredentials()) return [];
  const client = getSupabaseServiceClient();
  const { data, error } = await client
    .from("dynasty_period_snapshots")
    .select("*")
    .eq("dynasty_id", dynastyId)
    .eq("period_key", periodKey)
    .in("endpoint", [
      "recruits",
      "school-grades",
      "school-grades-playing-style",
      "school-grades-pro-potential",
      "members",
      "standings",
    ]);

  if (error) throw error;
  return (data ?? []).map((raw: Record<string, unknown>) => ({
    id: Number(raw.id),
    dynastyId: String(raw.dynasty_id),
    leagueId: Number(raw.league_id),
    seasonYear: Number(raw.season_year),
    weekIndex: raw.week_index === null ? null : Number(raw.week_index),
    periodKey: String(raw.period_key),
    apiPeriodId: raw.api_period_id === null ? null : Number(raw.api_period_id),
    endpoint: String(raw.endpoint),
    scope: String(raw.scope),
    payloadEncoding: String(raw.payload_encoding) as "gzip_base64" | "json",
    payloadGzipBase64: raw.payload_gzip_base64 ? String(raw.payload_gzip_base64) : null,
    payloadJson: raw.payload_json ?? null,
    rawBytes: Number(raw.raw_bytes ?? 0),
    storedBytes: Number(raw.stored_bytes ?? 0),
    itemCount: Number(raw.item_count ?? 0),
    contentSha256: String(raw.content_sha256 ?? ""),
    capturedAt: String(raw.captured_at ?? ""),
  }));
}

async function findPriorPeriodKey(
  dynastyId: string,
  seasonYear: number,
  weekIndex: number,
  currentPeriodKey: string,
): Promise<string | null> {
  if (!hasSupabaseServiceCredentials()) return null;
  const client = getSupabaseServiceClient();
  const { data, error } = await client
    .from("dynasty_period_snapshots")
    .select("period_key, season_year, week_index")
    .eq("dynasty_id", dynastyId)
    .eq("endpoint", "recruits")
    .neq("period_key", currentPeriodKey)
    .order("season_year", { ascending: false })
    .order("week_index", { ascending: false })
    .limit(5);

  if (error || !data) return null;
  for (const row of data as Array<{ period_key: string; season_year: number; week_index: number | null }>) {
    if (
      row.season_year < seasonYear ||
      (row.season_year === seasonYear && (row.week_index ?? -1) < weekIndex)
    ) {
      return row.period_key;
    }
  }
  return null;
}

function buildRecruitingSnapshotsFromRows(
  rows: readonly PeriodSnapshotRow[],
): {
  snapshots: PeriodRecruitingSnapshots;
  members: Array<{ user_id: number; user_name: string; team_key?: number; team_name?: string }>;
} {
  const byEndpoint = new Map<string, PeriodSnapshotRow>();
  for (const r of rows) {
    byEndpoint.set(r.endpoint, r);
  }

  const standings = unwrapSnapshotData<{ team_name?: string; name?: string; conference?: string }>(
    byEndpoint.get("standings"),
  );
  const conferenceByTeamName = new Map<string, string>();
  for (const st of standings) {
    const tName = String(st.team_name ?? st.name ?? "").trim().toLowerCase();
    const conf = String(st.conference ?? "").trim();
    if (tName && conf) conferenceByTeamName.set(tName, conf);
  }

  return {
    snapshots: {
      recruits: unwrapSnapshotData<RawRecruitSnapshotItem>(byEndpoint.get("recruits")),
      schoolGrades: unwrapSnapshotData<RawSchoolGradeCategory>(byEndpoint.get("school-grades")),
      playingStyleGrades: unwrapSnapshotData<RawPlayingStyleCategory>(
        byEndpoint.get("school-grades-playing-style"),
      ),
      proPotentialGrades: unwrapSnapshotData<RawProPotentialCategory>(
        byEndpoint.get("school-grades-pro-potential"),
      ),
      conferenceByTeamName,
    },
    members: unwrapSnapshotData(byEndpoint.get("members")),
  };
}

export async function generateRumorMillForPeriod(input: {
  dynastyId: string;
  leagueId: number;
  seasonYear: number;
  weekIndex: number;
  periodKey: string;
  store?: RumorMillStore;
  useLlm?: boolean;
}): Promise<{ generated: number; inserted: number; excludedCount: number }> {
  const store = input.store ?? getRumorMillStore();
  const currentRows = await loadSnapshotsForPeriodFromSupabase(input.dynastyId, input.periodKey);
  if (currentRows.length === 0) {
    logWarn(`Rumor Mill (${input.periodKey}): no period snapshots available yet.`);
    return { generated: 0, inserted: 0, excludedCount: 0 };
  }

  const { snapshots: current, members } = buildRecruitingSnapshotsFromRows(currentRows);
  if (current.recruits.length === 0) {
    logWarn(`Rumor Mill (${input.periodKey}): recruits snapshot is empty.`);
    return { generated: 0, inserted: 0, excludedCount: 0 };
  }

  const links = await getDynastyMemberLinkStore().listForLeague(input.leagueId).catch(() => []);
  const nameByMember = buildCoachDisplayNameMap(links);
  const nameByTeam = buildCoachDisplayNameByTeamKey(links);

  const humanCoaches: HumanCoachTarget[] = [];
  for (const m of members) {
    if (isDynastySyncAccount(m)) continue;
    if (!m.team_key || !m.team_name) continue;
    const coachName = coachDisplayNameForMember(
      { user_id: m.user_id, team_key: m.team_key, user_name: m.user_name },
      nameByMember,
      nameByTeam,
    );
    humanCoaches.push({
      teamKey: Number(m.team_key),
      teamName: String(m.team_name),
      coachName,
      memberUserId: Number(m.user_id),
      userName: String(m.user_name),
      conference: current.conferenceByTeamName?.get(String(m.team_name).trim().toLowerCase()) ?? null,
    });
  }

  let previous: PeriodRecruitingSnapshots | null = null;
  const priorKey = await findPriorPeriodKey(
    input.dynastyId,
    input.seasonYear,
    input.weekIndex,
    input.periodKey,
  );
  if (priorKey) {
    const priorRows = await loadSnapshotsForPeriodFromSupabase(input.dynastyId, priorKey);
    if (priorRows.length > 0) {
      previous = buildRecruitingSnapshotsFromRows(priorRows).snapshots;
    }
  }

  const evaluation = evaluateRecruitingRumorCandidates({
    humanCoaches,
    current,
    previous,
  });

  const weekLabel = formatInGameWeekLabel(input.weekIndex);
  const usedPersonas = new Set<string>();
  const usedAngles: RumorAngle[] = [];
  const rowsToInsert = [];

  // Recent phrases memory: earlier rumors (this period first) so new copy avoids their openers and scripts.
  const recentPhrases: RecentRumorPhrase[] = [];
  try {
    const recentRows = await store.listRecentRumors(input.dynastyId, 24);
    for (const row of recentRows) {
      recentPhrases.push({
        text: row.rumorText,
        entities: {
          recruitName: row.recruitName,
          subjectTeamName: row.subjectTeamName,
          subjectCoachName: row.subjectCoachName,
          rivalTeamName: row.rivalTeamName,
        },
      });
    }
  } catch (error) {
    logWarn("Rumor Mill (" + input.periodKey + "): could not load recent rumors for variety check", error);
  }
  let fallbackCount = 0;
  const recentHeadlines: string[] = [];

  for (const cand of evaluation.selected) {
    const personality = routeRumorPersonality({
      categoryKey: cand.categoryKey,
      severityTier: cand.severityTier,
      seed: input.periodKey + ":" + cand.dedupeKey,
      usedIds: usedPersonas,
    });
    usedPersonas.add(personality.id);

    const angle = chooseRumorAngle(cand, usedAngles);
    usedAngles.push(angle);

    const generated = await withAiUsageScope(
      { periodKey: input.periodKey, dynastyId: input.dynastyId },
      () => generateRumorCopy(cand, personality, {
      useLlm: input.useLlm,
      recent: recentPhrases,
      angle,
      log: (message) => logWarn(message),
      }),
    );
    const { rumorText, usedFallback } = generated;
    const headline = buildFallbackRumorHeadline(cand, { angle, recentHeadlines });
    recentHeadlines.push(headline);
    if (usedFallback) fallbackCount += 1;
    recentPhrases.unshift({
      text: rumorText,
      entities: {
        recruitName: cand.recruitName,
        subjectTeamName: cand.subjectTeamName,
        subjectCoachName: cand.subjectCoachName,
        rivalTeamName: cand.rivalTeamName,
      },
    });

    rowsToInsert.push({
      dynastyId: input.dynastyId,
      leagueId: input.leagueId,
      seasonYear: input.seasonYear,
      weekIndex: input.weekIndex,
      periodKey: input.periodKey,
      weekLabel,
      dedupeKey: cand.dedupeKey,
      recruitKey: cand.recruitKey,
      recruitName: cand.recruitName,
      recruitPosition: cand.recruitPosition,
      recruitStars: cand.recruitStars,
      recruitStage: cand.recruitStage,
      subjectTeamKey: cand.subjectTeamKey,
      subjectTeamName: cand.subjectTeamName,
      subjectCoachName: cand.subjectCoachName,
      rivalTeamName: cand.rivalTeamName,
      categoryKey: cand.categoryKey,
      severityTier: cand.severityTier,
      heatScore: cand.heatScore,
      headline,
      rumorText,
      personaId: personality.id,
      signalsJson: cand.signals,
    });
  }

  const inserted = await store.upsertRumors(rowsToInsert);
  logBot(
    `Rumor Mill (${input.periodKey}): generated=${rowsToInsert.length}, inserted=${inserted}, excluded=${evaluation.excluded.length}, templateFallback=${fallbackCount}`,
  );
  return {
    generated: rowsToInsert.length,
    inserted,
    excludedCount: evaluation.excluded.length,
  };
}

export async function generateRumorMillForGate(
  _client: Client,
  gate: WeekSyncGateRow,
): Promise<void> {
  const parsed = parsePeriodKey(gate.periodKey);
  if (!parsed) return;
  try {
    await generateRumorMillForPeriod({
      dynastyId: gate.dynastyId,
      leagueId: parsed.leagueId,
      seasonYear: gate.seasonYear,
      weekIndex: gate.weekIndex,
      periodKey: gate.periodKey,
    });
  } catch (error) {
    logError(`Rumor Mill generation failed for ${gate.periodKey}`, error);
  }
}

function formatEtTimestamp(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

export function buildRumorMillTeaser(personalityDisplayName: string): string {
  return (
    "New recruiting buzz from " +
    personalityDisplayName +
    " in the Chaos Rumor Mill: <" +
    siteUrl("/rumor-mill") +
    ">"
  );
}

export async function deliverOneRumorMillXpostDrop(
  client: Client,
  drop: ScheduledDropRow,
  store: RumorMillStore = getRumorMillStore(),
): Promise<{ posted: boolean; channelId?: string; messageId?: string; reason?: string }> {
  const alreadyPosted = await store.countPostedForWeek(
    drop.dynastyId,
    drop.seasonYear,
    drop.weekIndex,
  );
  if (alreadyPosted >= 1) {
    return { posted: false, reason: "cap" };
  }

  const candidate = await store.getTopPendingForPeriod(drop.dynastyId, drop.periodKey);
  if (!candidate) {
    return { posted: false, reason: "no_pending_rumor" };
  }

  const channelId = getAnnounceChannelId();
  if (!channelId) {
    return { posted: false, reason: "no_announce_channel" };
  }

  const channel = await fetchSendableTextChannel(client, channelId);
  if (!channel) {
    return { posted: false, reason: "channel_unavailable" };
  }

  const lookedUp = getCommentaryPersonalityById(candidate.personaId);
  const personality =
    lookedUp && lookedUp.group === "cfb_media"
      ? lookedUp
      : (getCommentaryPersonalityById("pete_thamel") ?? CFB_MEDIA_PERSONALITIES[0]);

  const cardInput: RumorMillCardInput = {
    personality,
    headerPill: RUMOR_MILL_HEADER_PILL,
    timestampLabel: formatEtTimestamp(new Date()),
    copyText: candidate.rumorText,
    recruitLine:
      candidate.recruitStars + "-star " + candidate.recruitPosition + " " + candidate.recruitName,
    subjectTeamName: candidate.subjectTeamName,
    subjectCoachName: candidate.subjectCoachName,
    weekLabel: candidate.weekLabel,
    heatLabel: SEVERITY_HEAT_LABELS[candidate.severityTier] ?? "Recruiting Buzz",
    seed: candidate.id,
    typeTag: "RUMOR",
  };

  let sentMessageId: string | undefined;
  try {
    const png = await renderRumorMillCardPng(cardInput);
    const attachment = new AttachmentBuilder(png, { name: "chaos-rumor-mill.png" });
    const sent = await channel.send({
      content: buildRumorMillTeaser(personality.displayName),
      files: [attachment],
      allowedMentions: { parse: [] },
      flags: MessageFlags.SuppressEmbeds,
    });
    sentMessageId = sent.id;
  } catch (error) {
    logError("Failed to render Rumor Mill commentary card PNG; falling back to text", error);
    const sent = await channel.send({
      content:
        buildRumorMillTeaser(personality.displayName) +
        "\n\n" +
        buildRumorMillCardFallbackText(cardInput),
      allowedMentions: { parse: [] },
      flags: MessageFlags.SuppressEmbeds,
    });
    sentMessageId = sent.id;
  }

  if (sentMessageId) {
    await store.markRumorPosted({
      id: candidate.id,
      channelId,
      messageId: sentMessageId,
    });
    logBot(
      `Posted Rumor Mill X-post for ${candidate.recruitName} (${candidate.subjectTeamName}) in #lobby.`,
    );
    return { posted: true, channelId, messageId: sentMessageId };
  }

  return { posted: false, reason: "send_failed" };
}
