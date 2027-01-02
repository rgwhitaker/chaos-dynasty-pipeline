import type { RecruitingClass } from "cfb27-dynasty";
import { getDynastyApiClient } from "@/bot/dynastyStatus";
import { getDynastyMemberLinkStore } from "@/bot/store/dynastyMemberLinks";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { getWebSession } from "@/lib/auth/webSession";
import { getHallOfFameStore } from "@/lib/hof/store";
import type { HallOfFameInductee } from "@/lib/hof/types";
import { filterActiveRecords, RECORD_CATALOG, RECORD_CATEGORY_LABELS } from "@/lib/records/types";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { loadRecordsData } from "@/lib/website/dashboardData";
import { loadHistoryData, type HistoryPageData } from "@/lib/website/historyData";
import {
  canEditCoachAvatar,
  checkAvatarRateLimit,
  DEFAULT_AVATAR_DAILY_LIMIT,
  DEFAULT_AVATAR_MONTHLY_LIMIT,
} from "./avatarValidation";
import { CURRENT_GAME_VERSION, isExcludedCoachCandidate } from "./seed";
import { getCoachStore } from "./store";
import type {
  CoachEloPoint,
  CoachHeadToHeadRow,
  CoachMention,
  CoachProfileData,
  CoachRecordBookEntry,
  CoachRecruitingClassRow,
  CoachSummaryCard,
  CoachTitleOrAward,
  CoachWithTenures,
} from "./types";

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function computeWinPct(wins: number, losses: number, ties: number): number {
  const total = wins + losses + ties;
  if (total === 0) return 0;
  return (wins + ties * 0.5) / total;
}

export interface PureProfileAggregationInput {
  coach: CoachWithTenures;
  allCoaches: readonly CoachWithTenures[];
  historyAll: Pick<HistoryPageData, "records" | "eloSeries" | "matrix" | "champions" | "nav">;
  historyCurrentSeason: Pick<HistoryPageData, "records"> | null;
  recordBookRows: ReadonlyArray<{
    recordKey: string;
    category: string;
    displayValue: string;
    season: number | null;
    weekLabel: string | null;
    holderTeamKey?: number | null;
    holderTeamName?: string | null;
    holderUserName?: string | null;
  }>;
  recruitingClasses: readonly RecruitingClass[];
  hofInductees: readonly HallOfFameInductee[];
  mentions: readonly CoachMention[];
}

export function aggregateCoachProfile(
  input: PureProfileAggregationInput,
): Omit<CoachProfileData, "nav" | "canEditAvatar" | "avatarRateLimit" | "latestGeneration"> {
  const { coach, allCoaches, historyAll, historyCurrentSeason } = input;
  const activeTenure = coach.activeTenure;
  const currentSchoolName = activeTenure?.schoolName ?? "Unassigned";
  const currentSchoolSlug =
    activeTenure?.schoolSlug ?? (activeTenure ? teamLogoSlug(activeTenure.schoolName) ?? null : null);

  const memberIds = new Set<number>(
    coach.tenures.map((t) => t.memberUserId).filter((v): v is number => typeof v === "number" && v > 0),
  );
  const teamKeys = new Set<number>(
    coach.tenures.map((t) => t.teamKey).filter((v): v is number => typeof v === "number" && v > 0),
  );
  const nameTokens = new Set<string>(
    [coach.displayName, coach.gamertag, ...coach.tenures.map((t) => t.schoolName)]
      .map(norm)
      .filter(Boolean),
  );

  const matchRecordRow = (row: HistoryPageData["records"][number]) =>
    memberIds.has(row.memberUserId) ||
    norm(row.coachName) === norm(coach.displayName) ||
    (coach.gamertag ? norm(row.coachName) === norm(coach.gamertag) : false);

  const careerRow = historyAll.records.find(matchRecordRow);
  const seasonRow = historyCurrentSeason?.records.find(matchRecordRow) ?? careerRow;

  const careerWins = careerRow?.wins ?? 0;
  const careerLosses = careerRow?.losses ?? 0;
  const careerTies = careerRow?.ties ?? 0;

  const seasonWins = seasonRow?.wins ?? 0;
  const seasonLosses = seasonRow?.losses ?? 0;
  const seasonTies = seasonRow?.ties ?? 0;

  const eloCoach = historyAll.eloSeries.coaches.find(
    (c) => memberIds.has(c.memberUserId) || norm(c.coachName) === norm(coach.displayName),
  );
  const eloPoints: CoachEloPoint[] = [];
  if (eloCoach) {
    const key = String(eloCoach.memberUserId);
    historyAll.eloSeries.points.forEach((pt, idx) => {
      const rating = pt.values[key];
      if (typeof rating === "number" && Number.isFinite(rating)) {
        eloPoints.push({
          sequence: idx,
          season: pt.season,
          week: pt.week,
          weekLabel: pt.label,
          rating: Math.round(rating),
        });
      }
    });
  }

  const currentElo = careerRow ? Math.round(careerRow.currentElo) : eloPoints.at(-1)?.rating ?? null;
  const peakElo =
    careerRow
      ? Math.round(careerRow.peakElo)
      : eloPoints.length > 0
        ? Math.max(...eloPoints.map((p) => p.rating))
        : null;

  const sortedByElo = [...historyAll.records].sort((a, b) => b.currentElo - a.currentElo);
  const eloRankIdx = careerRow
    ? sortedByElo.findIndex((r) => r.memberUserId === careerRow.memberUserId)
    : -1;
  const eloRank = eloRankIdx >= 0 ? eloRankIdx + 1 : null;

  const selfMemberId = careerRow?.memberUserId ?? activeTenure?.memberUserId ?? null;
  const headToHead: CoachHeadToHeadRow[] = allCoaches
    .filter((other) => other.id !== coach.id && !isExcludedCoachCandidate(other.displayName))
    .map((other) => {
      const otherMemberId = other.activeTenure?.memberUserId ?? null;
      let wins = 0;
      let losses = 0;
      let ties = 0;
      const pointsFor = 0;
      const pointsAgainst = 0;

      if (selfMemberId && otherMemberId) {
        const cell = historyAll.matrix.cells[String(selfMemberId)]?.[String(otherMemberId)];
        if (cell && !cell.diagonal) {
          wins = cell.wins;
          losses = cell.losses;
          ties = cell.ties;
        }
      }

      const oppSchool = other.activeTenure?.schoolName ?? "Unassigned";
      return {
        opponentSlug: other.slug,
        opponentDiscordUserId: other.discordUserId,
        opponentName: other.displayName,
        opponentAvatarUrl: other.avatarUrl,
        opponentSchoolName: oppSchool,
        opponentSchoolSlug:
          other.activeTenure?.schoolSlug ?? (teamLogoSlug(oppSchool) ?? null),
        wins,
        losses,
        ties,
        pointsFor,
        pointsAgainst,
      };
    });

  const recordBookEntries: CoachRecordBookEntry[] = filterActiveRecords(input.recordBookRows)
    .filter((r) => {
      if (r.holderTeamKey && teamKeys.has(r.holderTeamKey)) return true;
      if (r.holderUserName && nameTokens.has(norm(r.holderUserName))) return true;
      if (r.holderTeamName && nameTokens.has(norm(r.holderTeamName))) return true;
      return false;
    })
    .map((r) => {
      const def = RECORD_CATALOG[r.recordKey];
      const catKey = (def?.category ?? r.category) as keyof typeof RECORD_CATEGORY_LABELS;
      return {
        recordKey: r.recordKey,
        category: RECORD_CATEGORY_LABELS[catKey] ?? r.category,
        label: def?.displayLabel ?? r.recordKey,
        displayValue: r.displayValue,
        season: r.season,
        weekLabel: r.weekLabel,
        holderTeamName: r.holderTeamName ?? null,
      };
    });

  const schoolNamesLower = new Set(coach.tenures.map((t) => norm(t.schoolName)));
  const recruitingClasses: CoachRecruitingClassRow[] = input.recruitingClasses
    .filter((rc) => {
      const rcSchool = norm(rc.name ?? "");
      if (rc.team_key && teamKeys.has(rc.team_key)) return true;
      return rcSchool.length > 0 && schoolNamesLower.has(rcSchool);
    })
    .map((rc) => ({
      seasonYear: rc.class_year ?? historyAll.nav.seasonYear,
      rank: typeof rc.rank === "number" ? rc.rank : null,
      totalCommits: rc.commits?.total ?? 0,
      fiveStars: rc.commits?.five_star ?? 0,
      fourStars: rc.commits?.four_star ?? 0,
      threeStars: rc.commits?.three_star ?? 0,
      points: typeof rc.points === "number" ? Math.round(rc.points) : null,
      schoolName: rc.name ?? currentSchoolName,
    }));

  const titlesAndAwards: CoachTitleOrAward[] = [];
  for (const card of historyAll.champions) {
    if (
      card.nationalChampion.crowned &&
      (norm(card.nationalChampion.coachName) === norm(coach.displayName) ||
        (card.nationalChampion.teamName && schoolNamesLower.has(norm(card.nationalChampion.teamName))))
    ) {
      titlesAndAwards.push({
        kind: "national_championship",
        seasonYear: card.seasonYear,
        gameVersion: CURRENT_GAME_VERSION,
        title: `${card.seasonYear} National Champion`,
        detail: card.nationalChampion.result
          ? `${card.nationalChampion.teamName ?? currentSchoolName} (${card.nationalChampion.result})`
          : card.nationalChampion.teamName ?? currentSchoolName,
      });
    }
  }
  for (const hof of input.hofInductees) {
    if (hof.coachId === coach.id && hof.status === "approved") {
      titlesAndAwards.push({
        kind: "hall_of_fame",
        seasonYear: hof.seasonYear,
        gameVersion: hof.gameVersion,
        title: `Chaos Hall of Fame (${hof.gameVersion})`,
        detail: hof.headline,
      });
    }
  }

  return {
    coach,
    currentSchoolName,
    currentSchoolSlug,
    careerRecord: {
      wins: careerWins,
      losses: careerLosses,
      ties: careerTies,
      winPct: computeWinPct(careerWins, careerLosses, careerTies),
    },
    seasonRecord: {
      seasonYear: historyAll.nav.seasonYear,
      wins: seasonWins,
      losses: seasonLosses,
      ties: seasonTies,
      winPct: computeWinPct(seasonWins, seasonLosses, seasonTies),
    },
    elo: {
      current: currentElo,
      peak: peakElo,
      rank: eloRank,
      points: eloPoints,
    },
    headToHead,
    recordBookEntries,
    recruitingClasses,
    titlesAndAwards,
    mentions: [...input.mentions],
  };
}

async function mergePreferredDisplayNames(
  coaches: CoachWithTenures[],
  leagueId: number,
): Promise<CoachWithTenures[]> {
  if (!hasSupabaseServiceCredentials() || !leagueId) return coaches;
  const links = await safe(() => getDynastyMemberLinkStore().listForLeague(leagueId), []);
  const byDiscord = new Map(links.map((l) => [l.discordUserId, l]));
  return coaches.map((c) => {
    const link = byDiscord.get(c.discordUserId);
    if (link?.displayName && link.displayName.trim()) {
      return { ...c, displayName: link.displayName.trim() };
    }
    return c;
  });
}

async function loadCoachRumorMentions(coach: CoachWithTenures): Promise<CoachMention[]> {
  if (!hasSupabaseServiceCredentials()) return [];
  const school = coach.activeTenure?.schoolName;
  if (!school) return [];
  const client = getSupabaseServiceClient();
  const { data, error } = await client
    .from("rumor_mill_rumors")
    .select("id, headline, body, persona_name, period_key, school_name, coach_name, created_at")
    .or(`school_name.ilike.%${school}%,coach_name.ilike.%${coach.displayName}%`)
    .order("created_at", { ascending: false })
    .limit(6);
  if (error || !data) return [];
  return data.map((row) => ({
    id: String(row.id),
    source: "rumor_mill" as const,
    headline: String(row.headline ?? ""),
    body: String(row.body ?? ""),
    personaName: String(row.persona_name ?? "Chaos Insider"),
    periodLabel: String(row.period_key ?? ""),
    createdAt: String(row.created_at ?? ""),
  }));
}

export interface CoachesIndexData {
  nav: HistoryPageData["nav"];
  coaches: CoachSummaryCard[];
}

export async function loadCoachesIndexData(): Promise<CoachesIndexData> {
  const [rawCoaches, historyAll, recordsData, approvedHof] = await Promise.all([
    getCoachStore().listCoachesWithTenures(),
    loadHistoryData({ season: "all" }),
    loadRecordsData(),
    getHallOfFameStore().listInductees({ status: "approved" }),
  ]);

  const leagueId = rawCoaches[0]?.activeTenure?.leagueId ?? 5659488;
  const coaches = (await mergePreferredDisplayNames(rawCoaches, leagueId)).filter(
    (c) => !isExcludedCoachCandidate(c.displayName),
  );
  const historyCurrent = await loadHistoryData({ season: String(historyAll.nav.seasonYear) });

  const cards: CoachSummaryCard[] = coaches.map((coach) => {
    const profile = aggregateCoachProfile({
      coach,
      allCoaches: coaches,
      historyAll,
      historyCurrentSeason: historyCurrent,
      recordBookRows: recordsData.records,
      recruitingClasses: [],
      hofInductees: approvedHof,
      mentions: [],
    });

    return {
      id: coach.id,
      slug: coach.slug,
      discordUserId: coach.discordUserId,
      displayName: coach.displayName,
      gamertag: coach.gamertag,
      avatarUrl: coach.avatarUrl,
      schoolName: profile.currentSchoolName,
      schoolSlug: profile.currentSchoolSlug,
      gameVersion: coach.activeTenure?.gameVersion ?? CURRENT_GAME_VERSION,
      careerWins: profile.careerRecord.wins,
      careerLosses: profile.careerRecord.losses,
      careerTies: profile.careerRecord.ties,
      seasonWins: profile.seasonRecord.wins,
      seasonLosses: profile.seasonRecord.losses,
      seasonTies: profile.seasonRecord.ties,
      currentElo: profile.elo.current,
      peakElo: profile.elo.peak,
      recordCount: profile.recordBookEntries.length,
      titleCount: profile.titlesAndAwards.filter((t) => t.kind === "national_championship").length,
      tenureCount: coach.tenures.length,
      hofCount: approvedHof.filter((h) => h.coachId === coach.id).length,
    };
  });

  cards.sort(
    (a, b) =>
      (b.currentElo ?? 0) - (a.currentElo ?? 0) ||
      b.careerWins - a.careerWins ||
      a.displayName.localeCompare(b.displayName),
  );

  return { nav: historyAll.nav, coaches: cards };
}

export async function loadCoachProfileData(slug: string): Promise<CoachProfileData | null> {
  const store = getCoachStore();
  const rawCoaches = await store.listCoachesWithTenures();
  const leagueId = rawCoaches[0]?.activeTenure?.leagueId ?? 5659488;
  const coaches = (await mergePreferredDisplayNames(rawCoaches, leagueId)).filter(
    (c) => !isExcludedCoachCandidate(c.displayName),
  );
  const coach = coaches.find((c) => c.slug.toLowerCase() === slug.trim().toLowerCase());
  if (!coach) return null;

  const [historyAll, recordsData, recruitingResp, approvedHof, mentions, viewer, recentRuns] =
    await Promise.all([
      loadHistoryData({ season: "all" }),
      loadRecordsData(),
      safe(() => getDynastyApiClient().listRecruitingClasses(undefined, { timeoutMs: 5_000 }), undefined),
      getHallOfFameStore().listInductees({ status: "approved" }),
      loadCoachRumorMentions(coach),
      getWebSession(),
      store.listRecentAvatarGenerations(coach.id, 30),
    ]);

  const historyCurrent = await loadHistoryData({ season: String(historyAll.nav.seasonYear) });
  const aggregated = aggregateCoachProfile({
    coach,
    allCoaches: coaches,
    historyAll,
    historyCurrentSeason: historyCurrent,
    recordBookRows: recordsData.records,
    recruitingClasses: recruitingResp?.data ?? [],
    hofInductees: approvedHof,
    mentions,
  });

  const canEdit = canEditCoachAvatar({
    viewerSignedIn: viewer.signedIn,
    viewerDiscordId: viewer.discordUserId,
    viewerIsCommissioner: viewer.isCommissioner,
    targetDiscordId: coach.discordUserId,
  });

  const rate = checkAvatarRateLimit({
    runs: recentRuns.map((r: { createdAt: string; status: "generated" | "selected" | "discarded" | "failed" }) => ({ createdAt: r.createdAt, status: r.status })),
  });
  const latestGenerated = recentRuns.find((r: { status: string; options: unknown[] }) => r.status === "generated" && r.options.length > 0) ?? null;

  return {
    nav: historyAll.nav,
    ...aggregated,
    canEditAvatar: canEdit,
    avatarRateLimit: {
      dailyUsed: rate.dailyUsed,
      dailyLimit: DEFAULT_AVATAR_DAILY_LIMIT,
      monthlyUsed: rate.monthlyUsed,
      monthlyLimit: DEFAULT_AVATAR_MONTHLY_LIMIT,
    },
    latestGeneration: canEdit ? latestGenerated : null,
  };
}

export async function loadCoachAvatarMap(): Promise<Record<string, { slug: string; avatarUrl: string | null }>> {
  const coaches = await getCoachStore().listCoachesWithTenures();
  const map: Record<string, { slug: string; avatarUrl: string | null }> = {};
  for (const c of coaches) {
    map[c.discordUserId] = { slug: c.slug, avatarUrl: c.avatarUrl };
    map[c.displayName.toLowerCase()] = { slug: c.slug, avatarUrl: c.avatarUrl };
    if (c.activeTenure?.memberUserId) {
      map[String(c.activeTenure.memberUserId)] = { slug: c.slug, avatarUrl: c.avatarUrl };
    }
  }
  return map;
}