import { DynastyClient } from "cfb27-dynasty";
import type { MembersResponse } from "cfb27-dynasty";
import { getDynastyApiKey } from "@/bot/config";
import { earlyAdvanceTime, isCompleteGameSchedule } from "@/bot/gameSchedule";
import { logWarn } from "@/bot/logger";
import { getReadyStore } from "@/bot/store/readyStore";
import { normalizeTeamName } from "@/bot/store/teamNaming";
import type { ReadyStatus, ReadySummary, ReadySummaryEntry } from "@/lib/types";

let apiClient: DynastyClient | undefined;
let apiClientKey: string | undefined;

function getClient(apiKey: string): DynastyClient {
  if (!apiClient || apiClientKey !== apiKey) {
    apiClient = new DynastyClient({ apiKey });
    apiClientKey = apiKey;
  }
  return apiClient;
}

function nameKey(name: string): string {
  return normalizeTeamName(name).toLocaleLowerCase("en-US");
}

function calculateApiStatusSummary(
  summary: ReadySummary,
  entries: ReadySummaryEntry[],
  response: MembersResponse,
): ReadySummary {
  const scheduleComplete = summary.isGameWeek && isCompleteGameSchedule(entries);
  const relevantEntries = summary.isGameWeek
    ? entries.filter((entry) => entry.gameAssignment !== "BYE")
    : entries;
  const readyCount = relevantEntries.filter((entry) => entry.status === "READY").length;
  const totalCount = relevantEntries.length;
  const requiredCount = scheduleComplete ? totalCount : summary.requiredCount;
  const earlyAdvanceAt = summary.isGameWeek
    ? earlyAdvanceTime(entries, summary.startedAt, summary.gameScheduleUpdatedAt)
    : undefined;
  const earlyMs = earlyAdvanceAt ? Date.parse(earlyAdvanceAt) : Number.NaN;
  const originalDeadline = summary.originalDeadline ?? summary.deadline;
  const deadlineMs = originalDeadline ? Date.parse(originalDeadline) : Number.NaN;
  const deadline =
    earlyAdvanceAt && (!Number.isFinite(deadlineMs) || earlyMs < deadlineMs)
      ? earlyAdvanceAt
      : originalDeadline;
  const capturedTimes = response.data
    .map((member) => Date.parse(member.captured_at))
    .filter(Number.isFinite);

  return {
    ...summary,
    entries,
    readyCount,
    totalCount,
    requiredCount,
    canAdvance: summary.isGameWeek
      ? scheduleComplete && readyCount === totalCount
      : totalCount > 0 && readyCount >= requiredCount,
    originalDeadline,
    deadline,
    earlyAdvanceAt,
    gameScheduleComplete: scheduleComplete,
    statusSource: "dynasty_api",
    statusPeriod: response.period.season_text,
    statusCapturedAt: capturedTimes.length
      ? new Date(Math.min(...capturedTimes)).toISOString()
      : undefined,
  };
}

/**
 * Apply the API's in-game readiness only when every API member maps to exactly
 * one configured team. A partial or ambiguous match falls back as a whole.
 */
export function applyDynastyMembers(
  summary: ReadySummary,
  response: MembersResponse,
): ReadySummary | undefined {
  if (response.data.length === 0 || response.data.length !== summary.entries.length) {
    return undefined;
  }

  const entriesByName = new Map<string, ReadySummaryEntry>();
  for (const entry of summary.entries) {
    const key = nameKey(entry.team.name);
    if (!key || entriesByName.has(key)) {
      return undefined;
    }
    entriesByName.set(key, entry);
  }

  const membersByName = new Map<string, MembersResponse["data"][number]>();
  for (const member of response.data) {
    const key = nameKey(member.team_name);
    if (!key || membersByName.has(key) || !entriesByName.has(key)) {
      return undefined;
    }
    membersByName.set(key, member);
  }

  const entries = summary.entries.map((entry) => {
    const member = membersByName.get(nameKey(entry.team.name));
    if (!member) {
      return entry;
    }
    const status: ReadyStatus = member.ready_to_advance ? "READY" : "NOT_READY";
    return {
      ...entry,
      team: { ...entry.team, readyStatus: status, updatedAt: member.captured_at },
      status,
      updatedAt: member.captured_at,
      updatedByDiscordUserId: undefined,
    };
  });

  return calculateApiStatusSummary(summary, entries, response);
}

/**
 * Prefer in-game member readiness for read-only status views. If the API is
 * unconfigured or unavailable, return the existing Discord-backed summary.
 */
export async function getDynastyReadySummary(): Promise<ReadySummary> {
  const summary = await getReadyStore().getReadySummary();
  const apiKey = getDynastyApiKey();
  if (!apiKey) {
    return {
      ...summary,
      statusSource: "discord",
      statusSourceNote: "Dynasty API key not configured",
    };
  }

  try {
    const response = await getClient(apiKey).listMembers();
    const apiSummary = applyDynastyMembers(summary, response);
    if (apiSummary) {
      return apiSummary;
    }

    logWarn("Dynasty API teams could not be matched to configured teams; using Discord readiness.");
    return {
      ...summary,
      statusSource: "discord",
      statusSourceNote: "API teams do not match configured teams",
    };
  } catch (error) {
    logWarn("Dynasty API status is unavailable; using Discord readiness.", error);
    return {
      ...summary,
      statusSource: "discord",
      statusSourceNote: "Dynasty API unavailable",
    };
  }
}
