import { getLeagueConfig } from "@/bot/config";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import {
  CFB_MEDIA_PERSONALITIES,
  getCommentaryPersonalityById,
} from "@/lib/commentary/personalities";
import {
  SEVERITY_HEAT_LABELS,
  SEVERITY_HEAT_LEVELS,
  getRumorMillStore,
  type RumorArchivePeriod,
  type RumorSeverityTier,
  type StoredRumorRow,
} from "@/lib/rumorMill";
import { loadRecordsData, teamAccentColor, type NavMeta } from "./dashboardData";

export interface RumorMillCardItem {
  id: string;
  periodKey: string;
  seasonYear: number;
  weekIndex: number;
  weekLabel: string;
  recruitName: string;
  recruitPosition: string;
  recruitStars: number;
  recruitStage: string;
  subjectTeamName: string;
  subjectCoachName: string;
  subjectLogoSlug: string;
  subjectAccent: string;
  rivalTeamName: string | null;
  severityTier: RumorSeverityTier;
  heatLabel: string;
  heatLevel: number;
  headline: string;
  rumorText: string;
  personaName: string;
  personaHandle: string;
  personaNetwork: string;
  personaMonogram: string;
  xpostPosted: boolean;
  createdAt: string;
}

export interface RumorMillPageData {
  nav: NavMeta;
  periods: RumorArchivePeriod[];
  activePeriodKey: string | null;
  rumors: RumorMillCardItem[];
}

function toCardItem(row: StoredRumorRow): RumorMillCardItem {
  const lookedUp = getCommentaryPersonalityById(row.personaId);
  const persona =
    lookedUp && lookedUp.group === "cfb_media"
      ? lookedUp
      : (getCommentaryPersonalityById("pete_thamel") ?? CFB_MEDIA_PERSONALITIES[0]);

  return {
    id: row.id,
    periodKey: row.periodKey,
    seasonYear: row.seasonYear,
    weekIndex: row.weekIndex,
    weekLabel: row.weekLabel,
    recruitName: row.recruitName,
    recruitPosition: row.recruitPosition,
    recruitStars: row.recruitStars,
    recruitStage: row.recruitStage,
    subjectTeamName: row.subjectTeamName,
    subjectCoachName: row.subjectCoachName,
    subjectLogoSlug: teamLogoSlug(row.subjectTeamName) ?? "",
    subjectAccent: teamAccentColor(row.subjectTeamName),
    rivalTeamName: row.rivalTeamName,
    severityTier: row.severityTier,
    heatLabel: SEVERITY_HEAT_LABELS[row.severityTier] ?? "Recruiting Buzz",
    heatLevel: SEVERITY_HEAT_LEVELS[row.severityTier] ?? 2,
    headline: row.headline,
    rumorText: row.rumorText,
    personaName: persona.displayName,
    personaHandle: persona.handle,
    personaNetwork: persona.showOrNetwork,
    personaMonogram: persona.monogram,
    xpostPosted: row.xpostStatus === "posted",
    createdAt: row.createdAt,
  };
}

export async function loadRumorMillData(requestedPeriod?: string): Promise<RumorMillPageData> {
  const dynastyId = getLeagueConfig().dynastyId;
  const store = getRumorMillStore();

  const [recordsMeta, periods] = await Promise.all([
    loadRecordsData().catch(() => null),
    store.listArchivePeriods(dynastyId).catch(() => []),
  ]);

  const nav: NavMeta = recordsMeta?.nav ?? {
    weekLabel: "Week 1",
    syncKind: "Weekly",
    leagueName: "ChaosTwo",
    seasonYear: 2026,
  };

  const activePeriodKey =
    requestedPeriod && periods.some((p) => p.periodKey === requestedPeriod)
      ? requestedPeriod
      : (periods[0]?.periodKey ?? null);

  const rows = activePeriodKey
    ? await store.listRumorsForPeriod(dynastyId, activePeriodKey).catch(() => [])
    : [];

  return {
    nav,
    periods,
    activePeriodKey,
    rumors: rows.map(toCardItem),
  };
}
