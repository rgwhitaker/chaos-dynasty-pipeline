import { filterActiveRecords } from "@/lib/records/types";
import { gunzipSync } from "node:zlib";
import { formatGranularWeekLabel, formatInGameWeekLabel } from "@/lib/season/labels";
import { detectByes, previousGameWeekIndex, specialWeekFraming } from "./specialWeek";
import { computeSeasonRecord, gradePvpPick } from "../lines";
import type { BlitzPickResult } from "../types";
import { selectBitsForSheet } from "./bits";
import {
  bitName,
  liveBitIds,
  nextRushmoreTopic,
  formatRushmoreStandings,
  rushmoreLotteryOrder,
  rushmoreStandings,
  RUSHMORE_BIT,
} from "./liveBits";
import { buildSeasonDynastySection, rushmoreCandidatePool } from "./seasonDynasty";
import { numberToSpoken } from "./talkingPoints";
import { createInitialNameResolver, replaceInitialPlayerNames } from "./playerNameMap";
import { determineOvertime, extractTopPerformersSummary, normalizeGameBoxScore } from "./boxScore";
import type {
  CanonicalCoachRow,
  DynastyGameResponse,
  DynastyRosterPlayer,
  DynastyScheduleRow,
  ReadOnlySources,
  SourceError,
} from "./readOnlySources";
import { sourceErrorText } from "./readOnlySources";
import type {
  BlitzV2Mode,
  CoachSummary,
  FactSheet,
  PreviewTeamSide,
  PvpDeepDiveGame,
  PvpPreviewGame,
  RecentGameSummary,
  TeamTopPlayers,
} from "./types";

export interface FactSheetInput {
  mode: BlitzV2Mode;
  seasonYear: number;
  episodeWeekIndex: number;
  sources: ReadOnlySources;
  now: Date;
  sourceErrors?: SourceError[];
  episodeKey?: string;
}

const SYNC_ACCOUNT_RE = /pc-sync-01/i;

function isSyncName(value: string | null | undefined): boolean {
  return Boolean(value && SYNC_ACCOUNT_RE.test(value));
}

export function normalizeScheduleWeekIndexLocal(
  displayedWeek: string | null | undefined,
  apiWeek: number | null | undefined,
): number {
  if (typeof displayedWeek === "string") {
    const m = displayedWeek.match(/Week\s*(\d+)/i);
    if (m) {
      return Number(m[1]) + 1;
    }
    if (/preseason/i.test(displayedWeek)) return 0;
  }
  if (typeof apiWeek === "number" && Number.isFinite(apiWeek)) {
    return apiWeek;
  }
  return 0;
}

function resolveCoachName(
  memberUserId: number | null | undefined,
  teamKey: number | null | undefined,
  rawUserName: string | null | undefined,
  coaches: readonly CanonicalCoachRow[],
): string {
  if (isSyncName(rawUserName)) return "";
  if (typeof memberUserId === "number") {
    const byMember = coaches.find((c) => c.memberUserId === memberUserId);
    if (byMember) return byMember.displayName;
  }
  if (typeof teamKey === "number") {
    const byTeam = coaches.find((c) => c.teamKey === teamKey);
    if (byTeam) return byTeam.displayName;
  }
  if (typeof rawUserName === "string" && rawUserName.trim()) {
    const lower = rawUserName.trim().toLowerCase();
    const byGamertag = coaches.find(
      (c) =>
        (c.gamertag && c.gamertag.toLowerCase() === lower) ||
        c.displayName.toLowerCase() === lower,
    );
    if (byGamertag) return byGamertag.displayName;
    return rawUserName.trim();
  }
  return "";
}

function isPvpRow(row: DynastyScheduleRow): boolean {
  if (row.kind === "user_vs_user") {
    if (isSyncName(row.home.user_name) || isSyncName(row.away.user_name)) return false;
    return true;
  }
  return false;
}

function tryDecompressSnapshot(row: Record<string, unknown>): unknown {
  if (row.payload_json) return row.payload_json;
  if (typeof row.payload_gzip_base64 === "string" && row.payload_gzip_base64.length > 0) {
    try {
      const buf = gunzipSync(Buffer.from(row.payload_gzip_base64, "base64"));
      return JSON.parse(buf.toString("utf8"));
    } catch {
      return null;
    }
  }
  return null;
}

function extractDailyDriveFacts(edition: Record<string, unknown> | null): string[] {
  if (!edition) return [];
  const facts: string[] = [];
  if (typeof edition.headline === "string" && edition.headline.trim()) {
    facts.push("Daily Drive headline: " + edition.headline.trim());
  }
  const sections = edition.sections;
  if (Array.isArray(sections)) {
    for (const s of sections.slice(0, 4)) {
      if (s && typeof s === "object") {
        const rec = s as Record<string, unknown>;
        const title = typeof rec.title === "string" ? rec.title.trim() : "";
        const body = typeof rec.body === "string" ? rec.body.trim() : "";
        if (title && body) {
          facts.push(title + ": " + body.slice(0, 220));
        }
      }
    }
  }
  return facts.filter((f) => !SYNC_ACCOUNT_RE.test(f));
}

function collectAllowedNumbers(sheet: Omit<FactSheet, "allowedNumbers" | "allowedNames" | "playerNames">): string[] {
  const nums = new Set<string>();
  const json = JSON.stringify(sheet);
  const matches = json.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const m of matches) {
    nums.add(m);
  }
  return Array.from(nums).sort((a, b) => Number(a) - Number(b));
}

export async function buildFactSheet(input: FactSheetInput): Promise<FactSheet> {
  const { mode, seasonYear, episodeWeekIndex, sources } = input;
  const episodeWeekLabel = formatInGameWeekLabel(episodeWeekIndex);
  const unavailable: Array<{ section: string; reason: string }> = [];
  const sourceErrors = input.sourceErrors ?? [];
  const startInternalErrors = sources.sourceErrors?.length ?? 0;
  const recordSourceError = <T,>(source: string, fallback: T) => (error: unknown): T => {
    sourceErrors.push({ source, error: sourceErrorText(error) });
    return fallback;
  };
  const playerNamesSet = new Set<string>();
  const allowedNamesSet = new Set<string>();

  const [
    rawSchedule,
    rawRosters,
    rawStandings,
    rawTeamAnalytics,
    rawPlayerAnalytics,
    rawEloRatings,
    rawEloHistory,
    rawRecords,
    rawRecordEvents,
    rawPicks,
    rawMemory,
    rawNarratives,
    rawHostTakes,
    rawDailyDrive,
    rawCoaches,
  ] = await Promise.all([
    sources.listSchedule(seasonYear).catch(recordSourceError("listSchedule", [])),
    sources.listRosters(seasonYear).catch(recordSourceError("listRosters", [])),
    sources.listStandings(seasonYear).catch(recordSourceError("listStandings", [])),
    sources.listTeamSeasonAnalytics(seasonYear).catch(recordSourceError("listTeamSeasonAnalytics", [])),
    sources.listPlayerSeasonAnalytics(seasonYear).catch(recordSourceError("listPlayerSeasonAnalytics", [])),
    sources.listEloRatings().catch(recordSourceError("listEloRatings", [])),
    sources.listEloHistory(seasonYear).catch(recordSourceError("listEloHistory", [])),
    sources.listLeagueRecords().then(filterActiveRecords).catch(recordSourceError("listLeagueRecords", [])),
    sources.listLeagueRecordEvents(seasonYear).then(filterActiveRecords).catch(recordSourceError("listLeagueRecordEvents", [])),
    sources.listSeasonPvpPicks(seasonYear).catch(recordSourceError("listSeasonPvpPicks", [])),
    sources.listEpisodeMemory(seasonYear).catch(recordSourceError("listEpisodeMemory", [])),
    sources.listNarratives(seasonYear).catch(recordSourceError("listNarratives", [])),
    sources.listHostTakes(seasonYear).catch(recordSourceError("listHostTakes", [])),
    sources.getLatestDailyDrive(seasonYear, episodeWeekIndex).catch(recordSourceError("getLatestDailyDrive", null)),
    sources.loadCoaches().catch(recordSourceError("loadCoaches", [])),
  ]);

  const coaches = rawCoaches.filter(
    (c) => !isSyncName(c.displayName) && !isSyncName(c.gamertag),
  );

  const scheduleByKey = new Map<number, DynastyScheduleRow>();
  for (const row of rawSchedule) {
    scheduleByKey.set(row.key, row);
  }

  const standingsByTeamKey = new Map<number, Record<string, unknown>>();
  for (const st of rawStandings) {
    const tk = Number(st.team_key ?? st.teamKey ?? st.key);
    if (Number.isFinite(tk)) standingsByTeamKey.set(tk, st);
  }

  const sortedElo = [...rawEloRatings]
    .filter((r) => !isSyncName(String(r.name ?? "")))
    .sort((a, b) => Number(b.rating ?? 0) - Number(a.rating ?? 0));

  const eloByCoach = new Map<string, { rating: number; rank: number }>();
  sortedElo.forEach((r, idx) => {
    const name = String(r.name ?? "").trim();
    const rating = Math.round(Number(r.rating ?? 0));
    if (name && Number.isFinite(rating)) {
      eloByCoach.set(name.toLowerCase(), { rating, rank: idx + 1 });
    }
    const discordId = typeof r.discord_user_id === "string" ? r.discord_user_id : "";
    if (discordId) {
      eloByCoach.set("discord:" + discordId, { rating, rank: idx + 1 });
    }
  });

  const coachSummaries: CoachSummary[] = [];
  for (const c of coaches) {
    if (!c.teamKey || !c.memberUserId) continue;
    const st = standingsByTeamKey.get(c.teamKey);
    const wins = st ? Number(st.wins ?? st.overall_wins ?? NaN) : NaN;
    const losses = st ? Number(st.losses ?? st.overall_losses ?? NaN) : NaN;
    const record =
      Number.isFinite(wins) && Number.isFinite(losses) ? wins + "-" + losses : null;
    const apRankRaw = st ? Number(st.rank ?? st.ap_rank ?? st.poll_rank ?? NaN) : NaN;
    const apRank = Number.isFinite(apRankRaw) && apRankRaw > 0 && apRankRaw <= 25 ? apRankRaw : null;
    const eloEntry =
      (c.discordUserId ? eloByCoach.get("discord:" + c.discordUserId) : undefined) ??
      eloByCoach.get(c.displayName.toLowerCase());

    allowedNamesSet.add(c.displayName);
    if (c.teamName) allowedNamesSet.add(c.teamName);

    coachSummaries.push({
      preferredName: c.displayName,
      team: c.teamName,
      teamKey: c.teamKey,
      memberUserId: c.memberUserId,
      record,
      elo: eloEntry?.rating ?? null,
      eloRank: eloEntry?.rank ?? null,
      apRank,
    });
  }

  const pvpRows = rawSchedule.filter(isPvpRow).map((row) => ({
    row,
    weekIndex: normalizeScheduleWeekIndexLocal(row.displayed_week, row.week),
  }));

  const completedBeforeEpisode = pvpRows
    .filter((p) => p.weekIndex < episodeWeekIndex && p.row.played)
    .sort((a, b) => b.weekIndex - a.weekIndex || a.row.key - b.row.key);

  const lastPvpWeekIndex = previousGameWeekIndex(episodeWeekIndex) ?? 0;
  const lastPvpWeekRows = completedBeforeEpisode.filter((p) => p.weekIndex === lastPvpWeekIndex);
  const earlierPvpRows = completedBeforeEpisode.filter((p) => p.weekIndex < lastPvpWeekIndex);

  const thisWeekRows = pvpRows.filter((p) => p.weekIndex === episodeWeekIndex);
  let lookahead = false;
  let previewRows = thisWeekRows;
  if (mode === "showcase" && previewRows.length === 0) {
    const futurePvp = pvpRows
      .filter((p) => p.weekIndex > episodeWeekIndex)
      .sort((a, b) => a.weekIndex - b.weekIndex);
    if (futurePvp.length > 0) {
      const nextWeekIdx = futurePvp[0].weekIndex;
      previewRows = futurePvp.filter((p) => p.weekIndex === nextWeekIdx);
      lookahead = true;
    }
  }

  const storedPacket = sources.loadStoredWeek5Packet();

  const gradedPicksInMemory: Array<{
    gameId: string;
    weekLabel: string;
    homeTeam: string;
    awayTeam: string;
    homeCoach: string | null;
    awayCoach: string | null;
    spreadHome: number;
    overUnder: number | null;
    pickedSide: "home" | "away";
    pickedOu: "over" | "under" | null;
    atsResult: BlitzPickResult;
    ouResult: BlitzPickResult;
  }> = [];

  for (const p of rawPicks) {
    const gameId = String(p.game_id ?? "");
    const gameKey = Number(gameId);
    const sched = Number.isFinite(gameKey) ? scheduleByKey.get(gameKey) : undefined;
    const spreadHome = Number(p.spread_home ?? 0);
    const overUnder = p.over_under !== null && p.over_under !== undefined ? Number(p.over_under) : null;
    const pickedSide = (p.picked_side === "home" ? "home" : "away") as "home" | "away";
    const pickedOu =
      p.picked_ou === "over" || p.picked_ou === "under" ? p.picked_ou : null;
    let atsResult = (typeof p.ats_result === "string" ? p.ats_result : "pending") as BlitzPickResult;
    let ouResult = (typeof p.ou_result === "string" ? p.ou_result : "pending") as BlitzPickResult;

    if (atsResult === "pending" && sched && sched.played && typeof sched.home.score === "number" && typeof sched.away.score === "number") {
      const graded = gradePvpPick(
        { spreadHome, overUnder, pickedSide, pickedOu },
        { played: true, homeScore: sched.home.score, awayScore: sched.away.score },
      );
      atsResult = graded.ats;
      ouResult = graded.ou;
    }

    const pWeekIdx = Number(p.week_index ?? 0);
    if (pWeekIdx < episodeWeekIndex) {
      gradedPicksInMemory.push({
        gameId,
        weekLabel: formatGranularWeekLabel(pWeekIdx),
        homeTeam: String(p.home_team_name ?? ""),
        awayTeam: String(p.away_team_name ?? ""),
        homeCoach: typeof p.home_coach_name === "string" ? p.home_coach_name : null,
        awayCoach: typeof p.away_coach_name === "string" ? p.away_coach_name : null,
        spreadHome,
        overUnder,
        pickedSide,
        pickedOu,
        atsResult,
        ouResult,
      });
    }
  }

  let snapshotPlayerStatsCache: Array<Record<string, unknown>> | null = null;
  async function hasSnapshotPlayerStatsFallback(): Promise<boolean> {
    if (snapshotPlayerStatsCache === null) {
      snapshotPlayerStatsCache = await sources.listPeriodSnapshots(seasonYear, "player-stats").catch(recordSourceError("listPeriodSnapshots", []));
    }
    return snapshotPlayerStatsCache.length >= 2 && Boolean(tryDecompressSnapshot(snapshotPlayerStatsCache[0]));
  }

  async function buildDeepDive(row: DynastyScheduleRow, weekIndex: number): Promise<PvpDeepDiveGame> {
    const weekLabel = formatInGameWeekLabel(weekIndex);
    const awayCoach = resolveCoachName(row.away.user_id, row.away.team_key, row.away.user_name, coaches);
    const homeCoach = resolveCoachName(row.home.user_id, row.home.team_key, row.home.user_name, coaches);
    allowedNamesSet.add(row.away.team);
    allowedNamesSet.add(row.home.team);
    if (awayCoach) allowedNamesSet.add(awayCoach);
    if (homeCoach) allowedNamesSet.add(homeCoach);

    const gameResp: DynastyGameResponse | null = await sources.getGame(row.key);
    const normBox = gameResp?.box_score
      ? normalizeGameBoxScore(
          gameResp.box_score,
          row.home.team_key,
          row.home.team,
          row.away.team_key,
          row.away.team,
          rawRosters,
        )
      : null;

    let boxScoreSource: PvpDeepDiveGame["boxScoreSource"] = "getGame";
    if (!normBox) {
      const hasSnap = await hasSnapshotPlayerStatsFallback();
      if (hasSnap) {
        boxScoreSource = "snapshot_delta";
      } else {
        boxScoreSource = "unavailable";
        unavailable.push({ section: "box_score:" + row.key, reason: "getGame and snapshot delta unavailable" });
      }
    } else {
      for (const n of normBox.playerNames) {
        playerNamesSet.add(n);
        allowedNamesSet.add(n);
      }
    }

    const eloMatches = rawEloHistory.filter((h) => String(h.game_key) === String(row.key));
    let elo: PvpDeepDiveGame["elo"] = null;
    if (eloMatches.length > 0) {
      const findSide = (coachName: string) =>
        eloMatches.find((h) => String(h.player_key ?? "").toLowerCase().includes(coachName.toLowerCase()));
      const awayE = awayCoach ? findSide(awayCoach) : undefined;
      const homeE = homeCoach ? findSide(homeCoach) : undefined;
      if (awayE || homeE) {
        elo = {
          awayBefore: awayE ? Math.round(Number(awayE.rating_before)) : null,
          awayAfter: awayE ? Math.round(Number(awayE.rating_after)) : null,
          homeBefore: homeE ? Math.round(Number(homeE.rating_before)) : null,
          homeAfter: homeE ? Math.round(Number(homeE.rating_after)) : null,
          awayWinProb: awayE ? Math.round(Number(awayE.win_probability) * 100) : null,
          homeWinProb: homeE ? Math.round(Number(homeE.win_probability) * 100) : null,
        };
      }
    }

    const gameRecords = rawRecordEvents
      .filter((ev) => String(ev.game_key ?? "") === String(row.key))
      .map((ev) => ({
        label: String(ev.record_key ?? ""),
        holder: String(ev.holder_player_name ?? ev.holder_team_name ?? ev.holder_user_name ?? ""),
        value: String(ev.display_value ?? ev.new_value ?? ""),
        eventKind: String(ev.event_kind ?? "broken"),
      }))
      .filter((r) => !isSyncName(r.holder));

    const pickMatch = gradedPicksInMemory.find((p) => p.gameId === String(row.key));

    const overtime = determineOvertime(normBox ? gameResp?.box_score : null, row, gameResp);

    return {
      gameKey: row.key,
      weekIndex,
      weekLabel,
      date: row.date ?? null,
      awayTeam: row.away.team,
      awayTeamKey: row.away.team_key,
      awayCoach,
      awayRankAtGame: row.away.rank_at_game ?? normBox?.awayTeam.rank ?? null,
      homeTeam: row.home.team,
      homeTeamKey: row.home.team_key,
      homeCoach,
      homeRankAtGame: row.home.rank_at_game ?? normBox?.homeTeam.rank ?? null,
      awayScore: typeof row.away.score === "number" ? row.away.score : normBox?.awayTeam.score ?? 0,
      homeScore: typeof row.home.score === "number" ? row.home.score : normBox?.homeTeam.score ?? 0,
      overtime,
      quarters: normBox ? { away: normBox.awayTeam.quarters, home: normBox.homeTeam.quarters } : null,
      teamBox: normBox ? { away: normBox.awayTeam, home: normBox.homeTeam } : null,
      topPlayers: normBox ? { away: normBox.awayPlayers, home: normBox.homePlayers } : null,
      elo,
      h2hBefore: [],
      recordsSet: gameRecords,
      vinnyPick: pickMatch
        ? {
            spreadHome: pickMatch.spreadHome,
            overUnder: pickMatch.overUnder,
            pickedSide: pickMatch.pickedSide,
            pickedOu: pickMatch.pickedOu,
            atsResult: pickMatch.atsResult,
            ouResult: pickMatch.ouResult,
          }
        : null,
      boxScoreSource,
    };
  }

  const lastPvpGames = await Promise.all(lastPvpWeekRows.map((p) => buildDeepDive(p.row, p.weekIndex)));
  for (const g of lastPvpGames) {
    if (!g.topPlayers) continue;
    for (const side of ["away", "home"] as const) {
      for (const lines of Object.values(g.topPlayers[side])) {
        for (const player of lines) {
          if (player.position && /[A-Za-z]/.test(player.position)) continue;
          const roster = rawRosters.find((r) => {
            if (Number(r.team_key) !== player.teamKey || !r.position || !/[A-Za-z]/.test(String(r.position))) return false;
            const full = [r.first_name, r.last_name].filter(Boolean).join(" ").trim();
            return (player.key !== 0 && Number(r.key ?? r.player_key) === player.key) ||
              r.name === player.fullName || (full !== "" && full === player.fullName);
          });
          if (roster?.position) player.position = String(roster.position);
        }
      }
    }
  }

  const conferenceGroups = new Map<string, Array<NonNullable<FactSheet["conferenceStandings"]>[number]["teams"][number] & { sort: number[] }>>();
  for (const st of rawStandings) {
    const conference = typeof st.conference === "string" ? st.conference.trim() : "";
    const name = typeof st.name === "string" ? st.name.trim() : "";
    if (!conference || !name) continue;
    const wins = Number(st.wins ?? st.overall_wins ?? NaN);
    const losses = Number(st.losses ?? st.overall_losses ?? NaN);
    if (!Number.isFinite(wins) || !Number.isFinite(losses)) continue;
    const confParts = typeof st.conference_record === "string" ? st.conference_record.split("-").map(Number) : [];
    const cw = confParts.length >= 2 && Number.isFinite(confParts[0]) ? confParts[0] : 0;
    const cl = confParts.length >= 2 && Number.isFinite(confParts[1]) ? confParts[1] : 0;
    const key = Number(st.team_key ?? st.teamKey ?? st.key);
    const coach = coachSummaries.find((c) => c.teamKey === key);
    const group = conferenceGroups.get(conference) ?? [];
    group.push({
      name,
      coach: coach?.preferredName ?? null,
      record: wins + "-" + losses,
      sort: [
        cw + cl > 0 ? cw / (cw + cl) : 0,
        wins + losses > 0 ? wins / (wins + losses) : 0,
        wins,
      ],
    });
    conferenceGroups.set(conference, group);
  }
  const conferenceStandings: NonNullable<FactSheet["conferenceStandings"]> = [];
  for (const [conference, group] of conferenceGroups) {
    group.sort((a, b) => b.sort[0] - a.sort[0] || b.sort[1] - a.sort[1] || b.sort[2] - a.sort[2] || a.name.localeCompare(b.name));
    const human = group.some((t) => t.coach);
    const selected = group.filter((t, i) => i < (human ? 2 : 1) || Boolean(t.coach));
    conferenceStandings.push({
      conference,
      teams: selected.map(({ name, coach, record }) => ({ name, coach, record })),
    });
  }
  conferenceStandings.sort((a, b) => {
    const ah = a.teams.some((t) => t.coach) ? 0 : 1;
    const bh = b.teams.some((t) => t.coach) ? 0 : 1;
    return ah - bh || a.conference.localeCompare(b.conference);
  });
  const pvpHistory = await Promise.all(earlierPvpRows.map((p) => buildDeepDive(p.row, p.weekIndex)));

  async function buildPreviewSide(
    teamKey: number,
    teamName: string,
    memberUserId: number,
    rawUserName: string | null | undefined,
    homeOrAway: "home" | "away",
    rankAtGame: number | null | undefined,
  ): Promise<PreviewTeamSide> {
    const coach = resolveCoachName(memberUserId, teamKey, rawUserName, coaches);
    allowedNamesSet.add(teamName);
    if (coach) allowedNamesSet.add(coach);

    const coachSummary = coachSummaries.find((c) => c.teamKey === teamKey);
    const teamAnalytics = rawTeamAnalytics.find((r) => Number(r.team_id) === teamKey) ?? null;

    const compactTeamStats = teamAnalytics
      ? {
          gamesPlayed: Number(teamAnalytics.games_played ?? 0),
          pointsForPerGame: teamAnalytics.points_for_per_game !== null ? Number(teamAnalytics.points_for_per_game) : null,
          pointsAgainstPerGame: teamAnalytics.points_against_per_game !== null ? Number(teamAnalytics.points_against_per_game) : null,
          offTotalYards: teamAnalytics.off_total_yards !== null ? Number(teamAnalytics.off_total_yards) : null,
          offPassYards: teamAnalytics.off_pass_yards !== null ? Number(teamAnalytics.off_pass_yards) : null,
          offRushYards: teamAnalytics.off_rush_yards !== null ? Number(teamAnalytics.off_rush_yards) : null,
          turnoverMargin: teamAnalytics.turnover_margin !== null ? Number(teamAnalytics.turnover_margin) : null,
        }
      : null;

    const teamPlayers = rawPlayerAnalytics.filter((p) => Number(p.team_id) === teamKey);
    const seasonPlayerLeaders: Array<{ name: string; position: string; statLine: string }> = [];
    for (const p of teamPlayers.slice(0, 8)) {
      const pName = String(p.player_name ?? "").trim();
      const pos = String(p.position ?? p.position_group ?? "").trim();
      if (!pName) continue;
      playerNamesSet.add(pName);
      allowedNamesSet.add(pName);
      const sj = (p.stats_json && typeof p.stats_json === "object" ? p.stats_json : {}) as Record<string, unknown>;
      const parts: string[] = [];
      const passYds = Number(sj.passYards ?? sj.passing_yards ?? p.pass_yards ?? 0);
      const passTd = Number(p.pass_td ?? sj.passTD ?? 0);
      const passInt = Number(p.pass_int ?? sj.passINT ?? 0);
      if (passYds > 0 || passTd > 0) {
        parts.push((passYds > 0 ? passYds + " pass yds, " : "") + passTd + " TD, " + passInt + " INT");
      }
      const rushYds = Number(sj.rushYards ?? sj.rushing_yards ?? p.rb_scrimmage_yards ?? 0);
      const rushTd = Number(sj.rushTD ?? sj.rushing_tds ?? 0);
      if (rushYds > 0) {
        parts.push(rushYds + " rush/scrim yds" + (rushTd > 0 ? ", " + rushTd + " TD" : ""));
      }
      const recYds = Number(sj.receivingYards ?? sj.receiving_yards ?? 0);
      const rec = Number(sj.receiveReceptions ?? sj.receptions ?? 0);
      const recTd = Number(sj.receiveTouchdowns ?? sj.receiving_tds ?? 0);
      if (recYds > 0) {
        parts.push((rec > 0 ? rec + " rec, " : "") + recYds + " rec yds" + (recTd > 0 ? ", " + recTd + " TD" : ""));
      } else if (Number(p.wr_yards_per_game ?? 0) > 0) {
        parts.push(p.wr_yards_per_game + " rec yds/g");
      }
      if (Number(p.def_sacks_per_game ?? 0) > 0 || Number(p.def_ints_per_game ?? 0) > 0) {
        parts.push((p.def_sacks_per_game ?? 0) + " sacks/g, " + (p.def_ints_per_game ?? 0) + " INT/g");
      }
      if (parts.length > 0) {
        seasonPlayerLeaders.push({ name: pName, position: pos, statLine: parts.join("; ") });
      }
    }

    const apiTeamSched = await sources.getTeamSchedule(teamKey, seasonYear);
    const teamSched =
      apiTeamSched.length > 0
        ? apiTeamSched
        : rawSchedule.filter((g) => g.home.team_key === teamKey || g.away.team_key === teamKey);
    const completedTeamGames = teamSched
      .filter((g) => g.played && normalizeScheduleWeekIndexLocal(g.displayed_week, g.week) < episodeWeekIndex)
      .sort((a, b) => normalizeScheduleWeekIndexLocal(b.displayed_week, b.week) - normalizeScheduleWeekIndexLocal(a.displayed_week, a.week))
      .slice(0, 3);

    const lastGames: RecentGameSummary[] = [];
    for (const g of completedTeamGames) {
      const isHome = g.home.team_key === teamKey;
      const myScore = isHome ? Number(g.home.score ?? 0) : Number(g.away.score ?? 0);
      const oppScore = isHome ? Number(g.away.score ?? 0) : Number(g.home.score ?? 0);
      const oppName = isHome ? g.away.team : g.home.team;
      allowedNamesSet.add(oppName);
      let topPerformers: string[] = [];
      const gameDetail = await sources.getGame(g.key);
      if (gameDetail?.box_score) {
        const norm = normalizeGameBoxScore(
          gameDetail.box_score,
          g.home.team_key,
          g.home.team,
          g.away.team_key,
          g.away.team,
          rawRosters,
        );
        if (norm) {
          for (const n of norm.playerNames) {
            playerNamesSet.add(n);
            allowedNamesSet.add(n);
          }
          topPerformers = extractTopPerformersSummary(isHome ? norm.homePlayers : norm.awayPlayers, 3);
        }
      }
      lastGames.push({
        gameKey: g.key,
        weekLabel: formatGranularWeekLabel(normalizeScheduleWeekIndexLocal(g.displayed_week, g.week)),
        opponent: oppName,
        homeOrAway: isHome ? "home" : "away",
        teamScore: myScore,
        opponentScore: oppScore,
        result: myScore > oppScore ? "W" : myScore < oppScore ? "L" : "T",
        topPerformers,
      });
    }

    const injuries = rawRosters
      .filter((r: DynastyRosterPlayer) => r.team_key === teamKey && r.injured === true)
      .slice(0, 5)
      .map((r) => {
        const pName = String(r.name ?? [r.first_name, r.last_name].filter(Boolean).join(" ")).trim();
        if (pName) {
          playerNamesSet.add(pName);
          allowedNamesSet.add(pName);
        }
        return {
          name: pName,
          position: String(r.position ?? ""),
          status: String(r.injury_status ?? "injured"),
        };
      });

    const recentEloMoves = rawEloHistory
      .filter((h) => coach && String(h.player_key ?? "").toLowerCase().includes(coach.toLowerCase()))
      .slice(-3)
      .map((h) => ({
        weekLabel: String(h.week_label ?? ""),
        opponent: String(h.opponent_key ?? ""),
        delta: Math.round(Number(h.rating_after ?? 0) - Number(h.rating_before ?? 0)),
        ratingAfter: Math.round(Number(h.rating_after ?? 0)),
      }));

    return {
      team: teamName,
      teamKey,
      coach,
      memberUserId,
      homeOrAway,
      record: coachSummary?.record ?? null,
      apRank: coachSummary?.apRank ?? (typeof rankAtGame === "number" && rankAtGame > 0 ? rankAtGame : null),
      elo: coachSummary?.elo ?? null,
      eloRank: coachSummary?.eloRank ?? null,
      recentEloMoves,
      seasonTeamStats: compactTeamStats,
      seasonPlayerLeaders: seasonPlayerLeaders.slice(0, 5),
      lastGames,
      injuries,
    };
  }

  function findStoredVinnyLine(gameKey: number): PvpPreviewGame["vinnyLine"] {
    const dbPick = rawPicks.find((p) => String(p.game_id) === String(gameKey));
    if (dbPick) {
      const spreadHome = Number(dbPick.spread_home ?? 0);
      const overUnder = dbPick.over_under !== null && dbPick.over_under !== undefined ? Number(dbPick.over_under) : null;
      const pickedSide = dbPick.picked_side === "home" ? "home" : "away";
      const pickedTeam = pickedSide === "home" ? String(dbPick.home_team_name ?? "") : String(dbPick.away_team_name ?? "");
      const favTeam = spreadHome < 0 ? String(dbPick.home_team_name ?? "") : String(dbPick.away_team_name ?? "");
      const pickedOu = dbPick.picked_ou === "over" || dbPick.picked_ou === "under" ? dbPick.picked_ou : null;
      return {
        spreadHome,
        overUnder,
        favoriteTeam: favTeam,
        pickedSide,
        pickedTeam,
        pickedOu,
        note:
          pickedTeam +
          " " +
          (pickedSide === "home" ? (spreadHome > 0 ? "+" + spreadHome : String(spreadHome)) : (-spreadHome > 0 ? "+" + -spreadHome : String(-spreadHome))) +
          (pickedOu && overUnder ? " and the " + pickedOu + " " + overUnder : ""),
      };
    }

    const board = storedPacket?.bettingBoard as Record<string, unknown> | undefined;
    const headlineBoard = Array.isArray(board?.pvpHeadlineBoard) ? (board.pvpHeadlineBoard as Array<Record<string, unknown>>) : [];
    const match = headlineBoard.find((l) => String(l.gameId) === String(gameKey));
    if (match) {
      const spreadHome = typeof match.spreadHome === "number" ? match.spreadHome : null;
      const overUnder = typeof match.overUnder === "number" ? match.overUnder : null;
      const pickedSide = match.pickedSide === "home" || match.pickedSide === "away" ? match.pickedSide : null;
      const pickedTeam = typeof match.pickedTeamName === "string" ? match.pickedTeamName : null;
      const favTeam =
        spreadHome !== null
          ? spreadHome < 0
            ? String(match.homeTeamName ?? "")
            : String(match.awayTeamName ?? "")
          : null;
      const pickedOu = match.pickedOu === "over" || match.pickedOu === "under" ? match.pickedOu : null;
      return {
        spreadHome,
        overUnder,
        favoriteTeam: favTeam,
        pickedSide,
        pickedTeam,
        pickedOu,
        note: typeof match.vinnyNote === "string" ? match.vinnyNote : null,
      };
    }
    return null;
  }

  const previewGames: PvpPreviewGame[] = [];
  for (const p of previewRows) {
    const row = p.row;
    const weekLabel = formatInGameWeekLabel(p.weekIndex);
    const [awaySide, homeSide] = await Promise.all([
      buildPreviewSide(row.away.team_key, row.away.team, Number(row.away.user_id ?? 0), row.away.user_name, "away", row.away.rank_at_game),
      buildPreviewSide(row.home.team_key, row.home.team, Number(row.home.user_id ?? 0), row.home.user_name, "home", row.home.rank_at_game),
    ]);

    const h2hMeetings = pvpRows
      .filter((other) => {
        if (other.row.key === row.key || !other.row.played || other.weekIndex >= episodeWeekIndex) return false;
        const users = new Set([other.row.home.user_id, other.row.away.user_id]);
        return users.has(row.home.user_id) && users.has(row.away.user_id);
      })
      .map((m) => ({
        weekLabel: formatGranularWeekLabel(m.weekIndex),
        summary:
          m.row.away.team +
          " " +
          String(m.row.away.score ?? 0) +
          " at " +
          m.row.home.team +
          " " +
          String(m.row.home.score ?? 0),
      }));

    const scoutingFacts: string[] = [];
    const packetScouting = Array.isArray(storedPacket?.scoutingReports)
      ? (storedPacket.scoutingReports as Array<Record<string, unknown>>)
      : [];
    const scoutMatch = packetScouting.find((s) => String(s.gameId ?? s.gameKey) === String(row.key));
    if (scoutMatch && typeof scoutMatch.summary === "string") {
      scoutingFacts.push(scoutMatch.summary.slice(0, 220));
    }

    previewGames.push({
      gameKey: row.key,
      ...(typeof row.bowl_name === "string" && row.bowl_name.trim() ? { bowlName: row.bowl_name.trim() } : {}),
      weekIndex: p.weekIndex,
      weekLabel,
      away: awaySide,
      home: homeSide,
      h2hThisSeason: h2hMeetings,
      h2hNote:
        h2hMeetings.length > 0
          ? "Met " + h2hMeetings.length + " time(s) this season."
          : awaySide.team + " and " + homeSide.team + " have not met this season.",
      vinnyLine: findStoredVinnyLine(row.key),
      scoutingFacts,
      excludedCompletedResult: Boolean(row.played),
    });
  }

  const coachTeamKeys = new Set(coachSummaries.map((c) => c.teamKey));
  const otherResults = rawSchedule
    .filter((g) => {
      if (!g.played || isPvpRow(g)) return false;
      const wIdx = normalizeScheduleWeekIndexLocal(g.displayed_week, g.week);
      if (wIdx < lastPvpWeekIndex || wIdx > episodeWeekIndex) return false;
      return coachTeamKeys.has(g.home.team_key) || coachTeamKeys.has(g.away.team_key);
    })
    .slice(0, 12)
    .map((g) => {
      const wIdx = normalizeScheduleWeekIndexLocal(g.displayed_week, g.week);
      const involvedCoaches: string[] = [];
      const ac = resolveCoachName(g.away.user_id, g.away.team_key, g.away.user_name, coaches);
      const hc = resolveCoachName(g.home.user_id, g.home.team_key, g.home.user_name, coaches);
      if (ac) involvedCoaches.push(ac);
      if (hc) involvedCoaches.push(hc);
      allowedNamesSet.add(g.away.team);
      allowedNamesSet.add(g.home.team);
      return {
        weekLabel: formatGranularWeekLabel(wIdx),
        awayTeam: g.away.team,
        awayScore: Number(g.away.score ?? 0),
        homeTeam: g.home.team,
        homeScore: Number(g.home.score ?? 0),
        coaches: involvedCoaches,
      };
    });

  const recordItems: FactSheet["records"]["items"] = [];
  for (const ev of rawRecordEvents.slice(0, 6)) {
    const holder = String(ev.holder_player_name ?? ev.holder_team_name ?? ev.holder_user_name ?? "").trim();
    if (!holder || isSyncName(holder)) continue;
    allowedNamesSet.add(holder);
    const kind = String(ev.event_kind ?? "broken");
    recordItems.push({
      label: String(ev.record_key ?? ""),
      holder,
      value: String(ev.display_value ?? ev.new_value ?? ""),
      weekLabel: typeof ev.week_label === "string" ? ev.week_label : null,
      status: kind === "tied" ? "tied" : "broken",
    });
  }
  for (const rec of rawRecords.slice(0, 6)) {
    const holder = String(rec.holder_player_name ?? rec.holder_team_name ?? rec.holder_user_name ?? "").trim();
    if (!holder || isSyncName(holder)) continue;
    allowedNamesSet.add(holder);
    recordItems.push({
      label: String(rec.display_label ?? rec.record_key ?? ""),
      holder,
      value: String(rec.display_value ?? rec.current_value ?? ""),
      weekLabel: null,
      status: "standing",
    });
  }

  const seasonRecord = computeSeasonRecord(gradedPicksInMemory);
  const upcomingLines = previewGames
    .map((g) => ({
      gameKey: g.gameKey,
      matchup: g.away.team + " at " + g.home.team,
      awayCoach: g.away.coach,
      homeCoach: g.home.coach,
      line: g.vinnyLine,
    }))
    .filter((l) => l.line !== null);

  const memoryEpisodes = rawMemory.slice(0, 4).map((m) => ({
    weekLabel: formatGranularWeekLabel(Number(m.week_index ?? 0)),
    summaryBullets: m.summary_bullets ?? [],
  }));
  const narratives = rawNarratives
    .slice(0, 6)
    .map((n) => ({
      subject: n.subject_coach_name ?? null,
      type: n.narrative_type ?? "storyline",
      title: n.title ?? "",
      detail: n.detail ?? "",
    }))
    .filter((n) => !isSyncName(String(n.subject ?? "")) && !isSyncName(String(n.detail ?? "")));
  const hostTakes = rawHostTakes
    .slice(0, 6)
    .map((t) => ({
      speaker: t.speaker ?? "moe",
      subject: t.subject_coach_name ?? null,
      stance: t.stance_text ?? "",
      outcome: t.outcome_status ?? "open",
      receipt: t.receipt_note ?? null,
    }))
    .filter((t) => !isSyncName(String(t.subject ?? "")) && !isSyncName(String(t.stance ?? "")));

  const dailyDriveFacts = extractDailyDriveFacts(rawDailyDrive);

  const draftSheet: FactSheet = {
    version: 1,
    mode,
    seasonYear,
    episodeWeekIndex,
    episodeWeekLabel,
    perspective: {
      asOfPeriodId: null,
      previewTreatsUnplayedAsUpcoming: true,
    },
    coaches: coachSummaries,
    ...(conferenceStandings.length > 0 ? { conferenceStandings } : {}),
    weekFraming: {
      framing: specialWeekFraming(episodeWeekIndex),
      byes: detectByes(episodeWeekIndex, coachSummaries, rawSchedule, (row) => normalizeScheduleWeekIndexLocal(row.displayed_week, row.week)),
    },
    lastPvpWeek: {
      weekIndex: lastPvpWeekIndex,
      weekLabel: formatInGameWeekLabel(lastPvpWeekIndex),
      games: lastPvpGames,
    },
    pvpHistory,
    thisWeekPvp: {
      weekIndex: previewRows[0]?.weekIndex ?? episodeWeekIndex,
      weekLabel: formatInGameWeekLabel(previewRows[0]?.weekIndex ?? episodeWeekIndex),
      games: previewGames,
      lookahead,
    },
    otherResults,
    records: {
      available: recordItems.length > 0,
      items: recordItems.slice(0, 10),
    },
    vinny: {
      gradedPicks: gradedPicksInMemory,
      seasonRecord,
      upcomingLines,
      ledger: storedPacket?.vinny ?? null,
    },
    memory: {
      available: memoryEpisodes.length > 0 || narratives.length > 0 || hostTakes.length > 0,
      recentEpisodes: memoryEpisodes,
      narratives,
      hostTakes,
    },
    dailyDrive: {
      available: dailyDriveFacts.length > 0,
      facts: dailyDriveFacts,
    },
    bits: { mode: mode === "showcase" ? "all" : "single", selected: [], skipped: [] },
    unavailable,
    allowedNumbers: [],
    allowedNames: [],
    playerNames: [],
  };

  const resolver = createInitialNameResolver(rawRosters);
  Object.assign(draftSheet, replaceInitialPlayerNames(draftSheet, resolver));
  draftSheet.bits = replaceInitialPlayerNames(selectBitsForSheet(draftSheet, mode), resolver);
  if (mode === "week") {
    const episodeKey = input.episodeKey ?? String(seasonYear) + ":" + episodeWeekIndex;
    const rushmoreRows = sources.listRushmoreResults
      ? await sources.listRushmoreResults().catch(recordSourceError("listRushmoreResults", []))
      : [];
    const pickemPicks = sources.listPickemPicks
      ? await sources.listPickemPicks(seasonYear).catch(recordSourceError("listPickemPicks", []))
      : [];
    const history = sources.loadDynastyHistory
      ? await sources.loadDynastyHistory().catch(recordSourceError("loadDynastyHistory", null))
      : null;
    const ledger = storedPacket?.vinny && typeof storedPacket.vinny === "object"
      ? (storedPacket.vinny as Record<string, unknown>)
      : null;
    const seasonInput = {
      episodeWeekIndex,
      coaches: coachSummaries,
      coachRows: coaches,
      schedule: rawSchedule,
      standings: rawStandings,
      eloHistory: rawEloHistory,
      teamAnalytics: rawTeamAnalytics,
      playerAnalytics: rawPlayerAnalytics,
      recordEvents: rawRecordEvents,
      vinnyPicks: rawPicks,
      pickemPicks,
      futures: ledger?.futures ?? null,
      history,
      weekOf: (row: DynastyScheduleRow) => normalizeScheduleWeekIndexLocal(row.displayed_week, row.week),
      coachOf: (side: DynastyScheduleRow["home"]) =>
        resolveCoachName(side.user_id, side.team_key, side.user_name, coaches),
    };
    const season = buildSeasonDynastySection(seasonInput);
    const selected = liveBitIds(draftSheet);
    const topic = nextRushmoreTopic(rushmoreRows.map((row) => row.topic));
    draftSheet.liveBits = {
      selected,
      episodeKey,
      hotSeat: season.hotSeat,
      rushmore: selected.includes(RUSHMORE_BIT)
        ? {
            topic: topic.title,
            kind: topic.kind,
            candidates: topic.kind === "dynasty" ? rushmoreCandidatePool(topic.title, seasonInput, season) : [],
            lotteryOrder: rushmoreLotteryOrder(episodeKey),
            standings: formatRushmoreStandings(rushmoreStandings(rushmoreRows)),
          }
        : null,
      season,
    };
    draftSheet.bits = {
      mode: "single",
      selected: selected.map((id) => ({ id, name: bitName(id), description: bitName(id), facts: {} })),
      skipped: [],
    };
  }
  draftSheet.playerNames = Array.from(playerNamesSet).sort();
  draftSheet.allowedNames = replaceInitialPlayerNames(Array.from(allowedNamesSet).sort(), resolver);
  draftSheet.playerNames = replaceInitialPlayerNames(draftSheet.playerNames, resolver);
  draftSheet.allowedNumbers = collectAllowedNumbers(draftSheet);

  for (const entry of sources.sourceErrors?.slice(startInternalErrors) ?? []) {
    sourceErrors.push(entry);
  }
  return draftSheet;
}


type CompactObject = Record<string, unknown>;

function compactObject(value: unknown): CompactObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as CompactObject) : {};
}

function compactRecord(record: string | null | undefined): string {
  if (!record) return "record unavailable";
  const parts = record.split("-");
  if (parts.length < 2) return record;
  const [wins, losses, ties] = parts.map(Number);
  const spoken = (n: number) => (n === 0 ? "oh" : numberToSpoken(n));
  return spoken(wins) + " and " + spoken(losses) +
    (ties ? " and " + spoken(ties) : "");
}

function compactQuantity(value: number, singular: string, plural = singular + "s"): string {
  return numberToSpoken(value) + " " + (Math.abs(value) === 1 ? singular : plural);
}

function compactPlayer(team: string, coach: string | null | undefined): string {
  return coach ? team + " (" + coach + ")" : team;
}

function compactSpread(value: number): string {
  if (value === 0) return "even";
  return (value < 0 ? "minus " : "plus ") + numberToSpoken(Math.abs(value));
}

function compactStandouts(players: TeamTopPlayers | undefined, limit: number): Array<{ name: string; position: string; line: string; text: string }> {
  if (!players || limit <= 0) return [];
  const out: Array<{ name: string; position: string; line: string; text: string }> = [];
  const seen = new Set<string>();
  const categories = ["passing", "rushing", "receiving", "defense", "kicking"] as const;
  const fallback = {
    passing: "QB",
    rushing: "HB",
    receiving: "WR",
    defense: "defense",
    kicking: "K",
  };
  for (const category of categories) {
    for (const p of players[category] ?? []) {
      if (out.length >= limit) return out;
      const id = String(p.key || p.fullName);
      if (seen.has(id)) continue;
      let line = "";
      if (category === "passing" && p.passing) {
        const s = p.passing;
        line = numberToSpoken(s.comp) + " of " + numberToSpoken(s.att) + " passing for " + compactQuantity(s.yards, "yard") +
          ", " + compactQuantity(s.td, "touchdown") + ", " + compactQuantity(s.int, "interception");
      } else if (category === "rushing" && p.rushing) {
        const s = p.rushing;
        line = compactQuantity(s.att, "carry", "carries") + " for " + compactQuantity(s.yards, "yard") +
          " and " + compactQuantity(s.td, "touchdown");
      } else if (category === "receiving" && p.receiving) {
        const s = p.receiving;
        line = compactQuantity(s.rec, "reception") + " for " + compactQuantity(s.yards, "yard") +
          " and " + compactQuantity(s.td, "touchdown");
      } else if (category === "defense" && p.defense) {
        const s = p.defense;
        line = compactQuantity(s.tackles, "tackle");
        if (s.sacks) line += ", " + compactQuantity(s.sacks, "sack");
        if (s.int) line += ", " + compactQuantity(s.int, "interception");
      } else if (category === "kicking" && p.kicking) {
        line = numberToSpoken(p.kicking.fgm) + " of " + numberToSpoken(p.kicking.fga) + " field goals";
      }
      if (!line) continue;
      seen.add(id);
      const position = p.position && /[A-Za-z]/.test(p.position) ? p.position : fallback[category];
      const name = p.fullName || p.shortName;
      out.push({ name, position, line, text: name + ", " + position + ", " + line });
      break;
    }
  }
  return out;
}


function renderSeasonAndBits(sheet: FactSheet): string {
  const season = sheet.liveBits?.season;
  const lines: string[] = ["Season and dynasty"];
  if (season) {
    for (const c of season.coaches) {
      const bits = [
        c.team + " (" + c.coach + ")",
        "record " + compactRecord(c.record),
        c.streak,
        c.pointsFor !== null && c.pointsAgainst !== null
          ? "points for " + c.pointsFor + ", points against " + c.pointsAgainst
          : "",
        c.eloRank !== null ? "Elo rank " + c.eloRank : "",
        c.apRank !== null ? "AP rank " + c.apRank : "",
      ].filter(Boolean);
      lines.push(bits.join(", ") + ".");
    }
    for (const race of season.conferenceRaces) {
      lines.push(race.conference + " race: " + race.lines.join("; ") + ".");
    }
    if (season.recordsBroken.length > 0) {
      lines.push("Records broken this season: " + season.recordsBroken.join("; ") + ".");
    }
    lines.push(...season.dynastyHistory.map((line) => line + (line.endsWith(".") ? "" : ".")));
    if (season.futures.length > 0) lines.push("Futures: " + season.futures.join("; ") + ".");
  }
  let seasonText = lines.join("\n");
  const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
  while (words(seasonText) > 300 && lines.length > 2) {
    lines.pop();
    seasonText = lines.join("\n");
  }

  const bitLines: string[] = ["Bits"];
  const selected = sheet.liveBits?.selected ?? [];
  for (const id of selected) {
    bitLines.push("## BIT " + id);
    if (id === "hot_seat_cool_throne") {
      bitLines.push("Hot seat and cool throne material");
      bitLines.push("Hot seat:");
      const hot = sheet.liveBits?.hotSeat.hot ?? [];
      bitLines.push(...(hot.length > 0 ? hot.map((line) => line + ".") : ["No hot seat candidates from the data."]));
      bitLines.push("Cool throne:");
      const cool = sheet.liveBits?.hotSeat.cool ?? [];
      bitLines.push(...(cool.length > 0 ? cool.map((line) => line + ".") : ["No cool throne candidates from the data."]));
    }
    if (id === "mount_rushmore" && sheet.liveBits?.rushmore) {
      const rush = sheet.liveBits.rushmore;
      bitLines.push("Topic: " + rush.topic + ".");
      bitLines.push("Lottery order: " + rush.lotteryOrder.join(", "));
      bitLines.push("Running standings: " + rush.standings + ".");
      if (rush.candidates.length > 0) {
        bitLines.push("Candidates: " + rush.candidates.join("; ") + ".");
      }
    }
  }
  if (selected.length === 0) bitLines.push("None this episode.");
  return seasonText + "\n\n" + bitLines.join("\n");
}

/** Render the live writer's compact, plain text fact sheet without any model calls. */
export function renderCompactFactSheet(sheet: FactSheet): string {
  const previousIndex = previousGameWeekIndex(sheet.episodeWeekIndex);
  const previousLabel = previousIndex !== null ? formatInGameWeekLabel(previousIndex) : "unavailable";
  const endOfSeason = sheet.episodeWeekIndex === 22;
  const ledger = compactObject(sheet.vinny.ledger);

  const teamNames = new Map<number, string>();
  for (const c of sheet.coaches) if (c.team) teamNames.set(c.teamKey, c.team);
  for (const g of [...sheet.pvpHistory, ...sheet.lastPvpWeek.games]) {
    if (!teamNames.has(g.awayTeamKey)) teamNames.set(g.awayTeamKey, g.awayTeam);
    if (!teamNames.has(g.homeTeamKey)) teamNames.set(g.homeTeamKey, g.homeTeam);
  }
  for (const g of sheet.thisWeekPvp.games) {
    if (!teamNames.has(g.away.teamKey)) teamNames.set(g.away.teamKey, g.away.team);
    if (!teamNames.has(g.home.teamKey)) teamNames.set(g.home.teamKey, g.home.team);
  }

  const recordFor = (teamKey: number, coach: string): string => {
    const c =
      sheet.coaches.find((entry) => entry.teamKey === teamKey) ??
      sheet.coaches.find((entry) => entry.preferredName === coach);
    return compactRecord(c?.record);
  };

  const graded = sheet.vinny.gradedPicks.map(compactObject);
  const recentGraded = graded.filter((p) => p.weekLabel === previousLabel);

  const render = (limits: { players: number; conferences: "all" | "human" | "none"; teamStats: boolean }): string => {
    const last: string[] = ["Last week's human games" + (previousIndex !== null ? " (" + previousLabel + ")" : "")];
    const detailed = sheet.lastPvpWeek.games.filter((g) => g.weekIndex === previousIndex);
    if (detailed.length === 0) {
      last.push("No human games last week.");
    }
    for (const g of detailed) {
      last.push(
        compactPlayer(g.awayTeam, g.awayCoach) + " " + g.awayScore + ", at " +
        compactPlayer(g.homeTeam, g.homeCoach) + " " + g.homeScore + (g.overtime ? ", in overtime." : ", final in regulation.") +
        " Records after: " + g.awayTeam + " " + recordFor(g.awayTeamKey, g.awayCoach) + ", " +
        g.homeTeam + " " + recordFor(g.homeTeamKey, g.homeCoach) + ".",
      );
      if (g.teamBox && limits.teamStats) {
        const stats = (team: string, b: NonNullable<PvpDeepDiveGame["teamBox"]>["away"]) =>
          team + " had " + compactQuantity(b.totalYards, "total yard", "total yards") + ", " +
          numberToSpoken(b.passYards) + " passing, " + numberToSpoken(b.rushYards) + " rushing, and " +
          compactQuantity(b.turnovers, "turnover");
        last.push("Team stats: " + stats(g.awayTeam, g.teamBox.away) + "; " + stats(g.homeTeam, g.teamBox.home) + ".");
      } else if (!g.teamBox) {
        last.push("Team stats: box score unavailable.");
      }
      for (const side of ["away", "home"] as const) {
        const team = side === "away" ? g.awayTeam : g.homeTeam;
        const standouts = compactStandouts(g.topPlayers?.[side], limits.players);
        if (standouts.length > 0) {
          last.push(team + " standouts: " + standouts.map((s) => s.text).join("; ") + ".");
        }
      }
    }

    const preview = ["This week's human matchups (" + formatInGameWeekLabel(sheet.thisWeekPvp.weekIndex) + ")"];
    for (const g of sheet.thisWeekPvp.games) {
      const meetings = g.h2hThisSeason.map((m) => m.weekLabel + ", " + m.summary).join("; ");
      preview.push(
        compactPlayer(g.away.team, g.away.coach) + " at " + compactPlayer(g.home.team, g.home.coach) +
        (g.bowlName ? ", " + g.bowlName : "") +
        ". Records: " + g.away.team + " " + compactRecord(g.away.record) + ", " +
        g.home.team + " " + compactRecord(g.home.record) + ".",
      );
      preview.push("Head to head: " + (meetings ? meetings + "." : "have not met this season."));
    }
    if (sheet.thisWeekPvp.games.length === 0) preview.push("None this week.");

    const standings = ["Standings"];
    if (sheet.conferenceStandings && sheet.conferenceStandings.length > 0) {
      if (limits.conferences !== "none") {
        for (const conf of sheet.conferenceStandings) {
          const hasHuman = conf.teams.some((t) => t.coach);
          if (limits.conferences === "human" && !hasHuman) continue;
          standings.push(
            conf.conference + ": " +
            conf.teams.map((t) => compactPlayer(t.name, t.coach) + " " + compactRecord(t.record)).join(", ") + ".",
          );
        }
      }
    }
    if (standings.length === 1) {
      const coaches = sheet.coaches.slice(0, limits.conferences === "none" ? 0 : sheet.coaches.length);
      if (coaches.length > 0) {
        standings.push(
          coaches
            .map((c) => compactPlayer(teamNames.get(c.teamKey) ?? "Unknown team", c.preferredName) + " " + compactRecord(c.record))
            .join(", ") + ".",
        );
      } else {
        standings.push("None listed.");
      }
    }

    const vinny = ["Vinny's board"];
    const season = sheet.vinny.seasonRecord;
    if (season) {
      vinny.push(
        "Season record: " + compactRecord(season.ats) + " against the spread; " +
        compactRecord(season.ou) + " on over and under.",
      );
    }
    for (const p of recentGraded) {
      const home = String(p.homeTeam ?? "");
      const away = String(p.awayTeam ?? "");
      const pickedHome = p.pickedSide === "home";
      const picked = pickedHome ? home : away;
      const spread = Number(p.spreadHome ?? 0) * (pickedHome ? 1 : -1);
      let line = String(p.weekLabel ?? "") + ", " + away + " at " + home + ": Vinny picked " + picked + " " +
        compactSpread(spread) + ", spread result " + String(p.atsResult ?? "pending");
      if (p.pickedOu && typeof p.overUnder === "number") {
        line += "; " + String(p.pickedOu) + " " + numberToSpoken(p.overUnder) + ", result " + String(p.ouResult ?? "pending");
      }
      vinny.push(line + ".");
    }
    if (recentGraded.length === 0) {
      const ledgerGraded = Array.isArray(ledger.gradedPicks) ? ledger.gradedPicks.map(compactObject) : [];
      for (const p of ledgerGraded.slice(0, 4)) {
        const matchup = String(p.matchup ?? "");
        const teams = matchup.split(" vs ");
        const picked = p.pickedSide === "away" ? teams[0] : teams[1];
        let line = matchup + ": Vinny picked " + (picked || String(p.pickedSide ?? "")) +
          ", spread result " + String(p.atsResult ?? "pending");
        if (p.pickedOu) line += "; " + String(p.pickedOu) + ", result " + String(p.ouResult ?? "pending");
        vinny.push(line + ".");
      }
      if (ledgerGraded.length === 0) vinny.push("No graded picks from last week.");
    }

    const renderLedgerLine = (p: CompactObject): string => {
      const pickedHome = p.pickedSide === "home";
      const picked = String(p.pickedTeamName ?? (pickedHome ? p.homeTeamName : p.awayTeamName) ?? "");
      const spreadHome = Number(p.spreadHome ?? 0);
      let line = String(p.awayTeamName ?? "") + " at " + String(p.homeTeamName ?? "") + ": Vinny picked " + picked + " " +
        compactSpread(pickedHome ? spreadHome : -spreadHome);
      if (p.pickedOu && typeof p.overUnder === "number") {
        line += " and the " + String(p.pickedOu) + " " + numberToSpoken(p.overUnder);
      }
      return line + ".";
    };
    const upcoming = sheet.vinny.upcomingLines.map(compactObject);
    for (const u of upcoming) {
      const line = compactObject(u.line);
      const pickedHome = line.pickedSide === "home";
      const picked = String(line.pickedTeam ?? "");
      let text = String(u.matchup ?? "") + ": Vinny picked " + (picked || String(line.pickedSide ?? ""));
      if (typeof line.spreadHome === "number") {
        text += " " + compactSpread(pickedHome ? line.spreadHome : -line.spreadHome);
      }
      if (line.pickedOu && typeof line.overUnder === "number") {
        text += " and the " + String(line.pickedOu) + " " + numberToSpoken(line.overUnder);
      }
      vinny.push(text + ".");
    }
    if (upcoming.length === 0) {
      const ledgerUpcoming = Array.isArray(ledger.upcomingPvp) ? ledger.upcomingPvp.map(compactObject) : [];
      for (const p of ledgerUpcoming) vinny.push(renderLedgerLine(p));
      if (ledgerUpcoming.length === 0 && ledger.cpuSpotlight) {
        const spot = compactObject(ledger.cpuSpotlight);
        vinny.push("CPU spotlight: " + renderLedgerLine(compactObject(spot.line)));
      } else if (ledgerUpcoming.length === 0) {
        vinny.push("No picks for this week.");
      }
    }

    const framing = [
      ...(sheet.weekFraming?.framing ? [sheet.weekFraming.framing] : []),
      ...(sheet.weekFraming?.byes ?? []),
    ];
    const seasonRecords = ["Season records"];
    for (const c of sheet.coaches) {
      seasonRecords.push(compactPlayer(c.team || teamNames.get(c.teamKey) || "Unknown team", c.preferredName) + ": " + compactRecord(c.record) + ".");
    }
    for (const rec of sheet.records.items) {
      seasonRecords.push(rec.label + ": " + rec.holder + (rec.value ? ", " + rec.value : "") + ".");
    }
    const overtimeNote = "Only games marked in overtime went to overtime.";
    return [
      ...(framing.length > 0 ? [framing.join("\n")] : []),
      ...(endOfSeason
        ? ["Final season standings" + standings.join("\n").slice("Standings".length), seasonRecords.join("\n")]
        : [[...last, ...(detailed.length > 0 ? [overtimeNote] : [])].join("\n"), preview.join("\n"), standings.join("\n")]),
      renderSeasonAndBits(sheet),
      vinny.join("\n"),
    ]
      .join("\n\n")
      .replace(/[-\u2010-\u2015\u2212]+/g, " ")
      .replace(/[ \t]{2,}/g, " ");
  };

  const limits: Parameters<typeof render>[0] = {
    players: 3,
    conferences: "all",
    teamStats: true,
  };
  const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
  let text = render(limits);
  while (words(text) >= 1200) {
    if (limits.conferences === "all") limits.conferences = "human";
    else if (limits.players > 1) limits.players -= 1;
    else if (limits.conferences === "human") limits.conferences = "none";
    else if (limits.players > 0) limits.players = 0;
    else if (limits.teamStats) limits.teamStats = false;
    else break;
    text = render(limits);
  }
  return text;
}
