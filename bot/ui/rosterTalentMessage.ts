import { Buffer } from "node:buffer";
import type { APIEmbed } from "discord.js";
import {
  POSITION_GROUPS,
  STARTER_COUNTS,
  rankTeamsAtGroup,
  type DepthCounts,
  type DevTraitCounts,
  type PositionGroup,
  type RosterTalentReport,
  type TeamTalent,
} from "@/lib/roster/talent";

const REPLY_LIMIT = 1_900;
const EMBED_COLOR = 0x1f8bff;
/** Discord's limits are 4096 per description, 1024 per field, 25 fields, and 6000 per message. */
const DESCRIPTION_LIMIT = 4_000;
const FIELD_LIMIT = 1_024;
const MAX_FIELDS = 25;
const EMBED_TOTAL_LIMIT = 5_800;

const GROUP_NAMES: Record<PositionGroup, string> = {
  QB: "Quarterback", RB: "Running back", WR: "Wide receiver", TE: "Tight end", OL: "Offensive line",
  DL: "Defensive line / edge", LB: "Linebacker", DB: "Defensive back", ST: "Kicker / punter",
};

const METHOD_NOTE = "Lineup = average OVR of the best 22 (1 QB, 1 RB, 3 WR, 1 TE, 5 OL, 4 DL, 3 LB, 4 DB).";

function rating(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}

function teamLabel(team: TeamTalent): string {
  return `${team.teamName} (${team.ownerName})`;
}

function traits(counts: DevTraitCounts): string {
  return `${counts.elite} Elite / ${counts.star} Star / ${counts.impact} Impact / ${counts.normal} Normal` +
    (counts.other ? ` / ${counts.other} other` : "");
}

function depth(counts: DepthCounts): string {
  return `85+: ${counts.atLeast85}, 80+: ${counts.atLeast80}, 75+: ${counts.atLeast75}`;
}

/** Keep whole lines within Discord's limit and say how many were left out. */
function fitLines(lines: readonly string[], limit: number): string {
  const text = lines.join("\n");
  if (text.length <= limit) return text;
  const kept: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > limit - 40) break;
    kept.push(line);
    length += line.length + 1;
  }
  return [...kept, `…${lines.length - kept.length} more line(s) omitted.`].join("\n");
}

function overallLines(teams: readonly TeamTalent[]): string[] {
  return teams.map((team, index) =>
    `${index + 1}. **${teamLabel(team)}** — ${rating(team.lineupAverage)} lineup, ` +
    `${rating(team.averageOverall)} roster · ${traits(team.devTraits)}`);
}

function missingRosterLines(report: RosterTalentReport): string[] {
  return report.teamsWithoutRoster.length
    ? [`Roster unavailable: ${report.teamsWithoutRoster.map((team) => team.teamName).join(", ")}.`]
    : [];
}

/** League-wide summary for a chat reply. */
export function formatLeagueTalent(report: RosterTalentReport): string {
  const leaders = POSITION_GROUPS.flatMap((group) => {
    const leader = rankTeamsAtGroup(report.teams, group)[0];
    return leader?.positionGroups[group].playerCount
      ? [`${group} ${leader.teamName} ${rating(leader.positionGroups[group].starterAverage)}`]
      : [];
  });
  // Trailing notes are placed first in the budget so a long league can't push them out.
  const footer = [
    `**Best starters by position:** ${leaders.join(" · ")}`,
    ...missingRosterLines(report),
    METHOD_NOTE,
  ].join("\n");
  const ranking = fitLines([
    `**${report.season} roster talent comparison**`,
    ...overallLines(report.teams),
  ], REPLY_LIMIT - footer.length - 1);
  return `${ranking}\n${footer}`;
}

/** Ranking of the given teams at the requested positions for a chat reply. */
export function formatPositionTalent(
  report: RosterTalentReport,
  groups: readonly PositionGroup[],
  by: "strength" | "depth",
  teams: readonly TeamTalent[] = report.teams,
): string {
  const lines = [`**${report.season} position ${by}**`];
  for (const group of groups) {
    const ranked = rankTeamsAtGroup(teams, group, by);
    lines.push(`**${GROUP_NAMES[group]}**`);
    if (ranked.length > 1) {
      const [best, worst] = by === "depth" ? ["Deepest", "Thinnest"] : ["Strongest", "Weakest"];
      lines.push(`${best}: ${teamLabel(ranked[0])}. ${worst}: ${teamLabel(ranked[ranked.length - 1])}.`);
    }
    ranked.forEach((team, index) => {
      const talent = team.positionGroups[group];
      const top = talent.topPlayers[0];
      lines.push(`${index + 1}. **${teamLabel(team)}** — ${rating(talent.starterAverage)} top ${STARTER_COUNTS[group]}, ` +
        `${rating(talent.averageOverall)} group (${depth(talent.depth)})${top ? ` · ${top.name} ${top.overall}` : ""}`);
    });
  }
  return fitLines([...lines, ...missingRosterLines(report)], REPLY_LIMIT);
}

function groupLines(report: RosterTalentReport, team: TeamTalent): string[] {
  return POSITION_GROUPS.map((group) => {
    const talent = team.positionGroups[group];
    const rank = report.positionRankings[group].indexOf(team.teamKey) + 1;
    return `${group} #${rank}: ${rating(talent.starterAverage)} starters, ${rating(talent.averageOverall)} group ` +
      `(${talent.depth.atLeast85}/${talent.depth.atLeast80}/${talent.depth.atLeast75})`;
  });
}

/** Breakdown of selected teams for a chat reply, with ranks relative to the whole league. */
export function formatTeamTalent(report: RosterTalentReport, teams: readonly TeamTalent[]): string {
  const lines = [`**${report.season} roster talent** (ranks are league-wide; parentheses are 85+/80+/75+ counts)`];
  for (const team of teams) {
    lines.push(
      `**#${report.teams.indexOf(team) + 1} ${teamLabel(team)}** — ${rating(team.lineupAverage)} lineup, ` +
        `${rating(team.averageOverall)} roster`,
      traits(team.devTraits),
      ...groupLines(report, team),
      ...team.returning.notes,
    );
  }
  return fitLines(lines, REPLY_LIMIT);
}

/** Every team's complete breakdown and every ranking, as Markdown. */
export function formatFullTalentReport(report: RosterTalentReport, notes: readonly string[] = []): string {
  const lines = [
    `# ${report.season} Roster Talent Report`,
    "",
    ...[...notes, ...missingRosterLines(report), METHOD_NOTE,
      "Position groups rank by starter average. Depth counts are cumulative.",
      ...(report.unmappedPositions.length
        ? [`Positions counted only in team totals: ${report.unmappedPositions.join(", ")}.`] : [])]
      .map((note) => `- ${note}`),
    "",
    "## Overall talent ranking",
    "",
    ...overallLines(report.teams),
    "",
    "## Position-group rankings",
  ];
  for (const group of POSITION_GROUPS) {
    lines.push("", `### ${GROUP_NAMES[group]} (top ${STARTER_COUNTS[group]})`, "");
    rankTeamsAtGroup(report.teams, group).forEach((team, index) => {
      const talent = team.positionGroups[group];
      lines.push(`${index + 1}. ${teamLabel(team)} — ${rating(talent.starterAverage)} starters, ` +
        `${rating(talent.averageOverall)} group, ${depth(talent.depth)}`);
    });
  }
  lines.push("", "## Team breakdowns");
  report.teams.forEach((team, index) => {
    lines.push(
      "",
      `### ${index + 1}. ${teamLabel(team)}`,
      "",
      `- Lineup ${rating(team.lineupAverage)}, full roster ${rating(team.averageOverall)} (${team.playerCount} players)`,
      `- Dev traits: ${traits(team.devTraits)}`,
      `- Roster depth: ${depth(team.depth)}`,
      ...team.returning.notes.map((note) => `- ${note}`),
      "",
      "| Group | Rank | Players | Starters | Average | 85+ | 80+ | 75+ | Top players |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
      ...POSITION_GROUPS.map((group) => {
        const talent = team.positionGroups[group];
        const top = talent.topPlayers.map((player) =>
          `${player.name} ${player.position} ${player.overall} ${player.classYear} ${player.devTrait}`.replace(/\|/g, "/"));
        return `| ${group} | ${report.positionRankings[group].indexOf(team.teamKey) + 1} | ${talent.playerCount} | ` +
          `${rating(talent.starterAverage)} | ${rating(talent.averageOverall)} | ${talent.depth.atLeast85} | ` +
          `${talent.depth.atLeast80} | ${talent.depth.atLeast75} | ${top.join("; ") || "—"} |`;
      }),
    );
  });
  return `${lines.join("\n")}\n`;
}

export function buildTalentReportFile(report: RosterTalentReport, notes?: readonly string[]) {
  return {
    attachment: Buffer.from(formatFullTalentReport(report, notes), "utf8"),
    name: `roster-talent-${report.season}.md`,
  };
}

/**
 * Preseason / Week 0 channel post. As many teams as Discord allows are shown
 * inline; the attached file always contains every team.
 */
export function buildRosterAnalysisMessage(
  report: RosterTalentReport,
  periodName: string,
  notes: readonly string[] = [],
) {
  const title = `🏈 ${report.season} Roster Talent Report — ${periodName}`.slice(0, 256);
  const description = fitLines([
    ...notes,
    ...missingRosterLines(report),
    "**Overall talent ranking**",
    ...overallLines(report.teams),
    METHOD_NOTE,
  ], DESCRIPTION_LIMIT);
  const fields = [{
    name: "Position-group rankings (top 3 by starter average)",
    value: fitLines(POSITION_GROUPS.map((group) =>
      `**${group}:** ${rankTeamsAtGroup(report.teams, group).slice(0, 3)
        .map((team) => `${team.teamName} ${rating(team.positionGroups[group].starterAverage)}`).join(" · ")}`), FIELD_LIMIT),
  }];
  const footer = "Full rankings and every team's breakdown are attached. Team parentheses: 85+/80+/75+ counts.";
  let total = title.length + description.length + footer.length + fields[0].name.length + fields[0].value.length;
  for (const [index, team] of report.teams.entries()) {
    const field = {
      name: `${index + 1}. ${teamLabel(team)}`.slice(0, 256),
      value: fitLines([...groupLines(report, team), ...team.returning.notes], FIELD_LIMIT),
    };
    total += field.name.length + field.value.length;
    if (fields.length >= MAX_FIELDS || total > EMBED_TOTAL_LIMIT) break;
    fields.push(field);
  }
  const embed: APIEmbed = {
    title,
    description,
    color: EMBED_COLOR,
    fields,
    footer: { text: footer },
    timestamp: report.generatedAt,
  };
  return {
    embeds: [embed],
    files: [buildTalentReportFile(report, notes)],
    allowedMentions: { parse: [] },
  };
}
