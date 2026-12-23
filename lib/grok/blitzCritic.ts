import { generateNarrative } from "@/lib/grok/client";
import type { CriticCallFn } from "@/lib/blitzRoom/continuityCritic";

export const callGrokContinuityCritic: CriticCallFn = async ({
  systemPrompt,
  userPrompt,
}) => {
  return generateNarrative(userPrompt, systemPrompt, {
    temperature: 0.2,
  });
};
