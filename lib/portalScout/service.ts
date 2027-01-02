import { withAiUsageScope } from "@/lib/ai/metering";
import { createHash } from "node:crypto";
import { readFullRoster, type FullRosterClient } from "@/lib/season/fullRosterCache";
import { cachedDisplayRead } from "@/lib/cache/displayCache";
import { getLeagueConfig } from "@/bot/config";
import {
  buildCoachDisplayNameByTeamKey,
  isDynastySyncAccount,
} from "@/bot/dynastyMembers";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import type {
  PeriodRecruitingSnapshots,
  RawPlayingStyleCategory,
  RawProPotentialCategory,
  RawRecruitSnapshotItem,
  RawSchoolGradeCategory,
} from "@/lib/rumorMill/types";
import { decodeGzipPayload, type PeriodSnapshotRow } from "@/lib/season/archiveStore";
import {
  FULL_ROSTER_ENDPOINT,
  FULL_ROSTER_SCOPE,
} from "@/lib/season/fullRosterStorage";
import { formatInGameWeekLabel } from "@/lib/season/labels";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import {
  enforceAndRecordDailyAiCap,
  getAiUsageLedger,
  resolvePortalScoutDailyAiCap,
  type AiUsageLedger,
} from "@/lib/ai/usageLedger";
import { runPortalAiScout } from "./aiScout";
import { evaluateDealbreakerCompatibility } from "./compatibility";
import { buildDemoPortalProspects } from "./demoData";
import { buildSimulatedPortalProspects } from "./simulatedPortal";
import {
  analyzeRosterNeeds,
  computeExpectedNil,
  computePortalFit,
  evaluateNilBudgetFit,
  filterAndSortProspects,
  parseClassYearAndEligibility,
  toPositionGroup,
  upsideWeightToMode,
  type SimpleRosterPlayer,
} from "./fitScoring";
import {
  buildRosterLookupIndex,
  matchTransferToRoster,
  type RawFullRosterPlayer,
  type RosterLookupIndex,
} from "./rosterMatcher";
import { getPortalScoutStore } from "./store";
import type {
  PortalCoachSummary,
  PortalDataSourceMode,
  PortalDemoKind,
  PortalFitResult,
  PortalProspect,
  PortalScoutAiResult,
  PortalScoutBoardPayload,
  PortalScoutFilters,
  PortalScoutMode,
} from "./types";


interface RawRecruitExtended extends Omit<RawRecruitSnapshotItem, "school" | "transfer_from"> {
  position_rank?: number | null;
  state_rank?: number | null;
  height?: number | null;
  weight?: number | null;
  class?: string | null;
  dev_trait?: string | null;
  desired_nil?: number | null;
  overall?: number | null;
  transfer_from?:
    | string
    | { name?: string; rank?: number | null; user_team?: boolean }
    | null;
  school?: string | { team_id?: number; name?: string } | null;
}

interface RawMemberSnapshotRow {
  user_id?: number;
  user_name?: string;
  team_key?: number;
  team_name?: string;
  is_cpu?: boolean;
}

interface RawStandingSnapshotRow {
  team_key?: number;
  name?: string;
  conference?: string;
}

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

async function loadLatestPeriodSnapshots(dynastyId: string): Promise<{
  periodKey: string;
  seasonYear: number;
  weekLabel: string;
  rows: PeriodSnapshotRow[];
}> {
  if (!hasSupabaseServiceCredentials()) {
    return {
      periodKey: "2026:wk1",
      seasonYear: 2026,
      weekLabel: "Week 1",
      rows: [],
    };
  }

  const client = getSupabaseServiceClient();
  const { data: latestMeta } = await client
    .from("dynasty_period_snapshots")
    .select("period_key, season_year, week_index")
    .eq("dynasty_id", dynastyId)
    .in("endpoint", ["recruits-transfers", "recruits"])
    .order("season_year", { ascending: false })
    .order("week_index", { ascending: false })
    .limit(1);

  const meta = Array.isArray(latestMeta) ? latestMeta[0] : null;
  if (!meta?.period_key) {
    return {
      periodKey: "2026:wk1",
      seasonYear: 2026,
      weekLabel: "Week 1",
      rows: [],
    };
  }

  const periodKey = String(meta.period_key);
  const seasonYear = Number(meta.season_year ?? 2026);
  const weekIdx = typeof meta.week_index === "number" ? meta.week_index : null;
  const weekLabel = weekIdx !== null ? formatInGameWeekLabel(weekIdx) : "Current Period";

  const endpoints = [
    "recruits-transfers",
    "recruits",
    "school-grades",
    "school-grades-playing-style",
    "school-grades-pro-potential",
    "members",
    "standings",
  ];
  const { data: metadata, error: metadataError } = await client
    .from("dynasty_period_snapshots")
    .select("id, content_sha256, captured_at")
    .eq("dynasty_id", dynastyId)
    .eq("period_key", periodKey)
    .in("endpoint", endpoints);

  const loadRows = async () => {
    const { data: rowsData, error } = await client
      .from("dynasty_period_snapshots")
      .select("*")
      .eq("dynasty_id", dynastyId)
      .eq("period_key", periodKey)
      .in("endpoint", endpoints);
    if (error) throw new Error("Portal Scout snapshots could not be loaded.");
    const rows: PeriodSnapshotRow[] = (rowsData ?? []).map((raw: Record<string, unknown>) => ({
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


    return rows;
  };

  let rows: PeriodSnapshotRow[];
  try {
    if (metadataError) throw new Error("Portal Scout snapshot metadata could not be loaded.");
    const signature = ((metadata ?? []) as Array<Record<string, unknown>>)
      .map((m) => [String(m.id), String(m.content_sha256 ?? ""), String(m.captured_at ?? "")])
      .sort((x, y) => x[0].localeCompare(y[0]));
    rows = await cachedDisplayRead("portalSnapshots", { dynastyId, periodKey, signature }, loadRows);
  } catch {
    rows = [];
  }

  return { periodKey, seasonYear, weekLabel, rows };
}

async function loadLatestFullRosterSnapshot(dynastyId: string): Promise<{
  players: RawFullRosterPlayer[];
  periodKey: string | null;
  weekIndex?: number | null;
}> {
  if (!hasSupabaseServiceCredentials()) {
    return { players: [], periodKey: null };
  }

  try {
    const client = getSupabaseServiceClient();
    const { data: idxRow } = await client
      .from("dynasty_period_storage_objects")
      .select("storage_bucket, storage_path, period_key, week_index, content_sha256")
      .eq("dynasty_id", dynastyId)
      .eq("endpoint", FULL_ROSTER_ENDPOINT)
      .eq("scope", FULL_ROSTER_SCOPE)
      .order("season_year", { ascending: false })
      .order("week_index", { ascending: false, nullsFirst: false })
      .order("captured_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!idxRow?.storage_bucket || !idxRow?.storage_path) {
      return { players: [], periodKey: null };
    }

    const storagePath = String(idxRow.storage_path);
    const periodKey = idxRow.period_key ? String(idxRow.period_key) : null;
    const weekIndex = idxRow.week_index === null || idxRow.week_index === undefined ? null : Number(idxRow.week_index);

    const players = await readFullRoster<RawFullRosterPlayer>(client as unknown as FullRosterClient, {
      bucket: String(idxRow.storage_bucket),
      path: storagePath,
      periodKey,
      sha256: idxRow.content_sha256 ? String(idxRow.content_sha256) : null,
    });
    if (!players) {
      return { players: [], periodKey };
    }

    return { players, periodKey, weekIndex };
  } catch {
    return { players: [], periodKey: null };
  }
}

function normalizeRawRecruit(
  raw: RawRecruitExtended,
  memberByTeamKey: ReadonlyMap<number, { teamKey: number; teamName: string; coachName: string }>,
  memberByTeamName: ReadonlyMap<string, { teamKey: number; teamName: string; coachName: string }>,
  rosterIndex: RosterLookupIndex | null,
  rosterPeriodLabel: string | null,
): PortalProspect {
  const firstName = String(raw.first_name ?? "").trim();
  const lastName = String(raw.last_name ?? "").trim();
  const name =
    firstName && lastName ? `${firstName} ${lastName}` : String(raw.name ?? "Unknown").trim();
  const position = String(raw.position ?? "ATH").trim().toUpperCase();
  const positionGroup = toPositionGroup(position);
  const archetype = String(raw.archetype ?? "").trim();
  const stars = Math.max(0, Math.min(5, Number(raw.stars ?? 0)));
  const transfer = raw.transfer === true;

  let transferFrom: string | null = null;
  let transferFromRank: number | null = null;
  let transferFromUserTeam = false;
  if (typeof raw.transfer_from === "string") {
    transferFrom = raw.transfer_from.trim() || null;
  } else if (raw.transfer_from && typeof raw.transfer_from === "object") {
    transferFrom = raw.transfer_from.name ? String(raw.transfer_from.name).trim() : null;
    transferFromRank =
      typeof raw.transfer_from.rank === "number" ? raw.transfer_from.rank : null;
    transferFromUserTeam = raw.transfer_from.user_team === true;
  }

  let committedSchool: string | null = null;
  if (typeof raw.school === "string") {
    committedSchool = raw.school.trim() || null;
  } else if (raw.school && typeof raw.school === "object" && raw.school.name) {
    committedSchool = String(raw.school.name).trim() || null;
  }

  const classLabel = String(raw.class ?? (transfer ? "TR (SO)" : "HS")).trim();
  const { classYear, yearsOfEligibility } = parseClassYearAndEligibility(classLabel);

  const rosterMatch =
    transfer && rosterIndex
      ? matchTransferToRoster(rosterIndex, { name, transferFrom, position })
      : null;

  const overall =
    typeof raw.overall === "number" && Number.isFinite(raw.overall)
      ? Math.round(raw.overall)
      : (rosterMatch?.overall ?? null);
  const devTrait = raw.dev_trait
    ? String(raw.dev_trait).trim()
    : (rosterMatch?.devTrait ?? null);
  const ratings = rosterMatch?.ratings ?? {};
  const abilities = rosterMatch?.abilities ?? [];
  const skillCapHeadroom = rosterMatch?.skillCapHeadroom ?? null;

  const desiredNil =
    typeof raw.desired_nil === "number" && Number.isFinite(raw.desired_nil)
      ? Math.max(0, Math.round(raw.desired_nil))
      : 0;
  const expectedNil = computeExpectedNil({
    stars,
    overall,
    positionGroup,
    classYear,
    transfer,
  });
  const nilEval = evaluateNilBudgetFit(desiredNil, expectedNil);

  const topSchools = (Array.isArray(raw.top_schools) ? raw.top_schools : []).map((ts) => {
    const tk =
      typeof ts.team_key === "number"
        ? ts.team_key
        : typeof ts.team_id === "number"
          ? ts.team_id
          : null;
    const tName = String(ts.name ?? "").trim();
    const member =
      (tk !== null ? memberByTeamKey.get(tk) : undefined) ??
      (tName ? memberByTeamName.get(tName.toLowerCase()) : undefined);

    return {
      teamKey: member?.teamKey ?? tk,
      name: member?.teamName ?? tName,
      influence: typeof ts.influence === "number" ? Math.round(ts.influence) : 0,
      influenceThisWeek:
        typeof ts.influence_this_week === "number" ? Math.round(ts.influence_this_week) : 0,
      isMemberSchool: Boolean(member),
      memberCoachName: member?.coachName ?? null,
    };
  });

  const memberSchoolsInRace = topSchools
    .map((ts, idx) => ({ ts, idx }))
    .filter(({ ts }) => ts.isMemberSchool && ts.teamKey !== null && ts.memberCoachName)
    .map(({ ts, idx }) => ({
      teamKey: ts.teamKey!,
      teamName: ts.name,
      coachName: ts.memberCoachName!,
      rankInRace: idx + 1,
      influence: ts.influence,
    }));

  return {
    prospectKey: Number(raw.prospect_key ?? 0),
    name,
    firstName,
    lastName,
    position,
    positionGroup,
    archetype,
    stars,
    nationalRank: typeof raw.national_rank === "number" ? raw.national_rank : null,
    positionRank: typeof raw.position_rank === "number" ? raw.position_rank : null,
    stateRank: typeof raw.state_rank === "number" ? raw.state_rank : null,
    hometown: String(raw.hometown ?? "").trim(),
    state: String(raw.state ?? "").trim(),
    height: typeof raw.height === "number" ? raw.height : null,
    weight: typeof raw.weight === "number" ? raw.weight : null,
    classLabel,
    classYear,
    yearsOfEligibility,
    stage: String(raw.stage ?? "Open").trim(),
    committed: raw.committed === true,
    signed: raw.signed === true,
    committedSchool,
    devTrait,
    overall,
    ratings,
    abilities,
    skillCapHeadroom,
    rosterMatched: Boolean(rosterMatch),
    rosterMatchSeasonNote: rosterMatch
      ? `Matched from ${rosterPeriodLabel ?? "weekly"} roster snapshot`
      : null,
    desiredNil,
    expectedNil,
    nilBudgetFit: nilEval.tier,
    nilBudgetFitLabel: nilEval.label,
    dealbreaker: String(raw.dealbreaker ?? "").trim(),
    topSchools,
    transfer,
    transferFrom,
    transferFromRank,
    transferFromUserTeam,
    memberSchoolsInRace,
  };
}

export function hashFiltersForCache(input: {
  position?: string;
  archetype?: string;
  minStars?: number;
  classYear?: string;
  devTrait?: string;
  leaderboard?: string;
}): string {
  const canonical = JSON.stringify({
    position: input.position ?? "ALL",
    archetype: input.archetype ?? "ALL",
    minStars: input.minStars ?? 0,
    classYear: input.classYear ?? "ALL",
    devTrait: input.devTrait ?? "ALL",
    leaderboard: input.leaderboard ?? "all",
  });
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

function aiCacheHashForDemo(
  filtersHash: string,
  demoKind: PortalDemoKind | undefined,
  prospects: readonly PortalProspect[],
): string {
  if (demoKind !== "simulated_real") return filtersHash;
  return createHash("sha256")
    .update(JSON.stringify({ kind: demoKind, filtersHash, prospects: prospects.map((p) => [p.prospectKey, p.name, p.overall, p.transferFrom]) }))
    .digest("hex")
    .slice(0, 16);
}

export function selectPortalDemoProspects(input: {
  players: readonly RawFullRosterPlayer[];
  memberByTeamName: ReadonlyMap<string, { teamKey: number; teamName: string; coachName: string }>;
  teamNameByKey: ReadonlyMap<number, string>;
  periodKey: string;
  periodLabel?: string;
}): { prospects: PortalProspect[]; demoKind: PortalDemoKind } {
  if (input.players.length > 0) {
    return { prospects: buildSimulatedPortalProspects(input), demoKind: "simulated_real" };
  }
  return { prospects: buildDemoPortalProspects(input.memberByTeamName), demoKind: "sample" };
}

export interface LoadPortalScoutBoardInput {
  requestedSource?: string | null;
  upsideWeight?: number;
  viewer: {
    signedIn: boolean;
    isMemberCoach: boolean;
    coach: {
      discordUserId: string;
      teamKey: number;
      displayName: string;
      teamName: string;
      teamSlug: string | null;
      logoSlug: string | null;
    } | null;
  };
}

export async function loadPortalScoutBoard(
  input: LoadPortalScoutBoardInput,
): Promise<PortalScoutBoardPayload> {
  const leagueConfig = getLeagueConfig();
  const dynastyId = leagueConfig.dynastyId;
  const upsideWeight = Math.max(0, Math.min(100, Math.round(input.upsideWeight ?? 50)));
  const mode: PortalScoutMode = upsideWeightToMode(upsideWeight);

  const [snapshotBundle, fullRosterBundle] = await Promise.all([
    loadLatestPeriodSnapshots(dynastyId),
    loadLatestFullRosterSnapshot(dynastyId),
  ]);

  const byEndpoint = new Map<string, PeriodSnapshotRow>();
  for (const row of snapshotBundle.rows) {
    byEndpoint.set(row.endpoint, row);
  }

  let rawTransfers = unwrapSnapshotData<RawRecruitExtended>(byEndpoint.get("recruits-transfers"));
  let rawHsRecruits = unwrapSnapshotData<RawRecruitExtended>(byEndpoint.get("recruits"));
  let rawMembers = unwrapSnapshotData<RawMemberSnapshotRow>(byEndpoint.get("members"));
  const rawStandings = unwrapSnapshotData<RawStandingSnapshotRow>(byEndpoint.get("standings"));
  const schoolGrades = unwrapSnapshotData<RawSchoolGradeCategory>(byEndpoint.get("school-grades"));
  const playingStyleGrades = unwrapSnapshotData<RawPlayingStyleCategory>(
    byEndpoint.get("school-grades-playing-style"),
  );
  const proPotentialGrades = unwrapSnapshotData<RawProPotentialCategory>(
    byEndpoint.get("school-grades-pro-potential"),
  );

  /* Live API fallback if snapshots are not yet populated. */
  if (rawTransfers.length === 0 && rawHsRecruits.length === 0) {
    try {
      const api = getDynastyApiClient();
      const [trRes, hsRes] = await Promise.all([
        api.listRecruits({ type: "transfers" }).catch(() => null),
        api.listRecruits({ type: "recruits" }).catch(() => null),
      ]);
      if (trRes?.data) rawTransfers = trRes.data as unknown as RawRecruitExtended[];
      if (hsRes?.data) rawHsRecruits = hsRes.data as unknown as RawRecruitExtended[];
    } catch {
      /* Ignore API fallback failures and allow Demo Mode. */
    }
  }

  let leagueId = snapshotBundle.rows[0]?.leagueId ?? 0;
  if (rawMembers.length === 0) {
    try {
      const membersRes = await getDynastyApiClient().listMembers();
      leagueId = membersRes.league_id;
      rawMembers = membersRes.data as unknown as RawMemberSnapshotRow[];
    } catch {
      /* Keep empty if API unavailable. */
    }
  }

  const memberLinks =
    leagueId > 0
      ? await getDynastyMemberLinkStore()
          .listForLeague(leagueId)
          .catch(() => [])
      : [];
  const displayNameByTeamKey = buildCoachDisplayNameByTeamKey(memberLinks);

  const memberByTeamKey = new Map<
    number,
    { teamKey: number; teamName: string; coachName: string }
  >();
  const memberByTeamName = new Map<
    string,
    { teamKey: number; teamName: string; coachName: string }
  >();

  for (const m of rawMembers) {
    const tk = Number(m.team_key ?? 0);
    const tName = String(m.team_name ?? "").trim();
    const uName = String(m.user_name ?? "").trim();
    if (!tk || !tName) continue;
    if (isDynastySyncAccount({ user_name: uName })) continue;
    if (m.is_cpu === true) continue;
    const coachName = displayNameByTeamKey.get(tk) ?? uName;
    const entry = { teamKey: tk, teamName: tName, coachName };
    memberByTeamKey.set(tk, entry);
    memberByTeamName.set(tName.toLowerCase(), entry);
  }

  const conferenceByTeamName = new Map<string, string>();
  const teamNameByKey = new Map<number, string>();
  for (const s of rawStandings) {
    if (s.name && s.conference) {
      conferenceByTeamName.set(s.name.trim().toLowerCase(), s.conference.trim());
    }
    if (typeof s.team_key === "number" && s.name) {
      teamNameByKey.set(s.team_key, s.name.trim());
    }
  }

  const portalOpen = rawTransfers.length > 0;
  const availableModes: PortalDataSourceMode[] = portalOpen
    ? ["portal", "hs_fallback", "demo"]
    : rawHsRecruits.length > 0
      ? ["demo", "hs_fallback"]
      : ["demo"];

  let sourceMode: PortalDataSourceMode;
  if (
    input.requestedSource === "portal" &&
    portalOpen
  ) {
    sourceMode = "portal";
  } else if (
    input.requestedSource === "hs_fallback" &&
    rawHsRecruits.length > 0
  ) {
    sourceMode = "hs_fallback";
  } else if (input.requestedSource === "demo") {
    sourceMode = "demo";
  } else {
    sourceMode = portalOpen ? "portal" : "demo";
  }

  const rosterIndex =
    fullRosterBundle.players.length > 0
      ? buildRosterLookupIndex(fullRosterBundle.players, teamNameByKey)
      : null;

  const rosterPeriodLabel = fullRosterBundle.periodKey;

  let prospects: PortalProspect[];
  let demoKind: PortalDemoKind | undefined;
  let demoPeriodLabel: string | undefined;
  if (sourceMode === "portal") {
    prospects = rawTransfers.map((r) =>
      normalizeRawRecruit(
        { ...r, transfer: true },
        memberByTeamKey,
        memberByTeamName,
        rosterIndex,
        rosterPeriodLabel,
      ),
    );
  } else if (sourceMode === "hs_fallback") {
    prospects = rawHsRecruits.map((r) =>
      normalizeRawRecruit(
        r,
        memberByTeamKey,
        memberByTeamName,
        null,
        null,
      ),
    );
  } else {
    if (fullRosterBundle.players.length > 0) {
      demoPeriodLabel =
        typeof fullRosterBundle.weekIndex === "number"
          ? formatInGameWeekLabel(fullRosterBundle.weekIndex)
          : fullRosterBundle.periodKey ?? undefined;
    }
    const demo = selectPortalDemoProspects({
      players: fullRosterBundle.players,
      memberByTeamName,
      teamNameByKey,
      periodKey: fullRosterBundle.periodKey || snapshotBundle.periodKey,
      periodLabel: demoPeriodLabel,
    });
    prospects = demo.prospects;
    demoKind = demo.demoKind;
  }

  const rosterMatchCount = prospects.filter((p) => p.rosterMatched).length;

  const recruitingSnapshots: PeriodRecruitingSnapshots = {
    recruits: (rawTransfers.length > 0 ? rawTransfers : rawHsRecruits) as unknown as RawRecruitSnapshotItem[],
    schoolGrades,
    playingStyleGrades,
    proPotentialGrades,
    conferenceByTeamName,
  };

  /* Coach-specific analysis (member coaches only). */
  let coachSummary: PortalCoachSummary | null = null;
  let positionNeeds = [] as ReturnType<typeof analyzeRosterNeeds>;
  const fitByProspectKey: Record<string, PortalFitResult> = {};
  let shortlist = [] as PortalScoutBoardPayload["shortlist"];
  let cachedAi: PortalScoutAiResult | null = null;

  if (input.viewer.isMemberCoach && input.viewer.coach) {
    const coach = input.viewer.coach;
    let coachRosterRows: RawFullRosterPlayer[] = [];
    let rosterSource: PortalCoachSummary["rosterSource"] = "none";

    if (fullRosterBundle.players.length > 0) {
      coachRosterRows = fullRosterBundle.players.filter(
        (p) => Number(p.team_key) === coach.teamKey,
      );
      if (coachRosterRows.length > 0) rosterSource = "snapshot";
    }

    if (coachRosterRows.length === 0) {
      try {
        const liveRoster = await getDynastyApiClient().listRosters({ team: coach.teamKey });
        coachRosterRows = (liveRoster.data ?? []) as unknown as RawFullRosterPlayer[];
        if (coachRosterRows.length > 0) rosterSource = "live";
      } catch {
        /* Roster stays empty if unavailable. */
      }
    }

    const simpleRoster: SimpleRosterPlayer[] = coachRosterRows.map((p) => ({
      position: String(p.position ?? "").trim().toUpperCase(),
      archetype: String(p.archetype ?? "").trim(),
      overall: typeof p.overall === "number" ? p.overall : 75,
      classYear: String(p.class_year ?? "SO").trim().toUpperCase(),
      devTrait: String(p.dev_trait ?? "Normal").trim(),
    }));

    positionNeeds = analyzeRosterNeeds(simpleRoster);
    const conference = conferenceByTeamName.get(coach.teamName.toLowerCase()) ?? null;

    coachSummary = {
      discordUserId: coach.discordUserId,
      displayName: coach.displayName,
      teamKey: coach.teamKey,
      teamName: coach.teamName,
      teamSlug: coach.teamSlug,
      logoSlug: coach.logoSlug,
      conference,
      rosterCount: simpleRoster.length,
      rosterSource,
    };

    for (const prospect of prospects) {
      const compatibility = evaluateDealbreakerCompatibility({
        dealbreaker: prospect.dealbreaker,
        position: prospect.position,
        archetype: prospect.archetype,
        teamKey: coach.teamKey,
        teamName: coach.teamName,
        conference,
        snapshots: recruitingSnapshots,
      });

      fitByProspectKey[String(prospect.prospectKey)] = computePortalFit({
        prospect,
        positionNeeds,
        compatibility,
        upsideWeight,
        coachTeamKey: coach.teamKey,
      });
    }

    const store = getPortalScoutStore();
    if (store) {
      const [savedShortlist, savedAi] = await Promise.all([
        store
          .listShortlist({
            dynastyId,
            seasonYear: snapshotBundle.seasonYear,
            discordUserId: coach.discordUserId,
            sourceMode,
          })
          .catch(() => []),
        store
          .getAiCache({
            dynastyId,
            periodKey: snapshotBundle.periodKey,
            discordUserId: coach.discordUserId,
            mode,
            sourceMode,
            filtersHash: aiCacheHashForDemo(hashFiltersForCache({}), demoKind, prospects),
          })
          .catch(() => null),
      ]);
      shortlist = savedShortlist;
      cachedAi = savedAi;
    }
  }

  const uniqSorted = (vals: Iterable<string>) =>
    [...new Set([...vals].map((v) => v.trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b),
    );

  return {
    sourceMode,
    ...(demoKind ? { demoKind } : {}),
    ...(demoPeriodLabel ? { demoPeriodLabel } : {}),
    availableModes,
    portalOpen,
    portalCount: rawTransfers.length,
    hsCount: rawHsRecruits.length,
    periodKey: snapshotBundle.periodKey,
    weekLabel: snapshotBundle.weekLabel,
    seasonYear: snapshotBundle.seasonYear,
    rosterMatchCount,
    signedIn: input.viewer.signedIn,
    isMemberCoach: input.viewer.isMemberCoach,
    coach: coachSummary,
    positionNeeds,
    prospects,
    fitByProspectKey,
    shortlist,
    cachedAi,
    filterOptions: {
      positions: uniqSorted(prospects.map((p) => p.position)),
      archetypes: uniqSorted(prospects.map((p) => p.archetype)),
      transferFromSchools: uniqSorted(
        prospects.map((p) => p.transferFrom ?? "").filter(Boolean),
      ),
      stages: uniqSorted(prospects.map((p) => p.stage)),
      states: uniqSorted(prospects.map((p) => p.state)),
      devTraits: uniqSorted(prospects.map((p) => p.devTrait ?? "").filter(Boolean)),
    },
  };
}

export async function runScoutForMe(input: {
  coach: {
    discordUserId: string;
    teamKey: number;
    displayName: string;
    teamName: string;
    teamSlug: string | null;
    logoSlug: string | null;
  };
  sourceMode?: string | null;
  upsideWeight: number;
  filters?: PortalScoutFilters;
  forceRefresh?: boolean;
  usageLedger?: AiUsageLedger | null;
  dailyCap?: number;
  nowMs?: number;
}): Promise<PortalScoutAiResult> {
  const dynastyId = getLeagueConfig().dynastyId;
  const upsideWeight = Math.max(0, Math.min(100, Math.round(input.upsideWeight)));
  const mode = upsideWeightToMode(upsideWeight);

  const board = await loadPortalScoutBoard({
    requestedSource: input.sourceMode,
    upsideWeight,
    viewer: {
      signedIn: true,
      isMemberCoach: true,
      coach: input.coach,
    },
  });

  const filtersHash = aiCacheHashForDemo(hashFiltersForCache({
    position: input.filters?.position,
    archetype: input.filters?.archetype,
    minStars: input.filters?.minStars,
    classYear: input.filters?.classYear,
    devTrait: input.filters?.devTrait,
    leaderboard: input.filters?.leaderboard,
  }), board.demoKind, board.prospects);

  const store = getPortalScoutStore();
  if (store && !input.forceRefresh) {
    const cached = await store
      .getAiCache({
        dynastyId,
        periodKey: board.periodKey,
        discordUserId: input.coach.discordUserId,
        mode,
        sourceMode: board.sourceMode,
        filtersHash,
      })
      .catch(() => null);
    if (cached) return cached;
  }

  const shortlistedKeys = new Set(board.shortlist.map((s) => s.prospectKey));
  const candidates = filterAndSortProspects(
    board.prospects,
    { ...(input.filters ?? {}), sortBy: "value" },
    board.fitByProspectKey,
    shortlistedKeys,
  );

  const usageLedger = input.usageLedger !== undefined ? input.usageLedger : getAiUsageLedger();
  const dailyLimit = input.dailyCap ?? resolvePortalScoutDailyAiCap();

  const ai = await enforceAndRecordDailyAiCap({
    ledger: usageLedger,
    dynastyId,
    feature: "portal_scout",
    discordUserId: input.coach.discordUserId,
    dailyLimit,
    nowMs: input.nowMs,
    metadata: {
      forceRefresh: Boolean(input.forceRefresh),
      mode,
      sourceMode: board.sourceMode,
      filtersHash,
    },
    run: async () => {
      const scoutResult = await withAiUsageScope(
        { periodKey: board.periodKey, dynastyId, discordUserId: input.coach.discordUserId },
        () => runPortalAiScout({
        coachDisplayName: input.coach.displayName,
        teamName: input.coach.teamName,
        mode,
        upsideWeight,
        sourceMode: board.sourceMode,
        demoKind: board.demoKind,
        positionNeeds: board.positionNeeds,
        candidates,
        fitByKey: board.fitByProspectKey,
        maxPicks: 5,
        }),
      );
      return {
        result: scoutResult,
        model: scoutResult.model,
        promptTokens: scoutResult.promptTokens ?? 0,
        completionTokens: scoutResult.completionTokens ?? 0,
      };
    },
  });

  if (store) {
    return await store.saveAiCache({
      dynastyId,
      periodKey: board.periodKey,
      discordUserId: input.coach.discordUserId,
      teamKey: input.coach.teamKey,
      mode,
      upsideWeight,
      sourceMode: board.sourceMode,
      filtersHash,
      model: ai.model,
      summary: ai.summary,
      picks: ai.picks,
      promptTokens: ai.promptTokens,
      completionTokens: ai.completionTokens,
    });
  }

  return {
    mode,
    upsideWeight,
    sourceMode: board.sourceMode,
    periodKey: board.periodKey,
    model: ai.model,
    summary: ai.summary,
    picks: ai.picks,
    cached: false,
    promptTokens: ai.promptTokens,
    completionTokens: ai.completionTokens,
    createdAt: new Date().toISOString(),
  };
}
