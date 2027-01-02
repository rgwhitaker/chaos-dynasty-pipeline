import { generateNarrative } from "@/lib/grok/client";
import type { CriticCallFn } from "@/lib/blitzRoom/continuityCritic";

export const callGrokContinuityCritic: CriticCallFn = async ({
  systemPrompt,
  userPrompt,
}) => {
  return generateNarrative({ feature: "blitz_factfix" }, userPrompt, systemPrompt, {
    temperature: 0.3,
  });
};
