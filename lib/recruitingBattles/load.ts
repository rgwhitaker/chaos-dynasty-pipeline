import { getLeagueConfig } from "@/bot/config";
import { isDynastySyncAccount } from "@/bot/dynastyMembers";
import { teamLogoSlug } from "@/bot/ui/teamLogos";
import { loadCanonicalCoaches, type CanonicalCoachIdentity } from "@/lib/coaches/identity";
import { canonicalSchoolKey } from "@/lib/recruiting/names";
import type { RawRecruitSnapshotItem } from "@/lib/rumorMill/types";
import { decodeGzipPayload } from "@/lib/season/archiveStore";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";
import { loadRecordsData, type NavMeta } from "@/lib/website/dashboardData";
import { teamAccentColor } from "@/lib/website/dashboardHelpers";
import {
  computeRecruitingBattles,
  filterBattleMembers,
  type BattleMemberInput,
  type RecruitingBattlesResult,
} from "./compute";

export interface BattleCoachView {
  coachName: string;
  teamName: string;
  logoSlug: string;
  accent: string;
}

export interface RecruitingBattlesPageData {
  nav: NavMeta;
  result: RecruitingBattlesResult;
  coaches: BattleCoachView[];
  previousWeekAvailable: boolean;
  synced: boolean;
}

interface SnapshotMeta {
  period_key: string;
  season_year: number;
  week_index: number | null;
  captured_at: string;
}

function unwrap(row: Record<string, unknown> | null | undefined): unknown[] {
  if (!row) return [];
  const encoding = String(row.payload_encoding ?? "");
  const gz = row.payload_gzip_base64 ? String(row.payload_gzip_base64) : null;
  const raw = encoding === "gzip_base64" && gz ? decodeGzipPayload<unknown>(gz) : row.payload_json;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data)) {
    return (raw as { data: unknown[] }).data;
  }
  return [];
}

function isEarlier(a: SnapshotMeta, b: SnapshotMeta): boolean {
  if (a.season_year !== b.season_year) return a.season_year < b.season_year;
  if (a.week_index !== null && b.week_index !== null && a.week_index !== b.week_index) {
    return a.week_index < b.week_index;
  }
  return new Date(a.captured_at).getTime() < new Date(b.captured_at).getTime();
}

async function loadSnapshotRow(
  dynastyId: string,
  periodKey: string,
  endpoint: string,
): Promise<Record<string, unknown> | null> {
  const client = getSupabaseServiceClient();
  const { data, error } = await client
    .from("dynasty_period_snapshots")
    .select("payload_encoding, payload_gzip_base64, payload_json")
    .eq("dynasty_id", dynastyId)
    .eq("period_key", periodKey)
    .eq("endpoint", endpoint)
    .order("captured_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  return (data?.[0] as Record<string, unknown> | undefined) ?? null;
}

function buildMembers(
  rawMembers: ReadonlyArray<Record<string, unknown>>,
  coaches: readonly CanonicalCoachIdentity[],
): BattleMemberInput[] {
  const bySchool = new Map<string, CanonicalCoachIdentity>();
  for (const c of coaches) {
    if (c.teamName) bySchool.set(canonicalSchoolKey(c.teamName), c);
  }
  const out: BattleMemberInput[] = [];
  for (const m of rawMembers) {
    const userName = String(m.user_name ?? "");
    if (isDynastySyncAccount({ user_name: userName })) continue;
    const teamName = String(m.team_name ?? "").trim();
    if (!teamName) continue;
    const canonical = bySchool.get(canonicalSchoolKey(teamName));
    if (!canonical) continue;
    out.push({ coachName: canonical.displayName, teamName: canonical.teamName || teamName, userName });
  }
  if (out.length === 0) {
    for (const c of coaches) {
      if (c.teamName) out.push({ coachName: c.displayName, teamName: c.teamName, userName: c.gamertag });
    }
  }
  return filterBattleMembers(out);
}

export async function loadRecruitingBattlesData(): Promise<RecruitingBattlesPageData> {
  const recordsMeta = await loadRecordsData().catch(() => null);
  const nav: NavMeta = recordsMeta?.nav ?? {
    weekLabel: "Week 1",
    syncKind: "Weekly",
    leagueName: "Chaos Dynasty",
    seasonYear: 2026,
  };

  const coaches = await loadCanonicalCoaches().catch(() => []);
  let members: BattleMemberInput[] = [];
  let current: RawRecruitSnapshotItem[] = [];
  let previous: RawRecruitSnapshotItem[] | null = null;

  if (hasSupabaseServiceCredentials()) {
    try {
      const dynastyId = getLeagueConfig().dynastyId;
      const client = getSupabaseServiceClient();
      const { data, error } = await client
        .from("dynasty_period_snapshots")
        .select("period_key, season_year, week_index, captured_at")
        .eq("dynasty_id", dynastyId)
        .eq("endpoint", "recruits")
        .order("captured_at", { ascending: false })
        .limit(40);
      if (error) throw error;
      const metas = ((data ?? []) as SnapshotMeta[]).filter(
        (m, i, arr) => arr.findIndex((x) => x.period_key === m.period_key) === i,
      );
      metas.sort((a, b) => (isEarlier(a, b) ? 1 : isEarlier(b, a) ? -1 : 0));
      const latest = metas[0];
      if (latest) {
        const prior = metas.slice(1).find((m) => m.season_year === latest.season_year && isEarlier(m, latest));
        const [recruitsRow, membersRow, priorRow] = await Promise.all([
          loadSnapshotRow(dynastyId, latest.period_key, "recruits"),
          loadSnapshotRow(dynastyId, latest.period_key, "members"),
          prior ? loadSnapshotRow(dynastyId, prior.period_key, "recruits") : Promise.resolve(null),
        ]);
        current = unwrap(recruitsRow) as RawRecruitSnapshotItem[];
        members = buildMembers(unwrap(membersRow) as Array<Record<string, unknown>>, coaches);
        if (priorRow) {
          const prev = unwrap(priorRow) as RawRecruitSnapshotItem[];
          previous = prev.length > 0 ? prev : null;
        }
      }
    } catch {
      current = [];
    }
  }

  if (members.length === 0) {
    members = filterBattleMembers(
      coaches.filter((c) => c.teamName).map((c) => ({ coachName: c.displayName, teamName: c.teamName, userName: c.gamertag })),
    );
  }

  const result = computeRecruitingBattles({ members, current, previous });
  const coachViews: BattleCoachView[] = result.members.map((m) => ({
    coachName: m.coachName,
    teamName: m.teamName,
    logoSlug: teamLogoSlug(m.teamName) ?? "",
    accent: teamAccentColor(m.teamName),
  }));

  return {
    nav,
    result,
    coaches: coachViews,
    previousWeekAvailable: result.hasPreviousWeek,
    synced: current.length > 0,
  };
}
