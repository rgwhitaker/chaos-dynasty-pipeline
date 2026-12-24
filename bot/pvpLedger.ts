import { Buffer } from "node:buffer";
import type { Message } from "discord.js";
import { approvedMemoryChannels } from "@/bot/memory";
import { canonicalCoachName, normalizeHistoryName } from "@/bot/coachHistory";
import { loadAllPvpScores } from "@/bot/pvpScores";
import type { PvpScore } from "@/bot/store/pvpScoreStore";
import { LEAGUE_OWNERS, messageMentionsName } from "@/lib/grok/roasts";

function ledgerRequest(text: string): "table" | "coaches" | "teams" | "head-to-head" | undefined {
  // Elo and prediction questions need the rankings only the chat context has.
  if (/\b(?:elo|power\s+rank(?:ings?|ed|s)?|favou?red|favou?rites?|odds|win\s+probabilit(?:y|ies))\b/i.test(text)) return undefined;
  if (/\b(?:averages?|avg|mean|median|differentials?|margins?|points?|scoring|trends?|analy[sz]e|analysis|compare|comparison)\b/i.test(text) ||
    /\b(?:(?:19|20|21)\d{2}|2200)\b/.test(text) ||
    /\b\d{1,3}\s*(?:to|[-\u2013:])\s*\d{1,3}\b/i.test(text) ||
    /\b(?:home|away|season|week|postseason|playoffs?|bowl|championship|recent|last|latest|first)\b/i.test(text)) {
    return undefined;
  }
  const mentionedOwners = LEAGUE_OWNERS.filter(({ owner, aliases }) =>
    [owner, ...(aliases ?? [])].some((name) => messageMentionsName(text, name)));
  if (/\b(?:record|wins?|loss(?:es)?|matchups?|head[\s-]*to[\s-]*head)\b/i.test(text) &&
    (/\b(?:between|against|versus|vs\.?|head[\s-]*to[\s-]*head)\b/i.test(text) ||
      mentionedOwners.length === 2)) return "head-to-head";
  if (LEAGUE_OWNERS.some(({ owner, aliases }) =>
    [owner, ...(aliases ?? [])].some((name) => messageMentionsName(text, name)))) return undefined;
  if (/\b(?:rank|ranking|rankings|standings|leaderboard)\b/i.test(text) &&
    /\b(?:all|each|every|everyone|league|members|coaches|owners|teams)\b/i.test(text) &&
    /\bwin(?:ning)?\s*(?:percentage|percent|rate|%)/i.test(text)) {
    return /\bteams?\b/i.test(text) ? "teams" : "coaches";
  }
  if (/\b(?:each|every|all)\s+(?:team|member|coach|owner)s?\b/i.test(text) &&
    /\bwin(?:ning)?\s*(?:percentage|percent|rate|%)/i.test(text)) {
    return /\bteams?\b/i.test(text) ? "teams" : "coaches";
  }
  if (/\b(?:all|every|entire|full)\b/i.test(text) &&
    /\b(?:list|show|print|display|give|table)\b/i.test(text) &&
    /\b(?:games|scores|results|matchups)\b/i.test(text)) return "table";
  return undefined;
}

function cell(value: string): string {
  return value.replace(/[\r\n|`]/g, " ").trim();
}

function resultsTable(scores: PvpScore[]): string {
  const lines = [
    `Confirmed PvP results: ${scores.length} game(s).`,
    "| Season | Week / game | Coach (team) | Score | Coach (team) | Score | Home |",
    "| --- | --- | --- | ---: | --- | ---: | --- |",
  ];
  for (const score of scores) {
    const label = (coach: string | undefined, team: string) =>
      coach ? `${cell(coach)} (${cell(team)})` : `${cell(team)} (coach unknown)`;
    const home = score.homeTeamId === score.teamOneId ? score.teamOneName
      : score.homeTeamId === score.teamTwoId ? score.teamTwoName : "Not specified";
    lines.push(`| ${score.year} | ${cell(score.week)} | ${label(score.teamOneCoach, score.teamOneName)} | ${score.teamOneScore}` +
      ` | ${label(score.teamTwoCoach, score.teamTwoName)} | ${score.teamTwoScore} | ${cell(home)} |`);
  }
  return lines.join("\n");
}

function recordsFor(scores: PvpScore[], group: "coaches" | "teams", currentTeams: string[]) {
  const records = new Map<string, { name: string; wins: number; losses: number; ties: number }>();
  const recordFor = (name: string) => {
    const canonical = group === "coaches" ? canonicalCoachName(name) : name.trim().replace(/\s+/g, " ");
    const key = normalizeHistoryName(canonical);
    let record = records.get(key);
    if (!record) {
      record = { name: canonical, wins: 0, losses: 0, ties: 0 };
      records.set(key, record);
    }
    return record;
  };
  if (group === "coaches") {
    for (const { owner } of LEAGUE_OWNERS) recordFor(owner);
  } else {
    for (const team of currentTeams) recordFor(team);
  }
  let unknownSides = 0;
  for (const score of scores) {
    if (group === "coaches" && score.teamOneCoach && score.teamTwoCoach &&
      normalizeHistoryName(canonicalCoachName(score.teamOneCoach)) ===
        normalizeHistoryName(canonicalCoachName(score.teamTwoCoach))) {
      unknownSides += 2;
      continue;
    }
    for (const [coach, own, opponent] of [
      [group === "coaches" ? score.teamOneCoach : score.teamOneName, score.teamOneScore, score.teamTwoScore],
      [group === "coaches" ? score.teamTwoCoach : score.teamTwoName, score.teamTwoScore, score.teamOneScore],
    ] as const) {
      if (!coach) {
        unknownSides++;
        continue;
      }
      const record = recordFor(coach);
      if (own > opponent) record.wins++;
      else if (own < opponent) record.losses++;
      else record.ties++;
    }
  }
  const games = (record: { wins: number; losses: number; ties: number }) =>
    record.wins + record.losses + record.ties;
  const percentage = (record: { wins: number; losses: number; ties: number }) =>
    (record.wins + record.ties / 2) / games(record);
  const sorted = [...records.values()].sort((a, b) =>
    (games(b) ? percentage(b) : -1) - (games(a) ? percentage(a) : -1) || a.name.localeCompare(b.name));
  return {
    records: sorted.map((record) => ({
      ...record, games: games(record),
      winPercentage: games(record) ? Number((percentage(record) * 100).toFixed(1)) : null,
    })),
    unknownSides,
  };
}

export function summarizePvpScores(scores: PvpScore[]) {
  const { records, unknownSides } = recordsFor(scores, "coaches", []);
  const matchups = new Map<string, {
    coachOne: string; coachTwo: string; coachOneWins: number; coachTwoWins: number; ties: number;
  }>();
  let unattributedGames = 0;
  for (const score of scores) {
    const one = score.teamOneCoach && canonicalCoachName(score.teamOneCoach);
    const two = score.teamTwoCoach && canonicalCoachName(score.teamTwoCoach);
    if (!one || !two || normalizeHistoryName(one) === normalizeHistoryName(two)) {
      unattributedGames++;
      continue;
    }
    const ordered = [one, two].sort((a, b) => normalizeHistoryName(a).localeCompare(normalizeHistoryName(b)));
    const key = JSON.stringify(ordered.map(normalizeHistoryName));
    let matchup = matchups.get(key);
    if (!matchup) {
      matchup = { coachOne: ordered[0], coachTwo: ordered[1], coachOneWins: 0, coachTwoWins: 0, ties: 0 };
      matchups.set(key, matchup);
    }
    if (score.teamOneScore === score.teamTwoScore) matchup.ties++;
    else {
      const winner = score.teamOneScore > score.teamTwoScore ? one : two;
      if (normalizeHistoryName(winner) === normalizeHistoryName(matchup.coachOne)) matchup.coachOneWins++;
      else matchup.coachTwoWins++;
    }
  }
  return {
    confirmedGames: scores.length, unknownCoachSides: unknownSides, gamesWithUnattributedMatchup: unattributedGames,
    coachRecords: records, headToHead: [...matchups.values()],
  };
}

function standings(scores: PvpScore[], group: "coaches" | "teams", currentTeams: string[]): string {
  const { records, unknownSides } = recordsFor(scores, group, currentTeams);
  const lines = [
    `PvP win percentages by ${group === "teams" ? "program" : "coach"} across ${scores.length} confirmed game(s) (W-L-T; ties count as half a win):`,
    ...records.map((record) => {
      const percent = record.winPercentage !== null ? `${record.winPercentage.toFixed(1)}%` : "N/A";
      return `- ${cell(record.name)}: ${percent} (${record.wins}-${record.losses}-${record.ties})`;
    }),
  ];
  if (unknownSides) lines.push(`${unknownSides} game side(s) have an unknown coach and are excluded from that coach's record.`);
  return lines.join("\n");
}

function headToHead(text: string, scores: PvpScore[]): string {
  const names = new Map<string, { name: string; terms: string[] }>();
  const add = (name: string, aliases: readonly string[] = []) => {
    const canonical = canonicalCoachName(name);
    const key = normalizeHistoryName(canonical);
    const existing = names.get(key);
    if (existing) existing.terms.push(name, ...aliases);
    else names.set(key, { name: canonical, terms: [name, canonical, ...aliases] });
  };
  for (const { owner, aliases } of LEAGUE_OWNERS) add(owner, aliases);
  for (const score of scores) {
    if (score.teamOneCoach) add(score.teamOneCoach);
    if (score.teamTwoCoach) add(score.teamTwoCoach);
  }
  const matched = [...names.values()].filter(({ terms }) =>
    terms.some((term) => messageMentionsName(text, term)));
  if (matched.length !== 2) {
    return "I couldn't uniquely identify two coaches. Please ask for the head-to-head record using both coach names.";
  }
  const [first, second] = matched;
  const firstKey = normalizeHistoryName(first.name);
  const secondKey = normalizeHistoryName(second.name);
  const { headToHead: matchups, gamesWithUnattributedMatchup: unknownGames } = summarizePvpScores(scores);
  const matchup = matchups.find((entry) => {
    const one = normalizeHistoryName(entry.coachOne);
    const two = normalizeHistoryName(entry.coachTwo);
    return (one === firstKey && two === secondKey) || (one === secondKey && two === firstKey);
  });
  const firstWins = matchup ? (normalizeHistoryName(matchup.coachOne) === firstKey ? matchup.coachOneWins : matchup.coachTwoWins) : 0;
  const secondWins = matchup ? (normalizeHistoryName(matchup.coachOne) === secondKey ? matchup.coachOneWins : matchup.coachTwoWins) : 0;
  const ties = matchup?.ties ?? 0;
  const count = firstWins + secondWins + ties;
  const warning = unknownGames
    ? `\n${unknownGames} confirmed game(s) have an unknown coach, so some matchups could not be attributed.` : "";
  return `Head-to-head across ${count} confirmed game(s): ${cell(first.name)} ${firstWins} wins, ` +
    `${cell(second.name)} ${secondWins} wins, ${ties} ties.${warning}`;
}

/** Answer unfiltered ledger and win-percentage requests without relying on model arithmetic. */
export async function handlePvpLedgerRequest(message: Message<true>, text: string, currentTeams: string[]): Promise<string | undefined> {
  const request = ledgerRequest(text);
  if (!request) return undefined;
  if (!approvedMemoryChannels(message.channelId).length) {
    const content = "I can only access the score ledger in an approved memory channel.";
    await message.reply({ content,
      allowedMentions: { parse: [], repliedUser: false } });
    return content;
  }
  const scores = await loadAllPvpScores(message.guildId, message.channelId);
  const content = request === "table" ? resultsTable(scores)
    : request === "head-to-head" ? headToHead(text, scores) : standings(scores, request, currentTeams);
  const allowedMentions: { parse: []; repliedUser: boolean } = { parse: [], repliedUser: false };
  if (content.length <= 1900) {
    await message.reply({ content, allowedMentions });
    return content;
  } else {
    const attachmentMessage = `The ${scores.length}-game PvP ${request === "table" ? "results table" : "standings"} is attached.`;
    await message.reply({
      content: attachmentMessage,
      files: [{ attachment: Buffer.from(content, "utf8"), name: `pvp-${request}.txt` }],
      allowedMentions,
    });
    return attachmentMessage;
  }
}
