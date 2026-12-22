import type { Client } from "discord.js";
import { getGuildId, getLeagueConfig } from "@/bot/config";
import { logError } from "@/bot/logger";
import { getDynastyAdvanceStore } from "@/bot/store/dynastyAdvanceStore";

export async function notifyCommissioners(
  client: Client,
  leagueId: number,
  periodKey: string,
  notificationPrefix: string,
  message: string,
): Promise<boolean> {
  const store = getDynastyAdvanceStore();
  const completeKey = `${notificationPrefix}:complete`;
  if (await store.notificationSent(leagueId, periodKey, completeKey)) return true;

  const guildId = getGuildId();
  const roleId = getLeagueConfig().commissionerRoleId;
  if (!guildId || !roleId) throw new Error("DISCORD_GUILD_ID and DISCORD_COMMISSIONER_ROLE_ID are required for commissioner DMs.");
  const guild = await client.guilds.fetch(guildId);
  await guild.members.fetch();
  const role = await guild.roles.fetch(roleId);
  if (!role) throw new Error("The configured commissioner role was not found.");
  const commissioners = role.members.filter((member) => !member.user.bot);
  if (!commissioners.size) throw new Error("The configured commissioner role has no human members.");

  let allNotified = true;
  for (const member of commissioners.values()) {
    const key = `${notificationPrefix}:${member.id}`;
    if (!await store.claimNotification(leagueId, periodKey, key)) {
      if (!await store.notificationSent(leagueId, periodKey, key)) allNotified = false;
      continue;
    }
    try {
      await member.send(message);
      await store.completeNotification(leagueId, periodKey, key);
    } catch (error) {
      allNotified = false;
      logError(`Failed to DM commissioner ${member.id}`, error);
      await store.releaseNotification(leagueId, periodKey, key);
    }
  }
  if (allNotified && await store.claimNotification(leagueId, periodKey, completeKey)) {
    await store.completeNotification(leagueId, periodKey, completeKey);
  }
  return allNotified;
}
