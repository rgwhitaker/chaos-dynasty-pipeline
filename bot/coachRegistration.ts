import type { Message } from "discord.js";
import { getDynastyStatusSnapshot } from "@/bot/dynastyStatus";
import { registerEloCoach } from "@/bot/elo";
import { logError } from "@/bot/logger";

const MAX_COACH_NAME_LENGTH = 40;

/** Clean up an in-game coach name, or undefined when it is not a plausible one. */
export function parseCoachName(value: string): string | undefined {
  const name = value.trim().replace(/\s+/g, " ").replace(/^["“'](.*)["”']$/, "$1").replace(/[.!]+$/, "").trim();
  return name.length <= MAX_COACH_NAME_LENGTH && /^[\p{L}\p{N}](?:[\p{L}\p{N} .'’_#-]*)$/u.test(name)
    ? name : undefined;
}

/** Handle "my coach name is X" and "confirm my coach name" from a linked member. */
export async function handleCoachNameMessage(message: Message<true>, text: string): Promise<boolean> {
  const statement = text.match(/^(?:hi|hey|hello)?[\s,]*my\s+(?:in-?game\s+)?coach(?:'s|’s)?\s+name\s+is\s+([^\r\n?]+)$/i);
  const confirming = /^(?:please\s+)?confirm\s+my\s+(?:in-?game\s+)?coach\s+name[.!]*$/i.test(text);
  if (!statement && !confirming) return false;
  const reply = (content: string) =>
    message.reply({ content, allowedMentions: { parse: [], repliedUser: false } });

  const coachName = statement ? parseCoachName(statement[1]) : undefined;
  if (statement && !coachName) {
    await reply(`Please send just your in-game coach name, up to ${MAX_COACH_NAME_LENGTH} characters.`);
    return true;
  }
  try {
    const { response } = await getDynastyStatusSnapshot({ cacheMaxAgeMs: 60_000 });
    const { result, coach } = await registerEloCoach({
      leagueId: response.league_id, discordUserId: message.author.id, coachName, members: response.data,
    });
    await reply(result === "saved" && coach
      ? `Your in-game coach name is confirmed as **${coach.coachName}**. Your Elo rating stays with you if you change schools.`
      : result === "taken"
        ? "That coach name belongs to another registered member. Ask a commissioner if that's wrong."
        : "You aren't linked to a Dynasty member yet. Ask a commissioner to run `/register` for you first.");
  } catch (error) {
    logError("Failed to record an in-game coach name", error);
    await reply("I couldn't record your coach name right now. Please try again shortly.");
  }
  return true;
}
