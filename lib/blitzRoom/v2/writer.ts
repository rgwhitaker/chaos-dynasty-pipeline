import { parseBlitzScriptJson, stripCodeFences } from "../scriptValidate";
import { parseScreenplay } from "./screenplay";
import { requestedBitCount } from "./bits";
import { ALLOWED_SPEECH_TAGS } from "../speechTags";
import type { BlitzScript } from "../types";
import type { V2ModelClient } from "./modelClient";
import type {
  BitId,
  BlitzV2Mode,
  BlitzV2Topic,
  FactCheckIssue,
  FactSheet,
  ModelCallLog,
} from "./types";

export interface WriteInput {
  brief: string;
  sheet: FactSheet;
  mode: BlitzV2Mode;
  model: string;
  reasoningEffort: string;
  rewriteOf?: { script: BlitzScript; topics: BlitzV2Topic[]; issues: FactCheckIssue[] };
  lengthRewriteOf?: { script: BlitzScript; topics: BlitzV2Topic[]; currentWords: number; minWords: number; maxWords: number; screenplay?: string };
  material?: WriterMaterial;
}

export interface WriteOutput {
  script: BlitzScript | null;
  topics: BlitzV2Topic[];
  raw: string;
  call: ModelCallLog;
  parseError?: string;
}

const VALID_BIT_IDS = new Set<BitId>([
  "tape_room",
  "receipts_desk",
  "coach_on_the_clock",
  "stat_or_fiction",
  "mount_dynasty",
  "revenge_meter",
  "overrated_underrated",
  "record_watch",
]);

function normalizeTopic(raw: unknown, segment: string | undefined): BlitzV2Topic {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (
      trimmed === "intro" ||
      trimmed === "pvp_deep_dive" ||
      trimmed === "pvp_preview" ||
      trimmed === "vinny" ||
      trimmed === "other" ||
      trimmed === "close" ||
      trimmed === "disclosure"
    ) {
      return trimmed;
    }
    if (trimmed.startsWith("bit:")) {
      const bitId = trimmed.slice(4) as BitId;
      if (VALID_BIT_IDS.has(bitId)) {
        return ("bit:" + bitId) as BlitzV2Topic;
      }
    }
  }
  if (segment === "intro" || segment === "cold_open") return "intro";
  if (segment === "vinny") return "vinny";
  if (segment === "close") return "close";
  if (segment === "disclosure") return "disclosure";
  return "other";
}

export function parseV2ScriptOutput(raw: string): {
  script: BlitzScript | null;
  topics: BlitzV2Topic[];
  parseError?: string;
} {
  let rawParsed: Record<string, unknown> | null = null;
  try {
    const cleaned = stripCodeFences(raw);
    const obj = JSON.parse(cleaned) as Record<string, unknown>;
    if (obj && typeof obj === "object") {
      rawParsed = obj;
    }
  } catch (err) {
    return {
      script: null,
      topics: [],
      parseError: err instanceof Error ? err.message : "Invalid JSON",
    };
  }

  const script = parseBlitzScriptJson(raw);
  if (!script || !rawParsed || !Array.isArray(rawParsed.turns)) {
    return {
      script: null,
      topics: [],
      parseError: "JSON did not match BlitzScript shape",
    };
  }

  const topics: BlitzV2Topic[] = script.turns.map((turn, idx) => {
    const rawTurn = rawParsed?.turns && Array.isArray(rawParsed.turns) ? (rawParsed.turns[idx] as Record<string, unknown> | undefined) : undefined;
    return normalizeTopic(rawTurn?.topic, turn.segment);
  });

  return { script, topics };
}

const SHOWCASE_SUGGESTED_ORDER = [
  "1. Intro and welcome from Moe, with Ice. Say it is a special Bits Showcase episode.",
  "2. PvP deep dive: Week 3, JPATT's Texas 45 at Kevin's Ohio State 42 in overtime, with real box score players and stats. Note plainly that Week 4 had no PvP games.",
  "3. Bit 1: The Tape Room (topic bit:tape_room).",
  "4. Bit 2: Receipts Desk (topic bit:receipts_desk).",
  "5. PvP preview: Week 5, Tony's Clemson at Grice's Miami.",
  "6. Bit 3: Coach on the Clock (topic bit:coach_on_the_clock).",
  "7. Bit 4: Stat or Fiction (topic bit:stat_or_fiction). Read all three lines, let the hosts guess, and explicitly reveal the fake line and real stat before moving on.",
  "8. Bit 5: Mount Dynasty (topic bit:mount_dynasty).",
  "9. Bit 6: The Revenge Meter (topic bit:revenge_meter). State plainly that Clemson and Miami have not met this season, then rate the stakes of their first meeting from 1 to 10.",
  "10. Bit 7: Overrated, Underrated, Properly Rated (topic bit:overrated_underrated).",
  "11. Bit 8: Record Watch (topic bit:record_watch).",
  "12. Vinny's segment (every turn in Vinny's segment must use segment vinny and topic vinny).",
  "13. Close from Moe and Ice (segment close, topic close). Do not write the AI disclosure turn; code appends it.",
];

export const RHYTHM_EXAMPLE = [
  "MOE: I'm still mad about it. You don't lose that game.",
  "ICE: You do if you throw it to the other team three times.",
  "MOE: Okay, two of those were not his fault.",
  "ICE: Moe.",
  "MOE: One of them wasn't his fault.",
  "DEV: [chuckle] I've got the replay if anyone wants it.",
  "ICE: Here's the thing, though. They ran it down their throats all night and still almost won.",
  "MOE: That's what I'm saying! So why are we blaming the quarterback?",
  "ICE: Because I'm not blaming the defense for a pick in the end zone.",
].join("\n");

export const SCREENPLAY_FORMAT = "Output format: plain screenplay text. First line is TITLE: followed by a short episode title. Then one spoken line per turn, starting with the speaker label (MOE:, ICE:, VINNY:, DEV:). Put these section markers on their own lines: ## INTRO, ## DEEP DIVE, ## PREVIEW (only if there are games this week), ## BIT <id> (one marker for each bit listed in the fact sheet), ## VINNY, ## CLOSE. All of Vinny's corner goes under ## VINNY. Do not write an AI disclosure and do not use code fences.";

const CONVERSATION_RULES = [
  "Write a real conversation between four friends on the radio. Hosts react to each other, answer each other's questions, interrupt, disagree, tease, and call back to earlier points.",
  "At least a third of turns are short reactions or questions, under 8 words (\"No way.\", \"Come on, Moe.\", \"Wait, say that again.\", \"Okay, but why?\").",
  "At most 2 numbers per turn, and many turns have none. Say numbers the way a person would: \"forty five to forty two\", \"two eighty four yards\", \"three picks\". Never read a stat line.",
  "Use full player names on first mention, then last names. Never initials.",
  "Write for the ear: contractions, mixed sentence lengths, an occasional \"look\", \"I mean\", or \"here's the thing\", used sparingly.",
  "Hosts introduce themselves naturally at most once, in the opening, and never by just saying their own name as a sentence.",
  "Opinions on why a game went the way it did are welcome. Do not describe specific plays as fact.",
  "Speech tags such as [laugh] or [chuckle] are allowed, at most about one per minute.",
].join("\n");

export interface WriterMaterial {
  talkingPointsText: string;
  bitsPlanText: string;
  vinnyBoardText: string;
  standingsText: string;
}

export function buildRunningOrder(sheet: FactSheet, mode: BlitzV2Mode): string {
  if (mode === "showcase") {
    return "Running order:\n" + SHOWCASE_SUGGESTED_ORDER.join("\n");
  }
  const epLabel = sheet.episodeWeekLabel ?? "this week";
  const lastGames = sheet.lastPvpWeek?.games ?? [];
  const previewGames = sheet.thisWeekPvp?.games ?? [];
  const selectedBits = sheet.bits?.selected ?? [];

  const parts: string[] = [];
  if (sheet.episodeWeekIndex === 22) {
    parts.push("## INTRO Moe opens and welcomes everyone to " + epLabel + ". Look back at the whole season using the season standings and records.");
  } else if (lastGames.length > 0) {
    parts.push("## INTRO Moe opens and welcomes everyone to " + epLabel);
    const gamesText = lastGames
      .map((g) => g.awayCoach + "'s " + g.awayTeam + " at " + g.homeCoach + "'s " + g.homeTeam)
      .join(" and ");
    parts.push("## DEEP DIVE " + (sheet.lastPvpWeek?.weekLabel ?? "last") + " PvP: " + gamesText);
  } else {
    parts.push("## INTRO Moe opens with a short welcome explaining what " + epLabel + " is");
  }
  if (previewGames.length > 0 && !sheet.thisWeekPvp?.lookahead) {
    const prevText = previewGames
      .map((g) => g.away.coach + "'s " + g.away.team + " at " + g.home.coach + "'s " + g.home.team)
      .join(" and ");
    parts.push(
      "## PREVIEW " + (sheet.thisWeekPvp?.weekLabel ?? epLabel) + " PvP: " + prevText + " (unplayed)" +
      (lastGames.length === 0 ? ", with extra time for the preview" : ""),
    );
  }
  for (const bit of selectedBits) {
    parts.push("## BIT " + bit.id + " (" + bit.name + ")");
  }
  if (lastGames.length === 0 && previewGames.length === 0 && sheet.episodeWeekIndex !== 22) {
    if (selectedBits.length < 3) parts.push("Fill the remaining time before Vinny with a conversation about the standings and records");
  } else if (lastGames.length === 0) {
    if (sheet.episodeWeekIndex !== 22) parts.push("Mention CPU results in one sentence at most");
  }
  parts.push("## VINNY Vinny's segment");
  parts.push("## CLOSE Moe and Ice close");
  let text = "Running order: " + parts.join(", ") + ".";
  if (lastGames.length === 0) text += " No deep dive.";
  if (previewGames.length === 0) text += " Skip the ## PREVIEW section.";
  if (selectedBits.length === 0) text += " No bits this episode.";
  else if (selectedBits.length < requestedBitCount(sheet)) text += " Do only the listed bits.";
  return text;
}

export function buildWriterPrompts(input: WriteInput): { system: string; user: string } {
  const allowedTagsList = ALLOWED_SPEECH_TAGS.map((t) => "[" + t + "]").join(", ");
  const material = input.material;

  const systemLines = [
    input.brief,
    "",
    SCREENPLAY_FORMAT,
    "",
    CONVERSATION_RULES,
    "",
    "Allowed inline speech tags (optional, use sparingly only when natural): " + allowedTagsList + ". Never use any other bracket or angle tags.",
    "Never use double hyphens, em dashes, or en dashes anywhere. Use commas, periods, or colons.",
    "Never mention pc-sync-01, URLs, hashtags, Discord mentions, or raw API labels like REG Wk.",
    "Write JPATT as JPATT in text.",
    "",
    "Rhythm example (illustration of rhythm only, fictional teams, never reuse its wording):",
    RHYTHM_EXAMPLE,
  ];

  const materialParts = [
    "Talking points (the only facts to use):",
    material?.talkingPointsText ?? "",
    "",
    "Bits plan:",
    material?.bitsPlanText ?? "",
    "",
    "Vinny's board:",
    material?.vinnyBoardText ?? "",
    "",
    "Standings and records:",
    material?.standingsText ?? "",
  ];

  if (input.rewriteOf) {
    const flaggedIndexes = Array.from(new Set(input.rewriteOf.issues.map((i) => i.turnIndex))).sort((a, b) => a - b);
    const system = [
      ...systemLines,
      "",
      "Task: rewrite ONLY the flagged lines to fix every listed factual or format issue, in the same conversational voice. Leave every other line untouched.",
      "Return only the replacement lines, one per flagged line, formatted as turnIndex|SPEAKER: new line. Example: 4|ICE: new line.",
    ].join("\n");
    const flaggedTurns = flaggedIndexes.map((idx) => ({
      turnIndex: idx,
      speaker: input.rewriteOf?.script.turns[idx]?.speaker,
      text: input.rewriteOf?.script.turns[idx]?.text,
      issues: input.rewriteOf?.issues.filter((i) => i.turnIndex === idx).map((i) => i.problem + (i.suggestedFix ? " Suggested: " + i.suggestedFix : "")),
    }));
    const user = ["Flagged lines:", JSON.stringify(flaggedTurns, null, 2), "", ...materialParts].join("\n");
    return { system, user };
  }

  if (input.lengthRewriteOf) {
    const system = [
      ...systemLines,
      "",
      "Task: adjust the script length to fit within " +
        input.lengthRewriteOf.minWords +
        " to " +
        input.lengthRewriteOf.maxWords +
        " spoken words (currently " +
        input.lengthRewriteOf.currentWords +
        " words). Keep the same conversation, facts, bits, and Vinny's segment. Return the full screenplay.",
    ].join("\n");
    const user = ["Current screenplay:", input.lengthRewriteOf.screenplay ?? "", "", ...materialParts].join("\n");
    return { system, user };
  }

  const userParts: string[] = [
    "Episode mode: " + input.mode + ".",
    input.mode === "showcase"
      ? "Target spoken length: about 2,100 to 2,500 words (14 to 16 minutes of audio). Introduce each bit clearly by name."
      : "Target spoken length: 850 to 1,150 words, about 5 to 7 minutes of audio.",
    "",
    buildRunningOrder(input.sheet, input.mode),
    "",
    ...materialParts,
  ];

  return { system: systemLines.join("\n"), user: userParts.join("\n") };
}

/** Screenplay first; fall back to legacy JSON if the model returned JSON anyway. */
export function parseWriterOutput(raw: string): { script: BlitzScript | null; topics: BlitzV2Topic[]; parseError?: string } {
  const screen = parseScreenplay(raw);
  if (screen.script) return { script: screen.script, topics: screen.topics };
  const trimmed = stripCodeFences(raw).trim();
  if (trimmed.startsWith("{")) {
    const legacy = parseV2ScriptOutput(raw);
    if (legacy.script) return legacy;
  }
  return { script: null, topics: [], parseError: screen.parseError };
}

/** Parse targeted rewrite lines of the form turnIndex|SPEAKER: text. */
export function parseLineRewriteScreenplay(raw: string): string {
  const updates: Array<{ turnIndex: number; text: string }> = [];
  for (const line of stripCodeFences(raw).split(/\r?\n/)) {
    const m = line.trim().match(/^(\d+)\s*\|\s*(?:MOE|ICE|VINNY|DEV|BIG MOE)?\s*:?\s*(.+)$/i);
    if (m) updates.push({ turnIndex: Number(m[1]), text: m[2].trim() });
  }
  return JSON.stringify({ updates });
}

export async function writeScript(
  input: WriteInput,
  client: V2ModelClient,
): Promise<WriteOutput> {
  const { system, user } = buildWriterPrompts(input);
  const purpose = input.rewriteOf
    ? "line_rewrite"
    : input.lengthRewriteOf
      ? "length_rewrite"
      : "write";
  const temperature = input.rewriteOf ? 0.7 : 0.9;

  const response = await client.complete({
    purpose,
    model: input.model,
    system,
    user,
    temperature,
    reasoningEffort: input.reasoningEffort,
    timeoutMs: 900_000,
    responseFormatJson: false,
  });

  if (!response.call.ok) {
    return {
      script: null,
      topics: [],
      raw: response.content,
      call: response.call,
      parseError: response.call.errorMessage ?? "Model call failed",
    };
  }

  if (input.rewriteOf) {
    return {
      script: null,
      topics: [],
      raw: response.content,
      call: response.call,
    };
  }

  const parsed = parseWriterOutput(response.content);
  return {
    script: parsed.script,
    topics: parsed.topics,
    raw: response.content,
    call: response.call,
    parseError: parsed.parseError,
  };
}
