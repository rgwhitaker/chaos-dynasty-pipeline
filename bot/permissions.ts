import { PermissionFlagsBits } from "discord.js";
import type {
  APIInteractionGuildMember,
  ButtonInteraction,
  ChatInputCommandInteraction,
  GuildMember,
  GuildMemberRoleManager,
  ModalSubmitInteraction,
} from "discord.js";
import { logWarn } from "@/bot/logger";
import type { LeagueConfig } from "@/lib/types";

/**
 * Any interaction that carries guild-member context we can authorize against.
 * The commissioner check only reads `member.roles` and `memberPermissions`,
 * both of which are present on slash-command, button, and modal interactions.
 */
export type CommissionerCheckableInteraction =
  | ChatInputCommandInteraction
  | ButtonInteraction
  | ModalSubmitInteraction;

export type CommissionerCheckableMember =
  | GuildMember
  | APIInteractionGuildMember
  | { roles?: GuildMemberRoleManager | readonly string[] | null }
  | null
  | undefined;

let warnedMissingCommissionerRole = false;

/**
 * Strict, role-only commissioner check (fail closed).
 *
 * Returns true ONLY when `DISCORD_COMMISSIONER_ROLE_ID` is configured and the
 * member holds that role. Never falls back to `ManageGuild` or Administrator.
 */
export function hasCommissionerRole(
  member: CommissionerCheckableMember,
  config: Pick<LeagueConfig, "commissionerRoleId">,
): boolean {
  const roleId = config.commissionerRoleId?.trim();
  if (!roleId) {
    if (!warnedMissingCommissionerRole) {
      warnedMissingCommissionerRole = true;
      logWarn("DISCORD_COMMISSIONER_ROLE_ID is not configured; commissioner-only checks will fail closed.");
    }
    return false;
  }

  const roles = member?.roles;
  if (!roles || typeof roles === "string") {
    return false;
  }
  if (Array.isArray(roles)) {
    return roles.includes(roleId);
  }
  if ("cache" in roles && roles.cache && typeof roles.cache.has === "function") {
    return roles.cache.has(roleId);
  }
  return false;
}

/**
 * Determine whether the interaction's member is allowed to run commissioner-only
 * actions such as `/newspaper` and `/register`.
 *
 * A member qualifies if either:
 *  - they hold the configured commissioner role (`DISCORD_COMMISSIONER_ROLE_ID`), or
 *  - they have the Manage Server permission (a reasonable default for admins).
 */
export function isCommissioner(
  interaction: CommissionerCheckableInteraction,
  config: LeagueConfig,
): boolean {
  // Role-based check (preferred when configured).
  if (config.commissionerRoleId) {
    const roles = interaction.member?.roles;
    if (roles && typeof roles !== "string" && "cache" in roles) {
      if ((roles as GuildMemberRoleManager).cache.has(config.commissionerRoleId)) {
        return true;
      }
    }
  }

  // Permission-based fallback: Manage Server implies commissioner-level access.
  const permissions = interaction.memberPermissions;
  return Boolean(permissions?.has(PermissionFlagsBits.ManageGuild));
}
