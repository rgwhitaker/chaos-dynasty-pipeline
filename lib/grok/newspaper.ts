import { withAiUsageScope } from "@/lib/ai/metering";
import { generateNarrative } from "@/lib/grok/client";
import type { NewsletterPacket, NewsletterSectionId } from "@/lib/newsletter/packet";
import { buildFallbackEditorial, type NewsletterEditorial } from "@/lib/newsletter/render";
import type { NewspaperContent, PowerPollEntry } from "@/lib/types";

export type { NewsletterEditorial };

/**
 * Minimal team information the newspaper generator needs. Kept intentionally
 * small so callers can pass whatever league data they have available.
 */
export interface NewspaperTeamInput {
  name: string;
  abbreviation?: string;
  /** Whether the team was marked ready for the week that just ended. */
  wasReady?: boolean;
}

/** Everything the generator knows about the week being written up. */
export interface NewspaperGenerationContext {
  dynastyId: string;
  /** The week the newspaper covers (the one that just ended). */
  weekNumber: number;
  teams: NewspaperTeamInput[];
}

/** Result of a generation call: the structured content plus the model used. */
export interface GeneratedNewspaperResult {
  content: NewspaperContent;
  model: string;
}

const SYSTEM_PROMPT =
  "You are the editor-in-chief of the CHAOS CFB 27 Dynasty's weekly sports " +
  "newspaper. You write punchy, entertaining college-football-style coverage " +
  "with a chaotic, high-energy voice. Keep it fun and a little dramatic, but " +
  "never offensive. You always respond with a single valid JSON object and no " +
  "surrounding prose or markdown code fences. Never use em dashes, en dashes, or double hyphens. Use commas, periods, colons, or rewrite the sentence.";

const DAILY_DRIVE_SYSTEM_PROMPT =
  'You are the lead studio host and editor of "The Daily Drive", the weekly college-football ' +
  "dynasty studio show and newsletter for the Chaos Dynasty. Write with a punchy college-football " +
  "studio-show voice, fun, sharp, and a little dramatic, never offensive. " +
  "Strict grounding rules: use ONLY team names, coach/owner names, player names, scores, ratings, " +
  "records, and stats that explicitly appear in the provided JSON packet. NEVER invent numbers, " +
  "scores, stats, rankings, or names. NEVER write blurbs for sections missing from the packet. " +
  "Respond with a single valid JSON object and no surrounding prose or markdown code fences. Never use em dashes, en dashes, or double hyphens. Use commas, periods, colons, or rewrite the sentence.";

const VALID_SECTION_IDS: readonly NewsletterSectionId[] = [
  "results",
  "standouts",
  "elo",
  "recruiting",
  "records",
  "rumors",
  "slate",
  "storylines",
];

const DEFAULT_EDITORIAL_TIMEOUT_MS = 25_000;

const COMMON_HEADLINE_WORDS = new Set([
  "the", "a", "an", "in", "at", "on", "to", "for", "of", "and", "or", "but", "with", "from", "by",
  "over", "under", "into", "out", "off", "up", "down", "after", "before", "as", "is", "are", "was",
  "were", "be", "been", "week", "season", "preview", "weekly", "edition", "recap", "upset",
  "upsets", "elo", "movers", "power", "rankings", "ranking", "recruiting", "trail", "class",
  "classes", "slate", "storylines", "storyline", "watch", "game", "games", "top", "big", "huge",
  "wild", "chaos", "dynasty", "daily", "drive", "lead", "leads", "leader", "stuns", "stun",
  "surges", "surge", "drops", "drop", "takes", "take", "holds", "hold", "headlines", "headline",
  "rivalry", "matchup", "matchups", "showdown", "clash", "title", "playoff", "playoffs", "bowl",
  "conference", "national", "championship", "college", "football", "coach", "coaches", "team",
  "teams", "user", "cpu", "fresh", "first", "next", "last", "new", "old", "no", "number", "all",
  "one", "two", "three", "four", "five", "heisman", "player", "players", "standout", "standouts",
  "kickoff", "spotlight", "battle", "battles", "board", "commit", "commits", "commitment", "flip",
  "flips", "race", "heat", "streak", "streaks", "riser", "faller", "mover", "action", "saturday",
  "sunday", "monday", "friday", "night", "day", "road", "home", "win", "wins", "loss", "losses",
  "big ten", "sec", "acc", "big 12", "pac", "sun belt", "mac", "mw", "cusa", "aac",
]);

/** Model used for newspaper generation (falls back to the shared text model). */
function textModel(): string {
  return process.env.XAI_MODEL_TEXT ?? "grok-3-latest";
}

function buildPrompt(context: NewspaperGenerationContext): string {
  const teamLines =
    context.teams.length > 0
      ? context.teams
          .map((team) => {
            const abbr = team.abbreviation ? ` (${team.abbreviation})` : "";
            const ready =
              team.wasReady === undefined
                ? ""
                : team.wasReady
                  ? ": submitted results"
                  : ": did not submit results";
            return `- ${team.name}${abbr}${ready}`;
          })
          .join("\n")
      : "- (no teams on record yet)";

  const canRank = context.teams.length > 0;

  return [
    `Write the Weekly Newspaper for Week ${context.weekNumber} of the CHAOS CFB 27 Dynasty.`,
    "",
    "Teams in the league:",
    teamLines,
    "",
    "Respond with a JSON object using exactly these keys:",
    '- "headline": string: a catchy, punchy headline for the week.',
    '- "summary": string: 2-4 sentences summarizing the week overall.',
    '- "highlights": string[]: 3-5 short bullet strings covering the biggest storylines.',
    canRank
      ? '- "powerPoll": array of { "rank": number, "team": string, "note": string }: ' +
        'a "Chaos Power Poll" ranking every team from best to worst with a short one-line note each.'
      : '- "powerPoll": []: leave this as an empty array since there is not enough data.',
    "",
    "Only use the team names provided above. Do not wrap the JSON in code fences.",
  ].join("\n");
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function asString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function clampString(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function parseHighlights(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => asString(item))
    .filter((item): item is string => Boolean(item));
}

function parsePowerPoll(value: unknown): PowerPollEntry[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }

  const entries: PowerPollEntry[] = [];
  value.forEach((item, index) => {
    if (typeof item !== "object" || item === null) {
      return;
    }
    const row = item as Record<string, unknown>;
    const team = asString(row.team);
    if (!team) {
      return;
    }
    const rankValue = Number(row.rank);
    const rank = Number.isFinite(rankValue) && rankValue > 0 ? rankValue : index + 1;
    entries.push({ rank, team, note: asString(row.note) });
  });

  if (entries.length === 0) {
    return undefined;
  }

  entries.sort((a, b) => a.rank - b.rank);
  return entries;
}

export function parseNewspaperContent(raw: string): NewspaperContent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch (error) {
    throw new Error(
      `Newspaper response was not valid JSON: ${(error as Error).message}`,
    );
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Newspaper response was not a JSON object.");
  }

  const record = parsed as Record<string, unknown>;
  const headline = asString(record.headline);
  const summary = asString(record.summary);

  if (!headline || !summary) {
    throw new Error("Newspaper response is missing a headline or summary.");
  }

  return {
    headline,
    summary,
    highlights: parseHighlights(record.highlights),
    powerPoll: parsePowerPoll(record.powerPoll),
  };
}

export async function generateNewspaper(
  context: NewspaperGenerationContext,
): Promise<GeneratedNewspaperResult> {
  return withAiUsageScope({ dynastyId: context.dynastyId }, () => generateNewspaperInner(context));
}

async function generateNewspaperInner(
  context: NewspaperGenerationContext,
): Promise<GeneratedNewspaperResult> {
  const prompt = buildPrompt(context);
  const raw = await generateNarrative({ feature: "daily_drive" }, prompt, SYSTEM_PROMPT);
  return { content: parseNewspaperContent(raw), model: textModel() };
}

// ============================================================================
// Wave 3: The Daily Drive grounded editorial layer
// ============================================================================

export function parseNewsletterEditorial(raw: string): NewsletterEditorial {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch (error) {
    throw new Error(
      `Newsletter editorial response was not valid JSON: ${(error as Error).message}`,
    );
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Newsletter editorial response was not a JSON object.");
  }

  const record = parsed as Record<string, unknown>;
  const headlineRaw = asString(record.headline);
  if (!headlineRaw) {
    throw new Error("Newsletter editorial response is missing a headline.");
  }

  const subheadRaw = asString(record.subhead) ?? headlineRaw;

  const sections: Partial<Record<NewsletterSectionId, string>> = {};
  if (typeof record.sections === "object" && record.sections !== null) {
    const sectionRecord = record.sections as Record<string, unknown>;
    for (const id of VALID_SECTION_IDS) {
      const text = asString(sectionRecord[id]);
      if (text) {
        sections[id] = clampString(text, 240);
      }
    }
  }

  const storylineCallouts: string[] = [];
  if (Array.isArray(record.storylineCallouts)) {
    for (const item of record.storylineCallouts) {
      const text = asString(item);
      if (text && storylineCallouts.length < 3) {
        storylineCallouts.push(clampString(text, 160));
      }
    }
  }

  return {
    headline: clampString(headlineRaw, 90),
    subhead: clampString(subheadRaw, 160),
    sections,
    storylineCallouts,
  };
}

function addNumberVariants(set: Set<string>, value: number | undefined): void {
  if (value === undefined || !Number.isFinite(value)) return;
  const abs = Math.abs(value);
  set.add(String(abs));
  set.add(String(Math.round(abs)));
  set.add(abs.toFixed(1));
  if (Number.isInteger(abs)) {
    set.add(String(abs));
  }
}

function addNumbersFromText(set: Set<string>, text: string | undefined): void {
  if (!text) return;
  const matches = text.match(/\b\d+(?:\.\d+)?\b/g);
  if (!matches) return;
  for (const token of matches) {
    set.add(token);
    const num = Number(token);
    if (Number.isFinite(num)) {
      set.add(String(num));
      set.add(String(Math.round(num)));
    }
  }
}

function collectAllowedNumbers(packet: NewsletterPacket): Set<string> {
  const allowed = new Set<string>();
  addNumberVariants(allowed, packet.season);
  addNumberVariants(allowed, packet.periodId);
  addNumbersFromText(allowed, packet.periodText);

  if (packet.recap) {
    addNumberVariants(allowed, packet.recap.season);
    addNumberVariants(allowed, packet.recap.week);
    addNumbersFromText(allowed, packet.recap.weekLabel);
  }

  if (packet.results) {
    const allGames = [...packet.results.games, ...packet.results.userVsCpu];
    addNumberVariants(allowed, packet.results.games.length);
    addNumberVariants(allowed, packet.results.userVsCpu.length);
    addNumberVariants(allowed, allGames.length);
    addNumberVariants(allowed, packet.results.upsets.length);
    addNumberVariants(allowed, packet.results.unplayedCount);
    for (const g of allGames) {
      addNumberVariants(allowed, g.home.score);
      addNumberVariants(allowed, g.away.score);
      addNumberVariants(allowed, g.home.rankAtGame);
      addNumberVariants(allowed, g.away.rankAtGame);
      addNumberVariants(allowed, g.margin);
      addNumbersFromText(allowed, g.weekLabel);
      if (g.upset?.underdogWinProbability !== undefined) {
        addNumberVariants(allowed, g.upset.underdogWinProbability);
        addNumberVariants(allowed, Math.round(g.upset.underdogWinProbability * 100));
        addNumberVariants(allowed, Number((g.upset.underdogWinProbability * 100).toFixed(1)));
      }
    }
  }

  if (packet.standouts) {
    addNumberVariants(allowed, packet.standouts.length);
    for (const s of packet.standouts) {
      addNumberVariants(allowed, s.heismanRank);
      addNumberVariants(allowed, s.movement);
      addNumbersFromText(allowed, s.statLine);
      addNumbersFromText(allowed, s.game);
      addNumbersFromText(allowed, s.award);
    }
  }

  if (packet.elo) {
    addNumbersFromText(allowed, packet.elo.weekLabel);
    if (packet.elo.leader) {
      addNumberVariants(allowed, packet.elo.leader.rating);
      allowed.add("1");
    }
    if (packet.elo.topRiser) {
      addNumberVariants(allowed, packet.elo.topRiser.ratingChange);
      addNumberVariants(allowed, packet.elo.topRiser.rankChange);
    }
    if (packet.elo.topFaller) {
      addNumberVariants(allowed, packet.elo.topFaller.ratingChange);
      addNumberVariants(allowed, packet.elo.topFaller.rankChange);
    }
    for (const r of packet.elo.rankings) {
      addNumberVariants(allowed, r.rank);
      addNumberVariants(allowed, r.rating);
      addNumberVariants(allowed, r.ratingChange);
      addNumberVariants(allowed, r.rankChange);
      addNumbersFromText(allowed, r.record);
    }
  }

  if (packet.recruiting) {
    addNumbersFromText(allowed, packet.recruiting.markdown);
  }

  if (packet.slate) {
    addNumberVariants(allowed, packet.slate.games.length);
    for (const g of packet.slate.games) {
      addNumbersFromText(allowed, g.weekLabel);
      if (g.awayWinProbability !== undefined) {
        addNumberVariants(allowed, Math.round(g.awayWinProbability * 100));
        addNumberVariants(allowed, Number((g.awayWinProbability * 100).toFixed(1)));
      }
      if (g.homeWinProbability !== undefined) {
        addNumberVariants(allowed, Math.round(g.homeWinProbability * 100));
        addNumberVariants(allowed, Number((g.homeWinProbability * 100).toFixed(1)));
      }
      if (g.talent) {
        if (g.talent.awayLineupAverage !== null) {
          addNumberVariants(allowed, g.talent.awayLineupAverage);
        }
        if (g.talent.homeLineupAverage !== null) {
          addNumberVariants(allowed, g.talent.homeLineupAverage);
        }
      }
      if (g.headToHead) {
        addNumberVariants(allowed, g.headToHead.homeWins);
        addNumberVariants(allowed, g.headToHead.awayWins);
        addNumberVariants(allowed, g.headToHead.ties);
        addNumberVariants(
          allowed,
          g.headToHead.homeWins + g.headToHead.awayWins + g.headToHead.ties,
        );
      }
    }
  }

  if (packet.storylines) {
    for (const s of packet.storylines) {
      addNumbersFromText(allowed, s.text);
    }
  }

  return allowed;
}

function collectAllowedNames(packet: NewsletterPacket): string[] {
  const names = new Set<string>([
    "the daily drive",
    "daily drive",
    "chaos dynasty",
    "chaos elo",
    "heisman watch",
    "game of the week",
    "season preview",
    "player of the week",
    "national championship",
    "conference championship",
  ]);

  const add = (value: string | undefined) => {
    if (!value) return;
    const clean = value.trim().toLowerCase();
    if (clean) names.add(clean);
  };

  add(packet.periodText);
  add(packet.recap?.weekLabel);

  for (const t of packet.teams) {
    add(t.teamName);
    add(t.ownerName);
  }
  if (packet.results) {
    for (const g of [...packet.results.games, ...packet.results.userVsCpu]) {
      add(g.home.team.teamName);
      add(g.home.team.ownerName);
      add(g.away.team.teamName);
      add(g.away.team.ownerName);
    }
  }
  if (packet.standouts) {
    for (const s of packet.standouts) {
      add(s.playerName);
      add(s.teamName);
      add(s.award);
      add(s.game);
    }
  }
  if (packet.elo) {
    add(packet.elo.leader?.coachName);
    add(packet.elo.leader?.teamName);
    add(packet.elo.topRiser?.coachName);
    add(packet.elo.topFaller?.coachName);
    for (const r of packet.elo.rankings) {
      add(r.coachName);
      add(r.teamName);
    }
  }
  if (packet.recruiting) {
    add(packet.recruiting.markdown);
  }
  if (packet.records) {
    add(packet.records.markdown);
  }
  if (packet.rumors) {
    for (const r of packet.rumors) {
      add(r.headline);
      add(r.text);
      add(r.recruitName);
      add(r.subjectTeamName);
      add(r.subjectCoachName);
      add(r.rivalTeamName);
    }
  }
  add(packet.editionLabel);
  if (packet.slate) {
    for (const g of packet.slate.games) {
      add(g.away.teamName);
      add(g.away.ownerName);
      add(g.home.teamName);
      add(g.home.ownerName);
    }
  }
  if (packet.storylines) {
    for (const s of packet.storylines) {
      add(s.text);
    }
  }

  return Array.from(names);
}

function presentSections(packet: NewsletterPacket): Set<NewsletterSectionId> {
  const present = new Set<NewsletterSectionId>();
  if (packet.results) present.add("results");
  if (packet.standouts && packet.standouts.length > 0) present.add("standouts");
  if (packet.elo) present.add("elo");
  if (packet.recruiting) present.add("recruiting");
  if (packet.records) present.add("records");
  if (packet.rumors && packet.rumors.length > 0) present.add("rumors");
  if (packet.slate) present.add("slate");
  if (packet.storylines && packet.storylines.length > 0) present.add("storylines");
  return present;
}

export function findEditorialGroundingViolations(
  editorial: NewsletterEditorial,
  packet: NewsletterPacket,
): string[] {
  const violations: string[] = [];
  const allowedNumbers = collectAllowedNumbers(packet);
  const allowedNames = collectAllowedNames(packet);
  const present = presentSections(packet);

  // 1. Disallow blurbs for sections missing from packet
  for (const key of Object.keys(editorial.sections) as NewsletterSectionId[]) {
    if (editorial.sections[key] && !present.has(key)) {
      violations.push(`Section "${key}" is not present in the packet.`);
    }
  }

  const allStrings = [
    editorial.headline,
    editorial.subhead,
    ...Object.values(editorial.sections).filter((v): v is string => Boolean(v)),
    ...editorial.storylineCallouts,
  ];

  // 1b. Banned wording: dashes, sync account, rumor mechanic terms, letter grades, raw API week labels
  const banned: Array<[RegExp, string]> = [
    [/\u2014|\u2013|--/, "Dashes are not allowed."],
    [/pc-sync-01/i, "The sync account must never be mentioned."],
    [/playing style/i, 'The phrase "playing style" is not allowed.'],
    [/deal[\s-]?breaker/i, 'The phrase "deal breaker" is not allowed.'],
    [/\b(?:grade[sd]?|grading)\b[^.!?]{0,30}\b[ABCDF][+-]?\b|\b[ABCDF][+-]?\s+grade/i, "Letter grades must never be shown."],
    [/\b\d{4}\s+(?:wk|week)\s*\d+/i, "Use in-game week labels such as Week 1, not raw API period text."],
  ];
  for (const text of allStrings) {
    for (const [re, message] of banned) {
      if (re.test(text) && !violations.includes(message)) violations.push(message);
    }
  }

  // 2. Every integer or decimal must appear in the packet's allowed number set
  const seenBadNumbers = new Set<string>();
  for (const text of allStrings) {
    const matches = text.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
    for (const token of matches) {
      const normalized = String(Number(token));
      if (!allowedNumbers.has(token) && !allowedNumbers.has(normalized)) {
        if (!seenBadNumbers.has(token)) {
          seenBadNumbers.add(token);
          violations.push(`Number "${token}" does not appear in the packet.`);
        }
      }
    }
  }

  // 3. Best-effort check for unknown capitalized multi-word proper names
  const seenBadNames = new Set<string>();
  const phraseRegex = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b/g;
  for (const text of allStrings) {
    for (const match of text.matchAll(phraseRegex)) {
      const phrase = match[1];
      const lower = phrase.toLowerCase();
      const words = lower.split(/\s+/);
      if (words.every((w) => COMMON_HEADLINE_WORDS.has(w))) continue;
      if (COMMON_HEADLINE_WORDS.has(lower)) continue;

      const isKnown = allowedNames.some(
        (known) => known.includes(lower) || lower.includes(known),
      );
      if (isKnown) continue;

      // Also allow if every non-common word appears in at least one allowed name
      const nonCommonWords = words.filter((w) => !COMMON_HEADLINE_WORDS.has(w));
      if (
        nonCommonWords.length > 0 &&
        nonCommonWords.every((w) => allowedNames.some((known) => known.includes(w)))
      ) {
        continue;
      }

      if (!seenBadNames.has(phrase)) {
        seenBadNames.add(phrase);
        violations.push(`Name "${phrase}" does not appear in the packet.`);
      }
    }
  }

  return violations;
}

function buildDailyDriveUserPrompt(
  packet: NewsletterPacket,
  memoryContext?: string[],
  priorViolations?: string[],
): string {
  // Strip omitted reasons before sending to Grok
  const packetWithoutOmitted = { ...packet };
  delete (packetWithoutOmitted as Partial<NewsletterPacket>).omitted;
  const availableSections = Array.from(presentSections(packet));

  const lines: string[] = [
    'Write the editorial copy for this edition of "The Daily Drive".',
    "",
    "Verified edition packet (JSON):",
    JSON.stringify(packetWithoutOmitted),
  ];

  if (memoryContext && memoryContext.length > 0) {
    lines.push(
      "",
      "Optional unverified league chatter (flavor only, never state as fact, do not introduce new numbers or names from it):",
      ...memoryContext.slice(0, 5).map((m) => `- ${m}`),
    );
  }

  lines.push(
    "",
    "Return a single JSON object matching this exact schema:",
    "{",
    '  "headline": string (<= 90 chars),',
    '  "subhead": string (<= 160 chars),',
    `  "sections": object with optional keys ONLY from [${availableSections.map((s) => `"${s}"`).join(", ")}] (1-2 sentences each, <= 240 chars),`,
    '  "storylineCallouts": string[] (0 to 3 items, each <= 160 chars)',
    "}",
    "",
    "Rules:",
    "- Use ONLY names, scores, ratings, records, and stats that appear in the packet.",
    "- Do NOT add any new numbers.",
    "- Do NOT write about sections missing from the packet.",
    "- Return raw JSON only (no markdown code fences).",
    "- Refer to coaches by the preferred display names in the packet.",
    "- Use in-game week labels such as Week 0 or Week 1.",
    "- Never mention pc-sync-01. Never use em dashes, en dashes, or double hyphens.",
    "- Never write playing style or deal breaker, and never show letter grades.",
  );

  if (priorViolations && priorViolations.length > 0) {
    lines.push(
      "",
      "Your previous draft had these grounding violations: fix EVERY one of them:",
      ...priorViolations.map((v) => `- ${v}`),
    );
  }

  return lines.join("\n");
}

async function callGrokWithTimeout(
  prompt: string,
  timeoutMs: number,
): Promise<string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Newsletter editorial timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });
    return await Promise.race([
      generateNarrative({ feature: "daily_drive" }, prompt, DAILY_DRIVE_SYSTEM_PROMPT, {
        temperature: 0.6,
        timeoutMs,
        signal: controller.signal,
      }),
      timeoutPromise,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function generateNewsletterEditorial(
  packet: NewsletterPacket,
  options?: { memoryContext?: string[]; timeoutMs?: number },
): Promise<{ editorial: NewsletterEditorial; model: string }> {
  const periodKey = `${packet.leagueId}:${packet.season}:${packet.periodId}`;
  return withAiUsageScope({ periodKey }, () => generateNewsletterEditorialInner(packet, options));
}

async function generateNewsletterEditorialInner(
  packet: NewsletterPacket,
  options?: { memoryContext?: string[]; timeoutMs?: number },
): Promise<{ editorial: NewsletterEditorial; model: string }> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_EDITORIAL_TIMEOUT_MS;
  const model = textModel();

  try {
    const firstPrompt = buildDailyDriveUserPrompt(packet, options?.memoryContext);
    const firstRaw = await callGrokWithTimeout(firstPrompt, timeoutMs);
    const firstEditorial = parseNewsletterEditorial(firstRaw);
    const firstViolations = findEditorialGroundingViolations(firstEditorial, packet);
    if (firstViolations.length === 0) {
      return { editorial: firstEditorial, model };
    }

    // Retry once listing violations
    const retryPrompt = buildDailyDriveUserPrompt(
      packet,
      options?.memoryContext,
      firstViolations,
    );
    const retryRaw = await callGrokWithTimeout(retryPrompt, timeoutMs);
    const retryEditorial = parseNewsletterEditorial(retryRaw);
    const retryViolations = findEditorialGroundingViolations(retryEditorial, packet);
    if (retryViolations.length === 0) {
      return { editorial: retryEditorial, model };
    }

    console.warn(
      `Daily Drive editorial failed grounding twice for period ${packet.periodId}; using fallback copy. Violations: ${retryViolations.join(" | ")}`,
    );
    return { editorial: buildFallbackEditorial(packet), model: "fallback" };
  } catch (error) {
    console.error(`Daily Drive Grok editorial failed for period ${packet.periodId}; using fallback copy`, error);
    return { editorial: buildFallbackEditorial(packet), model: "fallback" };
  }
}
