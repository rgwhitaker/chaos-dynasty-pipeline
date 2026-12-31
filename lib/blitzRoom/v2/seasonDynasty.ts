import type { CanonicalCoachRow, DynastyScheduleRow } from "./readOnlySources";
import type { CoachSummary } from "./types";
import type { SeasonCoachLine, SeasonDynastySection } from "./liveBits";

export interface SeasonDynastyInput {
  episodeWeekIndex: number;
  coaches: readonly CoachSummary[];
  coachRows: readonly CanonicalCoachRow[];
  schedule: readonly DynastyScheduleRow[];
  standings: ReadonlyArray<Record<string, unknown>>;
  eloHistory: ReadonlyArray<Record<string, unknown>>;
  teamAnalytics: ReadonlyArray<Record<string, unknown>>;
  playerAnalytics: ReadonlyArray<Record<string, unknown>>;
  recordEvents: ReadonlyArray<Record<string, unknown>>;
  vinnyPicks: ReadonlyArray<Record<string, unknown>>;
  pickemPicks: ReadonlyArray<Record<string, unknown>>;
  futures: unknown;
  history: {
    seasons: number;
    champions: Array<{ seasonYear: number; coachName?: string; teamName?: string }>;
    careers: Array<{ coachName: string; record: string }>;
  } | null;
  weekOf: (row: DynastyScheduleRow) => number;
  coachOf: (side: DynastyScheduleRow["home"]) => string;
}

function num(value: unknown): number | null {
  const n = Number(value);
  return value !== null && value !== undefined && value !== "" && Number.isFinite(n) ? n : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isHumanSide(side: DynastyScheduleRow["home"], coach: string): boolean {
  return Boolean(coach) && side.user_id !== -1;
}

interface CoachGame {
  week: number;
  coach: string;
  team: string;
  opponent: string;
  scored: number;
  allowed: number;
  margin: number;
}

export function buildSeasonDynastySection(input: SeasonDynastyInput): SeasonDynastySection {
  const standings = new Map<number, Record<string, unknown>>();
  for (const row of input.standings) {
    const key = num(row.team_key ?? row.teamKey ?? row.key);
    if (key !== null) standings.set(key, row);
  }

  const games: CoachGame[] = [];
  for (const row of input.schedule) {
    if (!row.played) continue;
    const week = input.weekOf(row);
    if (week >= input.episodeWeekIndex) continue;
    for (const side of ["home", "away"] as const) {
      const me = row[side];
      const them = row[side === "home" ? "away" : "home"];
      const coach = input.coachOf(me);
      if (!isHumanSide(me, coach)) continue;
      const scored = Number(me.score ?? 0);
      const allowed = Number(them.score ?? 0);
      games.push({ week, coach, team: me.team, opponent: them.team, scored, allowed, margin: scored - allowed });
    }
  }
  games.sort((a, b) => a.week - b.week);

  const streakOf = (coach: string): string => {
    const mine = games.filter((g) => g.coach === coach && g.margin !== 0);
    if (mine.length === 0) return "no streak";
    const lastWin = mine[mine.length - 1].margin > 0;
    let n = 0;
    for (let i = mine.length - 1; i >= 0 && mine[i].margin > 0 === lastWin; i -= 1) n += 1;
    return (lastWin ? "won " : "lost ") + n + " straight";
  };

  const coaches: SeasonCoachLine[] = input.coaches.map((c) => {
    const st = standings.get(c.teamKey);
    return {
      coach: c.preferredName,
      team: c.team,
      teamKey: c.teamKey,
      record: c.record,
      streak: streakOf(c.preferredName),
      pointsFor: st ? num(st.points_for) : null,
      pointsAgainst: st ? num(st.points_against) : null,
      elo: c.elo,
      eloRank: c.eloRank,
      apRank: c.apRank,
    };
  });

  const conferenceRaces: SeasonDynastySection["conferenceRaces"] = [];
  const byConference = new Map<string, Array<{ name: string; coach: string | null; cw: number; cl: number }>>();
  for (const st of input.standings) {
    const conference = text(st.conference);
    const name = text(st.name);
    if (!conference || !name) continue;
    const parts = text(st.conference_record).split("-").map(Number);
    const key = num(st.team_key ?? st.teamKey ?? st.key);
    const coach = input.coaches.find((c) => c.teamKey === key)?.preferredName ?? null;
    const list = byConference.get(conference) ?? [];
    list.push({
      name,
      coach,
      cw: Number.isFinite(parts[0]) ? parts[0] : 0,
      cl: Number.isFinite(parts[1]) ? parts[1] : 0,
    });
    byConference.set(conference, list);
  }
  for (const [conference, list] of [...byConference.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!list.some((t) => t.coach)) continue;
    list.sort((a, b) => b.cw - a.cw || a.cl - b.cl || a.name.localeCompare(b.name));
    const leader = list[0];
    conferenceRaces.push({
      conference,
      lines: list.slice(0, 3).map((t) => {
        const back = (leader.cw - t.cw + (t.cl - leader.cl)) / 2;
        return t.name + (t.coach ? " (" + t.coach + ")" : "") + " " + t.cw + " and " + t.cl + " in conference, " +
          (back <= 0 ? "leading" : back + " games back");
      }),
    });
  }

  const recordsBroken: string[] = [];
  for (const ev of input.recordEvents) {
    if (recordsBroken.length >= 5) break;
    const kind = text(ev.event_kind);
    if (kind && kind !== "broken") continue;
    const holder = text(ev.holder_player_name) || text(ev.holder_team_name) || text(ev.holder_user_name);
    if (!holder || /pc-sync-01/i.test(holder)) continue;
    const label = text(ev.record_key).replace(/_/g, " ");
    const value = text(ev.new_display_value) || text(ev.display_value) || String(ev.new_value ?? "");
    recordsBroken.push(label + ": " + holder + (value ? ", " + value : ""));
  }

  const dynastyHistory: string[] = [];
  if (!input.history || input.history.seasons <= 1) {
    dynastyHistory.push("First season of the dynasty.");
  } else {
    for (const champ of input.history.champions) {
      if (!champ.coachName && !champ.teamName) continue;
      dynastyHistory.push(
        "Season " + champ.seasonYear + " champion: " + (champ.coachName ?? "") + (champ.teamName ? " (" + champ.teamName + ")" : ""),
      );
    }
    for (const career of input.history.careers) {
      dynastyHistory.push(career.coachName + " career record " + career.record);
    }
  }

  const futures: string[] = [];
  if (Array.isArray(input.futures)) {
    for (const item of input.futures.slice(0, 7)) {
      if (!item || typeof item !== "object") continue;
      const f = item as Record<string, unknown>;
      const coach = text(f.coach);
      const team = text(f.team);
      const odds = text(f.titleOddsLabel);
      if (coach && odds) futures.push(coach + (team ? " (" + team + ")" : "") + " title odds " + odds);
    }
  }

  const hot: string[] = [];
  const cool: string[] = [];
  const add = (list: string[], line: string) => {
    if (list.length < 6 && !list.includes(line)) list.push(line);
  };

  for (const c of coaches) {
    if (c.streak.startsWith("lost ") && Number(c.streak.split(" ")[1]) >= 2) add(hot, c.coach + "'s " + c.team + " has " + c.streak);
  }

  const eloDrop = new Map<string, number>();
  const discordToCoach = new Map<string, string>();
  for (const c of input.coachRows) {
    if (c.discordUserId) discordToCoach.set("discord:" + c.discordUserId, c.displayName);
  }
  for (const h of input.eloHistory) {
    const coach = discordToCoach.get(text(h.player_key));
    const before = num(h.rating_before);
    const after = num(h.rating_after);
    if (!coach || before === null || after === null) continue;
    const delta = after - before;
    if (delta < 0 && delta < (eloDrop.get(coach) ?? 0)) eloDrop.set(coach, delta);
  }
  for (const [coach, delta] of [...eloDrop.entries()].sort((a, b) => a[1] - b[1]).slice(0, 3)) {
    const team = coaches.find((c) => c.coach === coach)?.team ?? "";
    add(hot, coach + (team ? "'s " + team : "") + " dropped " + Math.abs(Math.round(delta)) + " Elo in one game");
  }

  const losses = games.filter((g) => g.margin < 0).sort((a, b) => a.margin - b.margin);
  for (const g of losses.slice(0, 3)) {
    add(hot, g.coach + "'s " + g.team + " lost " + g.allowed + " to " + g.scored + " against " + g.opponent);
  }

  const latestTeam = new Map<number, Record<string, unknown>>();
  for (const row of input.teamAnalytics) {
    const id = num(row.team_id);
    if (id === null) continue;
    const prev = latestTeam.get(id);
    if (!prev || Number(row.week_index ?? 0) >= Number(prev.week_index ?? 0)) latestTeam.set(id, row);
  }
  const turnoverRows = coaches
    .map((c) => ({ c, lost: num(latestTeam.get(c.teamKey)?.turnovers_lost) }))
    .filter((x) => x.lost !== null && x.lost > 0)
    .sort((a, b) => (b.lost ?? 0) - (a.lost ?? 0));
  for (const row of turnoverRows.slice(0, 2)) {
    add(hot, row.c.coach + "'s " + row.c.team + " has lost " + row.lost + " turnovers");
  }

  const vinnyMiss = new Map<string, number>();
  for (const p of input.vinnyPicks) {
    if (text(p.ats_result) !== "loss") continue;
    const side = text(p.picked_side);
    const coach = side === "home" ? text(p.home_coach_name) : text(p.away_coach_name);
    if (!coach) continue;
    vinnyMiss.set(coach, (vinnyMiss.get(coach) ?? 0) + 1);
  }
  for (const [coach, n] of [...vinnyMiss.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
    add(hot, "Vinny missed " + n + (n === 1 ? " pick" : " picks") + " backing " + coach);
  }
  const pickemMiss = new Map<string, number>();
  for (const p of input.pickemPicks) {
    if (text(p.result_status) !== "loss") continue;
    const coach = text(p.coach_display_name);
    if (!coach) continue;
    pickemMiss.set(coach, (pickemMiss.get(coach) ?? 0) + 1);
  }
  for (const [coach, n] of [...pickemMiss.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
    add(hot, coach + " missed " + n + " Pick'em " + (n === 1 ? "pick" : "picks"));
  }

  for (const c of coaches) {
    if (c.streak.startsWith("won ") && Number(c.streak.split(" ")[1]) >= 2) add(cool, c.coach + "'s " + c.team + " has " + c.streak);
  }
  for (const c of coaches) {
    if (c.record && /^[1-9]\d*-0$/.test(c.record)) add(cool, c.coach + "'s " + c.team + " is unbeaten at " + c.record.replace("-", " and "));
  }
  for (const c of [...coaches].filter((c) => c.eloRank !== null).sort((a, b) => (a.eloRank ?? 99) - (b.eloRank ?? 99)).slice(0, 3)) {
    add(cool, c.coach + "'s " + c.team + " is Elo rank " + c.eloRank);
  }
  for (const line of recordsBroken.slice(0, 2)) add(cool, "Record broken, " + line);

  const latestPlayers = new Map<string, Record<string, unknown>>();
  for (const p of input.playerAnalytics) {
    const key = String(p.player_key ?? p.player_name ?? "");
    if (!key) continue;
    const prev = latestPlayers.get(key);
    if (!prev || Number(p.week_index ?? 0) >= Number(prev.week_index ?? 0)) latestPlayers.set(key, p);
  }
  const standouts = [...latestPlayers.values()]
    .map((p) => ({
      name: text(p.player_name),
      team: text(p.team_name),
      value: num(p.primary_value) ?? 0,
      category: text(p.rank_category).replace(/_/g, " "),
    }))
    .filter((p) => p.name && p.value > 0)
    .sort((a, b) => b.value - a.value);
  for (const p of standouts.slice(0, 3)) {
    add(cool, p.name + (p.team ? " of " + p.team : "") + (p.category ? ", " + p.category + " " + p.value : ""));
  }

  return {
    coaches,
    conferenceRaces,
    recordsBroken,
    dynastyHistory,
    futures,
    hotSeat: { hot, cool },
  };
}

export function rushmoreCandidatePool(
  topicTitle: string,
  input: SeasonDynastyInput,
  section: SeasonDynastySection,
): string[] {
  const games: CoachGame[] = [];
  for (const row of input.schedule) {
    if (!row.played) continue;
    const week = input.weekOf(row);
    if (week >= input.episodeWeekIndex) continue;
    for (const side of ["home", "away"] as const) {
      const me = row[side];
      const them = row[side === "home" ? "away" : "home"];
      const coach = input.coachOf(me);
      if (!coach || me.user_id === -1) continue;
      const scored = Number(me.score ?? 0);
      const allowed = Number(them.score ?? 0);
      games.push({ week, coach, team: me.team, opponent: them.team, scored, allowed, margin: scored - allowed });
    }
  }
  if (topicTitle === "Best players this dynasty") {
    return section.hotSeat.cool.filter((line) => / of /.test(line)).slice(0, 6);
  }
  if (topicTitle === "Worst losses by a human coach") {
    return games.filter((g) => g.margin < 0).sort((a, b) => a.margin - b.margin).slice(0, 6)
      .map((g) => g.coach + "'s " + g.team + " lost " + g.allowed + " to " + g.scored + " against " + g.opponent);
  }
  if (topicTitle === "Best wins by a human coach") {
    return games.filter((g) => g.margin > 0).sort((a, b) => b.margin - a.margin).slice(0, 6)
      .map((g) => g.coach + "'s " + g.team + " won " + g.scored + " to " + g.allowed + " against " + g.opponent);
  }
  if (topicTitle === "Most painful one score games") {
    return games.filter((g) => g.margin < 0 && Math.abs(g.margin) <= 8).sort((a, b) => b.margin - a.margin).slice(0, 6)
      .map((g) => g.coach + "'s " + g.team + " lost " + g.allowed + " to " + g.scored + " against " + g.opponent);
  }
  return [];
}
