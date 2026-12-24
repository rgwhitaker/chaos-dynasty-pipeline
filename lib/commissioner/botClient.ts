type DiscordClient = import("discord.js").Client;

const globalForBot = globalThis as typeof globalThis & {
  discordClient?: DiscordClient;
};

/**
 * Returns the running process Discord client only when it is already logged in
 * and ready. Never instantiates a new disconnected client.
 */
export function getReadyProcessDiscordClient(): DiscordClient | null {
  const client = globalForBot.discordClient;
  if (!client) return null;
  try {
    return client.isReady() ? client : null;
  } catch {
    return null;
  }
}
