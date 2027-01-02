import { generateNarrative } from "@/lib/grok/client";
import {
  buildFallbackRecordCopy,
  validateRecordCopy,
  type BroadcastPersona,
  type RecordCopyContext,
} from "@/lib/records/personas";

export interface GeneratedRecordCopy {
  text: string;
  leadPhrase: string;
  source: "grok" | "fallback";
}

function buildSystemPrompt(persona: BroadcastPersona): string {
  return [
    "You are " + persona.displayName + " (" + persona.handle + ", " + persona.show + "), writing a single short X post reacting to a Chaos Dynasty College Football 27 league record.",
    "Voice guide: " + persona.voiceGuide,
    "Lead phrase options: " + persona.leadPhrases.join(", "),
    "Hard rules:",
    "1. Start with one of your lead phrases.",
    "2. Keep the entire post under 250 characters (no hashtags, no emojis, no links, no @mentions).",
    "3. Quote ONLY the exact numbers, names, teams, and in-game week label supplied. Never invent stats or scores.",
    "4. Never use raw API period strings like 2026 REG Wk 4 or 2026 PRE Wk 1.",
    "5. Never use em dashes or double hyphens. Use commas, periods, or colons instead.",
    "6. Return ONLY the post text with no surrounding quotes.",
  ].join("\n");
}

function buildUserPrompt(ctx: RecordCopyContext): string {
  const lines = [
    "Event: " + ctx.eventKind.toUpperCase(),
    "Record: " + ctx.recordLabel,
    "New mark: " + ctx.newDisplayValue + " (numeric value: " + ctx.newValue + ")",
    "Holder coach: " + ctx.holderDisplayName,
    ctx.holderTeamName ? "Holder team: " + ctx.holderTeamName : "",
    ctx.holderPlayerName ? "Player: " + ctx.holderPlayerName : "",
    ctx.previousValue !== undefined
      ? "Previous mark: " + (ctx.previousDisplayValue ?? ctx.previousValue) + " (numeric value: " + ctx.previousValue + ")"
      : "Previous mark: none (first historic standard)",
    ctx.previousHolderDisplayName ? "Previous holder: " + ctx.previousHolderDisplayName : "",
    ctx.previousTeamName ? "Previous team: " + ctx.previousTeamName : "",
    ctx.opponentTeamName ? "Opponent: " + ctx.opponentTeamName + (ctx.opponentDisplayName ? " (" + ctx.opponentDisplayName + ")" : "") : "",
    "When: Season " + ctx.season + ", " + ctx.weekLabel,
  ];
  return lines.filter(Boolean).join("\n");
}

function extractLeadPhrase(text: string, persona: BroadcastPersona): string {
  const upper = text.toUpperCase();
  for (const phrase of persona.leadPhrases) {
    if (upper.startsWith(phrase.toUpperCase())) {
      return text.slice(0, phrase.length);
    }
  }
  const firstSentence = text.match(/^([A-Z][A-Z0-9'\s]{1,22}[!?:.,])/);
  return firstSentence ? firstSentence[1] : "";
}

export async function generateRecordBreakCopy(
  persona: BroadcastPersona,
  ctx: RecordCopyContext,
): Promise<GeneratedRecordCopy> {
  const fallback = buildFallbackRecordCopy(persona, ctx);

  if (!process.env.XAI_API_KEY) {
    return { ...fallback, source: "fallback" };
  }

  try {
    const raw = await generateNarrative({ feature: "record_book" }, buildUserPrompt(ctx), buildSystemPrompt(persona), {
      temperature: 0.6,
      timeoutMs: 12_000,
    });
    const cleaned = raw
      .replace(/^[\s"'`]+|[\s"'`]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();

    const check = validateRecordCopy(cleaned, ctx);
    if (check.valid) {
      return {
        text: cleaned,
        leadPhrase: extractLeadPhrase(cleaned, persona),
        source: "grok",
      };
    }
  } catch {
    /* Fall through to deterministic template */
  }

  return { ...fallback, source: "fallback" };
}
