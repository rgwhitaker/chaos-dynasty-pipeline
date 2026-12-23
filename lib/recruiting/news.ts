import type { Period, Recruit, RecruitEvent, RecruitingClass } from "cfb27-dynasty";
import { matchLeagueTeamByName } from "./names";

export const MAX_RECRUITING_MESSAGE_CHARS = 1_900;

export interface RecruitingLeagueTeam {
  teamKey: number;
  teamName: string;
  ownerName?: string;
}

export interface RecruitingSnapshot {
  leagueId: number;
  dataVersion: number;
  period: Period;
  season: number;
  classYear: number | undefined;
  classes: RecruitingClass[];
  recruits: Recruit[];
  events: RecruitEvent[];
}

export interface TeamClassStanding {
  teamKey: number;
  teamName: string;
  ownerName?: string;
  isLeagueTeam: boolean;
  rank: number;
  conferenceRank: number;
  conference: string;
  points: number;
  commits: RecruitingClass["commits"];
  nilCommitted: number;
  /** previous rank - current rank (positive = moved up) */
  rankDelta?: number;
}

export interface RecruitingEventItem {
  key: string;
  kind: "commit" | "decommit" | "sign" | "flip";
  prospectKey: number;
  name: string;
  position: string;
  stars: number;
  nationalRank: number;
  teamKey?: number;
  teamName?: string;
  previousTeamName?: string;
  isLeagueTeam: boolean;
  previousIsLeagueTeam: boolean;
  transfer: boolean;
  transferFrom?: string;
  periodId: number;
  seasonText: string;
}

export interface RecruitingBattle {
  prospectKey: number;
  name: string;
  position: string;
  stars: number;
  nationalRank: number;
  stage: string;
  leagueSchools: { teamKey: number; teamName: string; influence?: number }[];
}

export interface TeamRecruitingBoard {
  teamKey: number;
  commits: Recruit[];
  targets: Recruit[];
}

export interface WeeklyRecruitingHighlights {
  leagueId: number;
  season: number;
  classYear?: number;
  periodText: string;
  dataVersion: number;
  available: boolean;
  leagueStandings: TeamClassStanding[];
  nationalTop: TeamClassStanding[];
  leader?: TeamClassStanding;
  newEvents: RecruitingEventItem[];
  topCommits: RecruitingEventItem[];
  flips: RecruitingEventItem[];
  battles: RecruitingBattle[];
  teamBoards: Record<number, TeamRecruitingBoard>;
}

/**
 * Resolve a recruiting school reference to a league team's canonical teamKey:
 * by id when the id is a league team_key, otherwise by normalized school name.
 */
function resolveLeagueTeamKey(
  teamId: number | undefined,
  teamName: string | undefined,
  leagueMap: ReadonlyMap<number, RecruitingLeagueTeam>,
  leagueTeams: readonly RecruitingLeagueTeam[],
): number | undefined {
  if (teamId !== undefined) {
    const byId = leagueMap.get(teamId);
    if (byId) return byId.teamKey;
  }
  return matchLeagueTeamByName(teamName, leagueTeams)?.teamKey;
}

const EMPTY_COMMITS: RecruitingClass["commits"] = {
  five_star: 0,
  four_star: 0,
  three_star: 0,
  two_star: 0,
  one_star: 0,
  total: 0,
};

function rankSortValue(rank: number | undefined): number {
  return typeof rank === "number" && rank > 0 ? rank : Number.POSITIVE_INFINITY;
}

function compareByStarsAndRank(
  a: { stars: number; nationalRank?: number; national_rank?: number; name: string },
  b: { stars: number; nationalRank?: number; national_rank?: number; name: string },
): number {
  if (b.stars !== a.stars) return b.stars - a.stars;
  const aRank = rankSortValue(a.nationalRank ?? a.national_rank);
  const bRank = rankSortValue(b.nationalRank ?? b.national_rank);
  if (aRank !== bRank) return aRank - bRank;
  return a.name.localeCompare(b.name);
}

export function recruitingEventKey(season: number, e: RecruitEvent): string {
  return `${season}:${e.period_id}:${e.prospect_key}:${e.kind}:${e.school?.team_id ?? 0}`;
}

export function classifyEvent(
  e: RecruitEvent,
  leagueTeams: readonly RecruitingLeagueTeam[],
  season = 0,
): RecruitingEventItem {
  const leagueByKey = new Map(leagueTeams.map((team) => [team.teamKey, team]));
  const rawKind: "commit" | "decommit" | "sign" = e.kind === "decommit" ? "decommit" : e.kind === "sign" ? "sign" : "commit";
  const previousTeamName = e.previous_school?.trim() || undefined;
  const kind: RecruitingEventItem["kind"] =
    rawKind === "commit" && previousTeamName ? "flip" : rawKind;

  // Prefer the id match; fall back to the school name when team_id and team_key diverge.
  const matchedDest = e.school
    ? (e.school.team_id !== undefined ? leagueByKey.get(e.school.team_id) : undefined) ??
      matchLeagueTeamByName(e.school.name, leagueTeams)
    : undefined;
  const teamKey = matchedDest?.teamKey ?? e.school?.team_id;
  const matchedPrev = matchLeagueTeamByName(previousTeamName, leagueTeams);

  return {
    key: recruitingEventKey(season, e),
    kind,
    prospectKey: e.prospect_key,
    name: e.name,
    position: e.position,
    stars: e.stars,
    nationalRank: e.national_rank,
    teamKey,
    teamName: matchedDest?.teamName ?? e.school?.name ?? undefined,
    previousTeamName: matchedPrev?.teamName ?? previousTeamName,
    isLeagueTeam: matchedDest !== undefined,
    previousIsLeagueTeam: matchedPrev !== undefined,
    transfer: Boolean(e.transfer),
    transferFrom: e.transfer_from?.trim() || undefined,
    periodId: e.period_id,
    seasonText: e.season_text,
  };
}

export interface BuildRecruitingHighlightsOptions {
  seenEventKeys: ReadonlySet<string>;
  previousRanks?: ReadonlyMap<number, number>;
  /**
   * When true (Wave 3 newsletter), `newEvents` includes all league-relevant
   * events from the latest period regardless of `seenEventKeys`.
   */
  includeSeenEvents?: boolean;
}

export function buildRecruitingHighlights(
  snapshot: RecruitingSnapshot,
  leagueTeams: readonly RecruitingLeagueTeam[],
  options: BuildRecruitingHighlightsOptions,
): WeeklyRecruitingHighlights {
  const available = snapshot.classes.length > 0 || snapshot.recruits.length > 0;

  // Union classes.filter(c => c.user_team) with passed leagueTeams
  const leagueMap = new Map<number, RecruitingLeagueTeam>();
  for (const team of leagueTeams) {
    leagueMap.set(team.teamKey, { ...team });
  }
  for (const cls of snapshot.classes) {
    if (cls.user_team) {
      const existing = leagueMap.get(cls.team_key);
      if (existing) {
        leagueMap.set(cls.team_key, {
          teamKey: cls.team_key,
          teamName: existing.teamName || cls.name,
          ownerName: existing.ownerName,
        });
      } else {
        leagueMap.set(cls.team_key, {
          teamKey: cls.team_key,
          teamName: cls.name,
        });
      }
    }
  }
  const allLeagueTeams = Array.from(leagueMap.values());
  const classByTeamKey = new Map(snapshot.classes.map((cls) => [cls.team_key, cls]));

  const toStanding = (cls: RecruitingClass): TeamClassStanding => {
    const meta = leagueMap.get(cls.team_key);
    const prevRank = options.previousRanks?.get(cls.team_key);
    const rankDelta =
      prevRank !== undefined && prevRank > 0 && cls.rank > 0 ? prevRank - cls.rank : undefined;
    return {
      teamKey: cls.team_key,
      teamName: meta?.teamName || cls.name,
      ownerName: meta?.ownerName,
      isLeagueTeam: meta !== undefined || cls.user_team,
      rank: cls.rank,
      conferenceRank: cls.conference_rank,
      conference: cls.conference,
      points: cls.points,
      commits: { ...cls.commits },
      nilCommitted: cls.nil_committed,
      rankDelta,
    };
  };

  const leagueStandings: TeamClassStanding[] = allLeagueTeams
    .map((team) => {
      const cls = classByTeamKey.get(team.teamKey);
      if (cls) return toStanding(cls);
      return {
        teamKey: team.teamKey,
        teamName: team.teamName,
        ownerName: team.ownerName,
        isLeagueTeam: true,
        rank: 0,
        conferenceRank: 0,
        conference: "",
        points: 0,
        commits: { ...EMPTY_COMMITS },
        nilCommitted: 0,
      };
    })
    .sort((a, b) => {
      const rankDiff = rankSortValue(a.rank) - rankSortValue(b.rank);
      if (rankDiff !== 0) return rankDiff;
      if (b.points !== a.points) return b.points - a.points;
      return a.teamName.localeCompare(b.teamName);
    });

  const nationalTop: TeamClassStanding[] = [...snapshot.classes]
    .sort((a, b) => rankSortValue(a.rank) - rankSortValue(b.rank))
    .slice(0, 5)
    .map(toStanding);

  const leader = leagueStandings[0];

  const classifiedEvents = snapshot.events.map((event) =>
    classifyEvent(event, allLeagueTeams, snapshot.season),
  );
  const leagueEvents = classifiedEvents.filter(
    (item) => item.isLeagueTeam || item.previousIsLeagueTeam,
  );

  let latestPeriodId = snapshot.period?.id;
  if (
    options.includeSeenEvents &&
    leagueEvents.length > 0 &&
    !leagueEvents.some((e) => e.periodId === latestPeriodId)
  ) {
    latestPeriodId = Math.max(...leagueEvents.map((e) => e.periodId));
  }

  const newEvents = leagueEvents
    .filter((item) =>
      options.includeSeenEvents
        ? item.periodId === latestPeriodId
        : !options.seenEventKeys.has(item.key),
    )
    .sort(compareByStarsAndRank);

  const topCommits = newEvents
    .filter(
      (item) =>
        item.isLeagueTeam &&
        item.stars >= 4 &&
        (item.kind === "commit" || item.kind === "sign" || item.kind === "flip"),
    )
    .sort(compareByStarsAndRank)
    .slice(0, 5);

  const flips = newEvents.filter((item) => item.kind === "flip");

  const battles: RecruitingBattle[] = snapshot.recruits
    .filter((recruit) => !recruit.committed && recruit.stars >= 4)
    .map((recruit) => {
      const leagueSchools: RecruitingBattle["leagueSchools"] = [];
      const seenSchool = new Set<number>();
      for (const topSchool of recruit.top_schools ?? []) {
        const leagueTeam =
          (topSchool.team_id !== undefined ? leagueMap.get(topSchool.team_id) : undefined) ??
          matchLeagueTeamByName(topSchool.name, allLeagueTeams);
        if (!leagueTeam || seenSchool.has(leagueTeam.teamKey)) continue;
        seenSchool.add(leagueTeam.teamKey);
        leagueSchools.push({
          teamKey: leagueTeam.teamKey,
          teamName: leagueTeam.teamName,
          influence: topSchool.influence,
        });
      }
      return {
        prospectKey: recruit.prospect_key,
        name: recruit.name,
        position: recruit.position,
        stars: recruit.stars,
        nationalRank: recruit.national_rank,
        stage: recruit.stage,
        leagueSchools,
      };
    })
    .filter((battle) => battle.leagueSchools.length >= 2)
    .sort(compareByStarsAndRank)
    .slice(0, 5);

  const teamBoards: Record<number, TeamRecruitingBoard> = {};
  for (const team of allLeagueTeams) {
    const commits = snapshot.recruits
      .filter(
        (r) =>
          r.committed &&
          resolveLeagueTeamKey(r.school?.team_id, r.school?.name, leagueMap, allLeagueTeams) ===
            team.teamKey,
      )
      .sort(compareByStarsAndRank);
    const targets = snapshot.recruits
      .filter(
        (r) =>
          !r.committed &&
          resolveLeagueTeamKey(
            r.top_schools?.[0]?.team_id,
            r.top_schools?.[0]?.name,
            leagueMap,
            allLeagueTeams,
          ) === team.teamKey,
      )
      .sort(compareByStarsAndRank)
      .slice(0, 10);
    teamBoards[team.teamKey] = {
      teamKey: team.teamKey,
      commits,
      targets,
    };
  }

  return {
    leagueId: snapshot.leagueId,
    season: snapshot.season,
    classYear: snapshot.classYear,
    periodText: snapshot.period?.season_text || `Season ${snapshot.season}`,
    dataVersion: snapshot.dataVersion,
    available,
    leagueStandings,
    nationalTop,
    leader,
    newEvents,
    topCommits,
    flips,
    battles,
    teamBoards,
  };
}

function formatStarBreakdown(commits: RecruitingClass["commits"]): string {
  const parts: string[] = [];
  if (commits.five_star > 0) parts.push(`${commits.five_star} five-star`);
  if (commits.four_star > 0) parts.push(`${commits.four_star} four-star`);
  if (commits.three_star > 0) parts.push(`${commits.three_star} three-star`);
  if (parts.length === 0) {
    return `${commits.total} commit${commits.total === 1 ? "" : "s"}`;
  }
  return parts.join(", ");
}

function formatRankDelta(delta: number | undefined): string {
  if (delta === undefined || delta === 0) return "";
  return delta > 0 ? ` · ▲${delta}` : ` · ▼${Math.abs(delta)}`;
}

function formatStandingLine(s: TeamClassStanding): string {
  const rankStr = s.rank > 0 ? `#${s.rank}` : "NR";
  const owner = s.ownerName ? ` (${s.ownerName})` : "";
  const pts = s.points > 0 ? `${s.points.toFixed(1)} pts` : "0.0 pts";
  return `${rankStr} ${s.teamName}${owner} — ${pts} · ${formatStarBreakdown(s.commits)}${formatRankDelta(s.rankDelta)}`;
}

export function formatEventLine(e: RecruitingEventItem): string {
  const stars = `${e.stars}★`;
  const rank = e.nationalRank > 0 ? ` (#${e.nationalRank})` : "";
  const portal = e.transfer
    ? e.transferFrom
      ? ` [Transfer from ${e.transferFrom}]`
      : " [Transfer]"
    : "";
  if (e.kind === "decommit") {
    return `${stars} ${e.position} ${e.name}${rank} decommitted from ${e.previousTeamName ?? "previous school"}${portal}`;
  }
  if (e.kind === "flip") {
    return `${stars} ${e.position} ${e.name}${rank} FLIPPED from ${e.previousTeamName ?? "previous school"} → ${e.teamName ?? "TBD"}${portal}`;
  }
  if (e.kind === "sign") {
    return `${stars} ${e.position} ${e.name}${rank} signed with ${e.teamName ?? "TBD"}${portal}`;
  }
  return `${stars} ${e.position} ${e.name}${rank} committed to ${e.teamName ?? "TBD"}${portal}`;
}

function fitLines(
  headerLines: string[],
  itemLines: string[],
  maxChars = MAX_RECRUITING_MESSAGE_CHARS,
): string {
  const lines = [...headerLines];
  let included = 0;
  for (let i = 0; i < itemLines.length; i += 1) {
    const remaining = itemLines.length - i - 1;
    const footer = remaining > 0 ? `…and ${remaining} more` : "";
    const candidate = [...lines, itemLines[i], ...(footer ? [footer] : [])].join("\n");
    if (candidate.length > maxChars) {
      const skipped = itemLines.length - included;
      if (skipped > 0) {
        const overflowLine = `…and ${skipped} more`;
        const withOverflow = [...lines, overflowLine].join("\n");
        if (withOverflow.length <= maxChars) {
          lines.push(overflowLine);
        }
      }
      return lines.join("\n").slice(0, maxChars);
    }
    lines.push(itemLines[i]);
    included += 1;
  }
  return lines.join("\n").slice(0, maxChars);
}

export function formatRecruitingNewsletterSection(
  h: WeeklyRecruitingHighlights,
  options?: { maxEvents?: number },
): string {
  if (!h.available) return "";

  const maxEvents = options?.maxEvents ?? 8;
  const classLabel = h.classYear ? `Class of ${h.classYear}` : `Season ${h.season}`;
  const header = [`### Recruiting Trail — ${classLabel} (${h.periodText})`];
  const bodyLines: string[] = [];

  if (h.leagueStandings.length > 0) {
    bodyLines.push("**League Class Standings**");
    for (const standing of h.leagueStandings) {
      bodyLines.push(`- ${formatStandingLine(standing)}`);
    }
  }

  if (h.newEvents.length > 0) {
    bodyLines.push("", "**Latest Commitments & Movement**");
    const shown = h.newEvents.slice(0, maxEvents);
    for (const event of shown) {
      bodyLines.push(`- ${formatEventLine(event)}`);
    }
    if (h.newEvents.length > shown.length) {
      bodyLines.push(`…and ${h.newEvents.length - shown.length} more`);
    }
  }

  if (h.battles.length > 0) {
    bodyLines.push("", "**League Recruiting Battles**");
    for (const battle of h.battles.slice(0, 5)) {
      const schools = battle.leagueSchools.map((s) => s.teamName).join(" vs ");
      const rank = battle.nationalRank > 0 ? ` (#${battle.nationalRank})` : "";
      bodyLines.push(
        `- ${battle.stars}★ ${battle.position} ${battle.name}${rank} (${battle.stage}) — ${schools}`,
      );
    }
  }

  return fitLines(header, bodyLines);
}

export function formatRecruitingSummary(h: WeeklyRecruitingHighlights): string {
  if (!h.available) {
    return "Recruiting data isn't available yet. It shows up after the Dynasty's next sync.";
  }

  const classLabel = h.classYear ? `Class of ${h.classYear}` : `Season ${h.season}`;
  const header = [`**Recruiting Update — ${classLabel} · ${h.periodText}**`];
  const body: string[] = [];

  if (h.newEvents.length > 0) {
    body.push("", `__New League Activity (${h.newEvents.length})__`);
    for (const event of h.newEvents.slice(0, 6)) {
      body.push(`• ${formatEventLine(event)}`);
    }
    if (h.newEvents.length > 6) {
      body.push(`…and ${h.newEvents.length - 6} more`);
    }
  }

  if (h.leagueStandings.length > 0) {
    body.push("", "__League Class Standings__");
    for (const standing of h.leagueStandings) {
      body.push(`• ${formatStandingLine(standing)}`);
    }
  }

  if (h.battles.length > 0) {
    body.push("", "__Active League Battles__");
    for (const battle of h.battles.slice(0, 3)) {
      const schools = battle.leagueSchools.map((s) => s.teamName).join(" vs ");
      body.push(`• ${battle.stars}★ ${battle.position} ${battle.name} — ${schools}`);
    }
  }

  return fitLines(header, body);
}

export function formatTeamRecruitingBoard(
  h: WeeklyRecruitingHighlights,
  teamKey: number,
  options?: { transfersOnly?: boolean },
): string {
  const standing = h.leagueStandings.find((s) => s.teamKey === teamKey);
  const board = h.teamBoards[teamKey];
  if (!standing || !board) {
    return "Couldn't find a recruiting board for that team.";
  }

  const commits = options?.transfersOnly
    ? board.commits.filter((r) => r.transfer)
    : board.commits;
  const targets = options?.transfersOnly
    ? board.targets.filter((r) => r.transfer)
    : board.targets;

  const owner = standing.ownerName ? ` (${standing.ownerName})` : "";
  const titleSuffix = options?.transfersOnly ? " · Transfer Portal" : "";
  const header = [
    `**${standing.teamName}${owner} Recruiting Board${titleSuffix}**`,
    formatStandingLine(standing),
  ];

  const body: string[] = [];
  if (commits.length > 0) {
    body.push("", `__Commits (${commits.length})__`);
    for (const r of commits) {
      const rank = r.national_rank > 0 ? ` (#${r.national_rank})` : "";
      const tag = r.signed ? " [Signed]" : "";
      const portal = r.transfer
        ? r.transfer_from?.name
          ? ` [Transfer from ${r.transfer_from.name}]`
          : " [Transfer]"
        : "";
      body.push(`• ${r.stars}★ ${r.position} ${r.name}${rank}${tag}${portal}`);
    }
  } else {
    body.push("", options?.transfersOnly ? "_No portal commits yet._" : "_No commits yet._");
  }

  if (targets.length > 0) {
    body.push("", `__Top Targets (Leading: ${targets.length})__`);
    for (const r of targets) {
      const rank = r.national_rank > 0 ? ` (#${r.national_rank})` : "";
      const portal = r.transfer
        ? r.transfer_from?.name
          ? ` [Transfer from ${r.transfer_from.name}]`
          : " [Transfer]"
        : "";
      body.push(`• ${r.stars}★ ${r.position} ${r.name}${rank} — ${r.stage}${portal}`);
    }
  }

  return fitLines(header, body);
}

export function formatRecruitingEvents(
  events: readonly RecruitingEventItem[],
  options?: { title?: string; maxItems?: number },
): string {
  const title = options?.title ?? "Recent League Recruiting Activity";
  if (events.length === 0) {
    return `**${title}**\nNo league commitment events recorded yet.`;
  }
  const maxItems = options?.maxItems ?? 12;
  const shown = events.slice(0, maxItems);
  const lines = shown.map((event) => `• ${formatEventLine(event)}`);
  if (events.length > shown.length) {
    lines.push(`…and ${events.length - shown.length} more`);
  }
  return fitLines([`**${title}**`], lines);
}

export function formatRecruitingBattles(h: WeeklyRecruitingHighlights): string {
  if (h.battles.length === 0) {
    return "**League Recruiting Battles**\nNo uncommitted 4★/5★ prospects currently have 2+ league schools in their top list.";
  }
  const lines = h.battles.map((battle) => {
    const rank = battle.nationalRank > 0 ? ` (#${battle.nationalRank})` : "";
    const schools = battle.leagueSchools.map((s) => s.teamName).join(" vs ");
    return `• ${battle.stars}★ ${battle.position} ${battle.name}${rank} (${battle.stage}) — ${schools}`;
  });
  return fitLines([`**League Recruiting Battles — ${h.periodText}**`], lines);
}
