import { createHash, randomUUID } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, DiscordAPIError, RESTJSONErrorCodes } from "discord.js";
import type { ButtonInteraction, Guild, Message } from "discord.js";
import { logError, logWarn } from "@/bot/logger";
import { canonicalCoachName, loadCoachSeasons, normalizeHistoryName, sameProgram } from "@/bot/coachHistory";
import { approvedMemoryChannels, withMemoryLock } from "@/bot/memory";
import { getPvpScoreStore, type PvpScore, type ScoreDetails } from "@/bot/store/pvpScoreStore";
import { extractScoreReport, type ScoreTeam } from "@/lib/grok/scoreReport";
import { findLeagueOwnerByName, LEAGUE_OWNERS, messageMentionsName } from "@/lib/grok/roasts";
import type { ReadySummaryEntry } from "@/lib/types";
import type { CoachAssignment, CoachSeason } from "@/bot/store/coachHistoryStore";

const PREFIX = "pvp-score";
const DRAFT_LIFETIME_MS = 24 * 60 * 60 * 1000;
const EXTRACTION_TIMEOUT_MS = 30_000;

function isPossibleReport(text: string): boolean {
  return /\b(score|scored|result|final|beat|beats|defeated|won|win|lost|loss|played|game|matchup|versus|vs)\b/i.test(text) ||
    /\b\d{1,3}\s*[-–:]\s*\d{1,3}\b/.test(text);
}

function coachForProgram(assignments: CoachAssignment[], name: string): string | undefined {
  const matches = assignments.filter((candidate) => sameProgram(candidate.program, name));
  if (matches.length !== 1) return undefined;
  const coach = canonicalCoachName(matches[0].coach);
  return assignments.filter((candidate) =>
    normalizeHistoryName(canonicalCoachName(candidate.coach)) === normalizeHistoryName(coach)).length === 1
    ? coach : undefined;
}

function coachForScore(assignments: CoachAssignment[], program: string, saved?: string): string | undefined {
  const historical = coachForProgram(assignments, program);
  if (historical) return historical;
  if (!saved || assignments.some((assignment) => sameProgram(assignment.program, program) ||
    normalizeHistoryName(canonicalCoachName(assignment.coach)) === normalizeHistoryName(canonicalCoachName(saved)))) {
    return undefined;
  }
  return canonicalCoachName(saved);
}

async function roster(entries: ReadySummaryEntry[], seasons: CoachSeason[], guild: Guild): Promise<ScoreTeam[]> {
  const resolved = await Promise.all(entries.map(async ({ team }) => {
    if (!team.userId) return { id: team.id, name: team.name, source: "current" as const };
    let member;
    try {
      member = await guild.members.fetch(team.userId);
    } catch (error) {
      if (!(error instanceof DiscordAPIError) || error.code !== RESTJSONErrorCodes.UnknownMember) throw error;
      logWarn(`Registered Discord member ${team.userId} is no longer in the guild; cannot resolve their current team.`);
      return { id: team.id, name: team.name, userId: team.userId, source: "current" as const };
    }
    const names = [member.displayName, member.user.globalName, member.user.username]
      .filter((name): name is string => Boolean(name));
    const known = LEAGUE_OWNERS.filter((entry) =>
      [entry.owner, ...(entry.aliases ?? [])].some((alias) =>
        names.some((name) => messageMentionsName(name, alias))));
    const owner = known.length === 1 ? known[0].owner : known.length === 0 ? member.user.username : undefined;
    return {
      id: team.id, name: team.name, owner, aliases: known.length === 1 ? known[0].aliases : undefined,
      userId: team.userId, source: "current" as const,
    };
  }));
  const current = resolved.map((team) => {
    if (!team.owner) return team;
    const owner = normalizeHistoryName(canonicalCoachName(team.owner));
    const matches = resolved.filter((other) =>
      other.owner && normalizeHistoryName(canonicalCoachName(other.owner)) === owner);
    return matches.length === 1 ? team : { ...team, owner: undefined, aliases: undefined };
  });
  const historical = seasons.flatMap(({ year, assignments }) => {
    const recorded: ScoreTeam[] = assignments.map(({ program }) => {
    const currentTeam = current.find((team) => sameProgram(team.name, program));
    const owner = coachForProgram(assignments, program);
    const known = owner ? findLeagueOwnerByName(owner) : undefined;
    const currentCoach = owner ? current.find((team) =>
      team.owner && normalizeHistoryName(team.owner) === normalizeHistoryName(owner)) : undefined;
    return {
      id: currentTeam?.id ?? `historical:${createHash("sha256").update(normalizeHistoryName(program)).digest("hex")}`,
      name: currentTeam?.name ?? program, owner, aliases: known?.aliases,
      userId: currentCoach?.userId, season: year, source: "history",
    };
    });
    const fallback: ScoreTeam[] = current.filter((team) => {
      if (!team.owner) return false;
      const owner = normalizeHistoryName(canonicalCoachName(team.owner));
      return !assignments.some((assignment) =>
        normalizeHistoryName(canonicalCoachName(assignment.coach)) === owner || sameProgram(assignment.program, team.name));
    })
      .map((team) => ({ ...team, season: year }));
    return [...recorded, ...fallback];
  });
  return [...current, ...historical];
}

function missingFields(details: ScoreDetails): string[] {
  const missing: string[] = [];
  if (details.year === undefined) missing.push("season year");
  if (!details.week) missing.push("week or postseason game");
  if (!details.teamOneId || !details.teamTwoId) missing.push("both teams or owners");
  if (details.teamOneScore === undefined || details.teamTwoScore === undefined) missing.push("each team's score");
  return missing;
}

function canonicalize(details: ScoreDetails): ScoreDetails {
  if (!details.teamOneId || !details.teamTwoId || details.teamOneId < details.teamTwoId) return details;
  return {
    ...details,
    teamOneId: details.teamTwoId,
    teamOneName: details.teamTwoName,
    teamOneCoach: details.teamTwoCoach,
    teamOneScore: details.teamTwoScore,
    teamTwoId: details.teamOneId,
    teamTwoName: details.teamOneName,
    teamTwoCoach: details.teamOneCoach,
    teamTwoScore: details.teamOneScore,
  };
}

function revisionToken(revisionId: string): string {
  return createHash("sha256").update(revisionId).digest("hex").slice(0, 16);
}

function controls(id: string, reporterId: string, revisionId?: string): ActionRowBuilder<ButtonBuilder> {
  const replace = revisionId !== undefined;
  const suffix = replace ? `:${revisionToken(revisionId)}` : "";
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${PREFIX}:${replace ? "replace" : "confirm"}:${id}:${reporterId}${suffix}`)
      .setLabel(replace ? "Replace existing score" : "Confirm score")
      .setStyle(replace ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`${PREFIX}:cancel:${id}:${reporterId}`)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Secondary),
  );
}

function describe(details: ScoreDetails, teams: ScoreTeam[]): string {
  const label = (id?: string, fallback?: string, coach?: string) => {
    const team = teams.find((candidate) => candidate.id === id);
    const name = team?.name ?? fallback ??
      (id === details.teamOneId ? details.teamOneName : id === details.teamTwoId ? details.teamTwoName : undefined);
    const owner = team?.owner ?? coach;
    return owner && name ? `${owner} (${name})` : name ?? "Unknown team";
  };
  const one = label(details.teamOneId, details.teamOneName, details.teamOneCoach);
  const two = label(details.teamTwoId, details.teamTwoName, details.teamTwoCoach);
  const homeCoach = details.homeTeamId === details.teamOneId ? details.teamOneCoach : details.teamTwoCoach;
  const home = details.homeTeamId ? `\nHome: ${label(details.homeTeamId, undefined, homeCoach)}` : "\nHome: not specified";
  return `**${details.year} ${details.week}**\n${one}: **${details.teamOneScore}**\n${two}: **${details.teamTwoScore}**${home}`;
}

async function extractWithTimeout(
  text: string, userId: string, teams: ScoreTeam[], previous?: ScoreDetails,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Score extraction timed out.")), EXTRACTION_TIMEOUT_MS);
  });
  return Promise.race([extractScoreReport(text, userId, teams, previous), timeout])
    .finally(() => clearTimeout(timer));
}

/** Called under the shared memory lock. Returns whether the message was handled. */
export async function handleScoreMessage(
  message: Message<true>, text: string, entries: ReadySummaryEntry[],
): Promise<boolean> {
  const channels = approvedMemoryChannels(message.channelId);
  const store = getPvpScoreStore();
  let draft = channels.length
    ? await store.getDraft(message.guildId, message.channelId, message.author.id)
    : undefined;
  if (draft && Date.now() - Date.parse(draft.updatedAt) > DRAFT_LIFETIME_MS) {
    await store.deleteDraft(draft.id, message.author.id);
    draft = undefined;
  }
  if (!draft && !isPossibleReport(text)) return false;
  if (draft && /^(?:cancel|cancel score|cancel report)[.!]?$/i.test(text.trim())) {
    await store.deleteDraft(draft.id, message.author.id);
    await message.reply({ content: "Score report cancelled.", allowedMentions: { parse: [], repliedUser: false } });
    return true;
  }

  const seasons = channels.length ? await loadCoachSeasons(message.guildId, message.channelId) : [];
  const teams = await roster(entries, seasons, message.guild);
  const result = await extractWithTimeout(text, message.author.id, teams, draft?.details);
  if (!result.isReport) {
    if (draft && (/^\s*\d/.test(text) || /\b(?:week|bowl|playoffs?|cfp|quarterfinals?|semifinals?|championship|natty)\b/i.test(text))) {
      await message.reply({
        content: "I couldn't match that to the pending report. Mention me with the missing details, or say \"cancel report\".",
        allowedMentions: { parse: [], repliedUser: false },
      });
      return true;
    }
    return false;
  }
  if (!channels.length) {
    await message.reply({
      content: "I can only record scores in an approved memory channel.",
      allowedMentions: { parse: [], repliedUser: false },
    });
    return true;
  }

  const details = canonicalize(result.details);
  const id = randomUUID();
  await store.saveDraft({
    id, guildId: message.guildId, channelId: message.channelId,
    reporterId: message.author.id, details, updatedAt: new Date().toISOString(),
    historyRevisionId: seasons.find((season) => season.year === details.year)?.revisionId,
  });
  const missing = missingFields(details);
  if (missing.length) {
    const unresolvedCoaches = [
      !details.teamOneId ? details.teamOneCoach : undefined,
      !details.teamTwoId ? details.teamTwoCoach : undefined,
    ].filter((coach): coach is string => Boolean(coach));
    const historyHelp = unresolvedCoaches.length && details.year !== undefined
      ? ` I couldn't determine ${unresolvedCoaches.join(" and ")}'s ${details.year} program. ` +
        "Check their registered team or tell me their coach/program assignments for that season, then repeat the score report."
      : "";
    await message.reply({
      content: `I need ${missing.join(", ")}.${historyHelp} Mention me again with the missing details, or say "cancel report".`,
      allowedMentions: { parse: [], repliedUser: false },
    });
  } else {
    const seasonTeams = teams.filter((team) => team.season === details.year);
    const displayTeams = seasonTeams.length ? seasonTeams : teams.filter((team) => team.season === undefined);
    const usesCurrent = [details.teamOneId, details.teamTwoId].some((id) =>
      displayTeams.some((team) => team.id === id && team.source === "current"));
    const warning = usesCurrent ? "\nUnspecified programs use the currently registered teams; check them for an older season." : "";
    await message.reply({
      content: `Did I get this PvP result right?\n${describe(details, displayTeams)}${warning}\nOnly the reporter can confirm.`,
      components: [controls(id, message.author.id)],
      allowedMentions: { parse: [], repliedUser: false },
    });
  }
  return true;
}

/** Confirm, reject, or explicitly replace a member-reported score. */
export async function handleScoreButton(interaction: ButtonInteraction): Promise<boolean> {
  if (!interaction.customId.startsWith(`${PREFIX}:`)) return false;
  const match = interaction.customId.match(/^pvp-score:(confirm|replace|cancel):([0-9a-f-]{36}):(\d+)(?::([a-f0-9]{16}))?$/);
  if (!match || match[3] !== interaction.user.id) {
    await interaction.reply({ content: "Only the reporter can confirm this score.", ephemeral: true });
    return true;
  }
  await interaction.deferUpdate();
  try {
    await withMemoryLock(async () => {
      const store = getPvpScoreStore();
      const draft = await store.getDraftById(match[2]);
      if (!draft || draft.reporterId !== interaction.user.id ||
          draft.guildId !== interaction.guildId || draft.channelId !== interaction.channelId ||
          Date.now() - Date.parse(draft.updatedAt) > DRAFT_LIFETIME_MS) {
        await interaction.editReply({ content: "That score report has expired or been replaced.", components: [] });
        return;
      }
      if (match[1] === "cancel") {
        await store.deleteDraft(draft.id, interaction.user.id);
        await interaction.editReply({ content: "Score report cancelled.", components: [] });
        return;
      }
      if (missingFields(draft.details).length) {
        await interaction.editReply({ content: "The score report is incomplete; mention me to finish it.", components: [] });
        return;
      }
      const currentSeasons = await loadCoachSeasons(draft.guildId, draft.channelId);
      if (currentSeasons.find((season) => season.year === draft.details.year)?.revisionId !== draft.historyRevisionId) {
        await interaction.editReply({
          content: "The coach history for this season changed. Please submit the score again to review the matchup.",
          components: [],
        });
        return;
      }
      const channels = approvedMemoryChannels(interaction.channelId);
      let expectedRevisionId: string | undefined;
      let result: Awaited<ReturnType<typeof store.confirmDraft>>;
      if (match[1] === "replace") {
        const existing = await store.findScore(draft.guildId, channels, draft.details);
        if (!existing || !match[4]) {
          await interaction.editReply({ content: "The existing score is no longer available. Please submit the report again.", components: [] });
          return;
        }
        expectedRevisionId = existing.revisionId;
        result = revisionToken(existing.revisionId) === match[4]
          ? await store.confirmDraft(draft.id, interaction.user.id, true, channels, expectedRevisionId)
          : "conflict";
      } else {
        result = await store.confirmDraft(draft.id, interaction.user.id, false, channels);
      }
      if (result === "conflict") {
        const existing = await store.findScore(draft.guildId, channels, draft.details);
        if (!existing) {
          throw new Error("Could not load the conflicting PvP score.");
        }
        const history = currentSeasons.find((season) => season.year === draft.details.year);
        const assignments = history?.assignments ?? [];
        const displayTeams = history ? [existing, draft.details].flatMap((details) =>
          [details.teamOneId, details.teamTwoId].flatMap((id, index) => {
            const name = index === 0 ? details.teamOneName : details.teamTwoName;
            if (!id || !name) return [];
            const saved = index === 0 ? details.teamOneCoach : details.teamTwoCoach;
            const owner = coachForScore(assignments, name, saved);
            return [{ id, name, owner }];
          })) : [];
        await interaction.editReply({
          content: `A different score is already recorded.\n\n**Current:**\n${describe({
            ...existing,
            teamOneCoach: coachForScore(assignments, existing.teamOneName, existing.teamOneCoach),
            teamTwoCoach: coachForScore(assignments, existing.teamTwoName, existing.teamTwoCoach),
          }, displayTeams)}` +
            `\n\n**Proposed:**\n${describe(draft.details, displayTeams)}\n\nReplace it?`,
          components: [controls(draft.id, draft.reporterId, existing.revisionId)],
        });
      } else {
        const content = result === "saved" ? "Score confirmed and recorded."
          : result === "duplicate" ? "That score was already recorded."
          : result === "blocked" ? "This score cannot be recorded in the current memory channels."
          : result === "history_changed" ? "The coach history for this season changed. Please submit the score again to review the matchup."
          : "That score report has expired or been replaced.";
        await interaction.editReply({ content, components: [] });
      }
    });
  } catch (error) {
    logError("Failed to confirm PvP score", error);
    await interaction.editReply({ content: "I couldn't record that score. Please try again; the error was logged.", components: [] });
  }
  return true;
}

function scoreWithCoachHistory(score: PvpScore, seasons: CoachSeason[]): PvpScore {
  const assignments = seasons.find((season) => season.year === score.year)?.assignments ?? [];
  return {
    ...score,
    teamOneCoach: coachForScore(assignments, score.teamOneName, score.teamOneCoach),
    teamTwoCoach: coachForScore(assignments, score.teamTwoName, score.teamTwoCoach),
  };
}

/** Load the complete accessible ledger, including older pages. */
export async function loadAllPvpScores(guildId: string, channelId: string): Promise<PvpScore[]> {
  const channels = approvedMemoryChannels(channelId);
  if (!channels.length) return [];
  const store = getPvpScoreStore();
  const seasons = await loadCoachSeasons(guildId, channelId);
  const scores: PvpScore[] = [];
  for (;;) {
    const page = await store.listScores(guildId, channels, 500, scores.length);
    if (!page.length) break;
    scores.push(...page);
  }
  return scores.map((score) => scoreWithCoachHistory(score, seasons));
}

