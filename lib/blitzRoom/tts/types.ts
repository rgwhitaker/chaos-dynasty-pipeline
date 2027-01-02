import type { AiUsageContext } from "@/lib/ai/metering";
import type { BlitzSpeaker } from "../types";
import type { BlitzTtsProviderId } from "../voices";

export interface TtsTurnInput {
  speaker: BlitzSpeaker;
  text: string;
  usage: AiUsageContext;
}

export interface TtsProvider {
  readonly id: BlitzTtsProviderId;
  isConfigured(): boolean;
  synthesizeTurn(input: TtsTurnInput): Promise<Buffer>;
  synthesizeEpisode?(turns: readonly TtsTurnInput[], usage: AiUsageContext): Promise<Buffer[]>;
}
