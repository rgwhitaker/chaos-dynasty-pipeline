import { generateNarrative } from "@/lib/grok/client";
import { validateMemoryExtraction, type MemoryExtractionPayload } from "@/lib/blitzRoom/memory";
import { stripCodeFences } from "@/lib/blitzRoom/scriptValidate";
import type { BlitzEpisodePacket, BlitzScript } from "@/lib/blitzRoom/types";

export async function extractEpisodeMemoryWithGrok(
  script: BlitzScript,
  packet: BlitzEpisodePacket,
): Promise<MemoryExtractionPayload | null> {
  const systemPrompt = [
    "You extract durable show continuity memory from a delivered Chaos Blitz Room episode.",
    "Rules:",
    "1. Return ONLY JSON matching the schema below.",
    "2. keyQuotes must be verbatim substrings of the speaker's turn in the script.",
    "3. subjectCoach must be null or one of the exact coach display names in packet.coaches.",
    "4. Never use em dashes or double hyphens. Never mention pc-sync-01.",
    "5. Keep counts bounded: max 5 summaryBullets, max 4 keyQuotes, max 6 narratives, max 6 hostTakes.",
    "",
    'Schema: {"summaryBullets": string[], "keyQuotes": [{"speaker": "moe"|"ice"|"vinny"|"dev", "quote": string}], "narratives": [{"action": "create"|"update"|"resolve"|"retire", "type": "running_joke"|"grudge"|"storyline", "subjectCoach": string|null, "title": string, "detail": string}], "hostTakes": [{"action": "create"|"resolve", "speaker": "moe"|"ice"|"vinny"|"dev", "subjectCoach": string|null, "stance": string, "outcome": "open"|"vindicated"|"exposed"|"pushed", "receiptNote": string|null}]}',
  ].join("\n");

  const userPrompt = JSON.stringify({
    weekLabel: packet.weekLabel,
    coaches: packet.coaches.map((c) => c.name),
    existingMemory: packet.memory,
    script,
  });

  const raw = await generateNarrative({ feature: "blitz_memory" }, userPrompt, systemPrompt, {
    temperature: 0.2,
  });

  try {
    const parsed = JSON.parse(stripCodeFences(raw));
    const validated = validateMemoryExtraction(
      parsed,
      script,
      packet.coaches.map((c) => c.name),
    );
    return validated.valid && validated.data ? validated.data : null;
  } catch {
    return null;
  }
}
