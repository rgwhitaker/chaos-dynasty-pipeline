import { generateNarrative } from "@/lib/grok/client";
import { ANTI_SLOP_PHRASES, formatCharacterBibleForPrompt } from "@/lib/blitzRoom/characterBible";
import {
  buildBlitzOutlineSystemPrompt,
  buildBlitzOutlineUserPrompt,
  buildBlitzScriptSystemPrompt,
  buildBlitzScriptUserPrompt,
  buildFallbackBlitzOutline,
  parseBlitzOutlineJson,
  type BlitzShowOutline,
} from "@/lib/blitzRoom/scriptPrompt";
import { parseBlitzScriptJson } from "@/lib/blitzRoom/scriptValidate";
import type { BlitzEpisodePacket, BlitzScript, QualityGateFailure } from "@/lib/blitzRoom/types";
import type { DetectedBlitzEvent } from "@/lib/blitzRoom/xposts";
import type { CommentaryPersonality } from "@/lib/commentary/personalities";
import { validateCommentaryCopy } from "@/lib/commentary/validateCopy";

const outlineCache = new Map<string, Promise<BlitzShowOutline>>();
const OUTLINE_CACHE_LIMIT = 20;

/**
 * Step 1: build the show outline once per league packet, so every Stage A and Stage B
 * script attempt and revision stays anchored to the same outline. Falls back to a
 * deterministic packet grounded outline if the outline call fails or returns bad JSON.
 */
/**
 * Preseason pilot data is thinner, so keep only the strongest single Dev lookup there.
 * Other modes keep 1 to 2 lookups.
 */
export function limitDevLookupsForMode(outline: BlitzShowOutline, packet: BlitzEpisodePacket): BlitzShowOutline {
  if (packet.mode !== "preseason_pilot" || outline.devLookupMoments.length <= 1) return outline;
  return { ...outline, devLookupMoments: outline.devLookupMoments.slice(0, 1) };
}

export async function getBlitzShowOutline(packet: BlitzEpisodePacket): Promise<BlitzShowOutline> {
  const key = JSON.stringify(packet);
  const cached = outlineCache.get(key);
  if (cached) return cached;
  const pending = (async (): Promise<BlitzShowOutline> => {
    try {
      const raw = await generateNarrative({ feature: "blitz_script" }, buildBlitzOutlineUserPrompt(packet), buildBlitzOutlineSystemPrompt(packet), {
        temperature: 0.4,
      });
      const parsed = parseBlitzOutlineJson(raw);
      return parsed ? limitDevLookupsForMode(parsed, packet) : buildFallbackBlitzOutline(packet);
    } catch {
      return buildFallbackBlitzOutline(packet);
    }
  })();
  outlineCache.set(key, pending);
  if (outlineCache.size > OUTLINE_CACHE_LIMIT) {
    const oldest = outlineCache.keys().next().value;
    if (oldest !== undefined) outlineCache.delete(oldest);
  }
  return pending;
}

export function clearBlitzShowOutlineCache(): void {
  outlineCache.clear();
}

/**
 * Vinny's schtick requirements carried by the outline and script prompts:
 * a celebrity anecdote is required in every episode, it must be wild, weirdly specific, and tied to
 * his football point rather than a flat one liner, and Moe or Ice tease it in the setup instead of
 * forcing a comeback afterward.
 */
/** Step 2: write the script from the outline. Outline is generated once and reused across revisions. */
export async function generateBlitzEpisodeScript(
  packet: BlitzEpisodePacket,
  priorFailures?: readonly QualityGateFailure[],
  previousScript?: BlitzScript | null,
  outline?: BlitzShowOutline | null,
): Promise<BlitzScript | null> {
  const showOutline = outline ?? (await getBlitzShowOutline(packet));
  const systemPrompt = buildBlitzScriptSystemPrompt(packet);
  const userPrompt = buildBlitzScriptUserPrompt(packet, priorFailures, previousScript, showOutline);

  const raw = await generateNarrative({ feature: "blitz_script" }, userPrompt, systemPrompt, {
    temperature: 0.9,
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
    { feature: "blitz_xposts" },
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
