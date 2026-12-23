import { generateNarrative } from "@/lib/grok/client";
import { ANTI_SLOP_PHRASES, formatCharacterBibleForPrompt } from "@/lib/blitzRoom/characterBible";
import { buildBlitzScriptSystemPrompt, buildBlitzScriptUserPrompt } from "@/lib/blitzRoom/scriptPrompt";
import { parseBlitzScriptJson } from "@/lib/blitzRoom/scriptValidate";
import type { BlitzEpisodePacket, BlitzScript, QualityGateFailure } from "@/lib/blitzRoom/types";
import type { DetectedBlitzEvent } from "@/lib/blitzRoom/xposts";
import type { CommentaryPersonality } from "@/lib/commentary/personalities";
import { validateCommentaryCopy } from "@/lib/commentary/validateCopy";

export async function generateBlitzEpisodeScript(
  packet: BlitzEpisodePacket,
  priorFailures?: readonly QualityGateFailure[],
  previousScript?: BlitzScript | null,
): Promise<BlitzScript | null> {
  const systemPrompt = buildBlitzScriptSystemPrompt(packet);
  const userPrompt = buildBlitzScriptUserPrompt(packet, priorFailures, previousScript);

  const raw = await generateNarrative(userPrompt, systemPrompt, {
    temperature: 0.8,
  });

  return parseBlitzScriptJson(raw);
}

export async function generateBlitzXpostCopy(
  personality: CommentaryPersonality,
  event: DetectedBlitzEvent,
  memoryContextJson?: string,
): Promise<string | null> {
  const systemLines = [
    "Write one in-character X post for " + personality.displayName + " (" + personality.bio + ") reacting to a Chaos Dynasty event.",
    "Voice: " + personality.voiceGuide + ". Lead phrases you may use: " + personality.leadPhrases.join(", ") + ".",
    "Rules:",
    "1. Use only names and numbers in the facts. Use coach preferred display names exactly as given.",
    "2. Never mention pc-sync-01. Use only the in-game week label provided.",
    "3. Maximum 240 characters, at most 4 lines.",
    "4. Never use em dashes or double hyphens. Use commas, periods, colons, or rewrite.",
    "5. No mentions, hashtags, or URLs.",
    "6. Stay strictly in character per the character bible and never-says list.",
    "7. Never use any phrase from the anti-slop blacklist.",
    "Return only the post text.",
  ];

  if (personality.speakerId) {
    systemLines.push(
      "",
      "[CHARACTER BIBLE]",
      formatCharacterBibleForPrompt([personality.speakerId]),
      "",
      "[ANTI-SLOP BLACKLIST]",
      ANTI_SLOP_PHRASES.join(", "),
    );
  }
  if (memoryContextJson) {
    systemLines.push("", "[MEMORY]", memoryContextJson);
  }

  const raw = await generateNarrative(
    "Week: " + event.weekLabel + "\nFacts JSON:\n" + JSON.stringify(event.facts),
    systemLines.join("\n"),
    { temperature: 0.75 },
  );

  const checked = validateCommentaryCopy(raw, {
    maxLength: 240,
    maxLines: 4,
    speakerId: personality.speakerId,
    allowedNumbers: event.allowedNumbers,
    requiredNames: event.requiredNames,
  });

  return checked.valid ? checked.text : null;
}
