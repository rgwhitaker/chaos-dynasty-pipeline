import type { Game, Member } from "cfb27-dynasty";
import type { RecordBookStore } from "@/bot/store/recordBookStore";
import { computeNewRecordCandidates, isHumanMember, NEW_RECORD_KEYS } from "./compute";
import { DYNASTY_START_FALLBACK_YEAR, isDynastySeasonYear } from "./dynastyScope";
import { evaluateRecordBatch } from "./evaluator";
import { activeRecordKeys, getRecordDefinition, type LeagueRecordRow } from "./types";

export interface BackfillApi {
  listMembers(): Promise<{ league_id: number; period: { season: number; id: number; season_text: string }; data: Member[] }>;
  listSeasons(): Promise<{ data: number[] }>;
  listSchedule(params: { season: number }): Promise<{ data: Game[] }>;
  getGame(key: number): Promise<{ data: Game }>;
}

export type BackfillStore = Pick<RecordBookStore, "getRecord" | "upsertRecord">;

export interface BackfillEntry {
  recordKey: string;
  label: string;
  action: "write" | "unchanged" | "none";
  record?: LeagueRecordRow;
}

export interface BackfillOptions {
  api: BackfillApi;
  store: BackfillStore;
  /** Only an explicit write changes the database. */
  write?: boolean;
  listDynastySeasons?: () => Promise<number[]>;
  nowIso?: string;
  log?: (line: string) => void;
}

function isHumanSide(side: Game["home"]): boolean {
  return (typeof side.user_id === "number" && side.user_id > 0 && isHumanMember({ user_name: side.user_name || "human" })) ||
    isHumanMember(side);
}

export async function backfillNewRecords(options: BackfillOptions): Promise<BackfillEntry[]> {
  const { api, store } = options;
  const log = options.log ?? console.log;
  const members = await api.listMembers();
  const leagueId = members.league_id;
  const period = members.period;
  const apiSeasons = (await api.listSeasons()).data;
  const storedSeasons = options.listDynastySeasons ? await options.listDynastySeasons() : [];
  const seasons = [...new Set([...apiSeasons, ...storedSeasons, period.season])].sort((a, b) => a - b);
  const validStored = storedSeasons.filter((y) => Number.isInteger(y) && y >= 1000 && y <= 9999);
  const dynastyStartYear =
    validStored.length > 0
      ? Math.min(period.season, ...validStored)
      : Number.isInteger(period.season)
        ? period.season
        : DYNASTY_START_FALLBACK_YEAR;

  const games: Game[] = [];
  for (const season of seasons) {
    if (!isDynastySeasonYear(season, dynastyStartYear)) continue;
    games.push(...(await api.listSchedule({ season })).data);
  }

  const pvpGames = games.filter(
    (g) =>
      g.played &&
      g.has_box_score &&
      g.kind === "user_vs_user" &&
      isDynastySeasonYear(g.season, dynastyStartYear) &&
      isHumanSide(g.home) &&
      isHumanSide(g.away),
  );
  const boxScoreGames: Game[] = [];
  for (let i = 0; i < pvpGames.length; i += 6) {
    const batch = await Promise.all(pvpGames.slice(i, i + 6).map(async (g) => (await api.getGame(g.key)).data));
    boxScoreGames.push(...batch);
  }

  const apiPeriodKey = leagueId + ":" + period.season + ":" + period.id;
  const active = new Set(activeRecordKeys());
  const candidates = computeNewRecordCandidates({
    leagueId,
    currentSeason: period.season,
    dynastyStartYear,
    currentWeekLabel: period.season_text,
    apiPeriodKey,
    members: members.data,
    games,
    boxScoreGames,
  }).filter((c) => active.has(c.recordKey));

  const entries: BackfillEntry[] = [];
  for (const key of NEW_RECORD_KEYS) {
    const def = getRecordDefinition(key)!;
    const candidate = candidates.find((c) => c.recordKey === key);
    const existing = await store.getRecord(leagueId, key);
    if (!candidate) {
      entries.push({ recordKey: key, label: def.displayLabel, action: existing ? "unchanged" : "none", record: existing });
      continue;
    }

    const evaluated = evaluateRecordBatch({
      leagueId,
      season: period.season,
      periodId: period.id,
      weekLabel: period.season_text,
      apiPeriodKey,
      dynastyStartYear,
      existingRecords: new Map(),
      candidates: [{ ...candidate, metadata: { ...(candidate.metadata ?? {}), backfill: true } }],
      nowIso: options.nowIso,
    });
    const next = evaluated.upsertedRecords[0];
    if (!next) {
      entries.push({ recordKey: key, label: def.displayLabel, action: existing ? "unchanged" : "none", record: existing });
      continue;
    }

    if (existing) {
      const stronger =
        def.comparison === "lower"
          ? next.currentValue < existing.currentValue
          : next.currentValue > existing.currentValue;
      const same =
        existing.currentValue === next.currentValue &&
        existing.holderKey === next.holderKey &&
        existing.displayValue === next.displayValue;
      const refreshCurrentLeader = key === "pvp_win_pct" && !same;
      if (!stronger && !refreshCurrentLeader) {
        entries.push({ recordKey: key, label: def.displayLabel, action: "unchanged", record: existing });
        continue;
      }
    }

    entries.push({ recordKey: key, label: def.displayLabel, action: "write", record: next });
  }

  if (options.write) {
    for (const entry of entries) {
      if (entry.action === "write" && entry.record) await store.upsertRecord(entry.record);
    }
  }

  log(options.write ? "Record Book backfill applied silently." : "Record Book backfill dry run. Nothing was written.");
  for (const entry of entries) {
    const r = entry.record;
    if (!r) {
      log(entry.recordKey + ": no qualifying holder");
      continue;
    }
    const holder =
      entry.recordKey === "rivalry_most_meetings" && r.opponentUserName
        ? (r.holderUserName ?? r.holderKey) + " and " + r.opponentUserName
        : r.holderUserName ?? r.holderKey;
    const status =
      entry.action === "write" ? (options.write ? "written" : "would write") : "unchanged";
    log(
      entry.recordKey + ": " + holder + ", " + r.displayValue +
      " (Season " + r.season + ", " + r.weekLabel + ") [" + status + "]",
    );
  }
  return entries;
}
