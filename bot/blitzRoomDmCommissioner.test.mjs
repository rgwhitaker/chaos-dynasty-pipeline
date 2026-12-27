import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../lib/season/testLoader.mjs";

process.env.DISCORD_COMMISSIONER_ROLE_ID = "role-commish";
process.env.DISCORD_GUILD_ID = "guild-1";
const buttons = createTsLoader().load("bot/blitzRoomButtons.ts");
const cfg = { commissionerRoleId: "role-commish" };

function guildClient(memberRoles, { fail = false } = {}) {
  const guild = {
    members: {
      fetch: async () => {
        if (fail) throw new Error("unknown member");
        return { roles: { cache: { has: (id) => memberRoles.includes(id) } } };
      },
    },
  };
  return { guilds: { cache: { get: () => guild }, fetch: async () => guild } };
}

test("guild button clicks still use interaction.member", async () => {
  const interaction = { member: { roles: ["role-commish"] }, user: { id: "u1" }, client: guildClient([]) };
  assert.equal(await buttons.resolveCommissionerInGuildOrDm(interaction, cfg), true);
  const other = { member: { roles: ["role-member"] }, user: { id: "u2" }, client: guildClient(["role-commish"]) };
  assert.equal(await buttons.resolveCommissionerInGuildOrDm(other, cfg), false);
});

test("DM button clicks resolve the guild member and require the Commissioner role", async () => {
  const commish = { member: null, user: { id: "rob" }, client: guildClient(["role-commish"]) };
  assert.equal(await buttons.resolveCommissionerInGuildOrDm(commish, cfg), true);
  const nonCommish = { member: null, user: { id: "u3" }, client: guildClient(["role-member"]) };
  assert.equal(await buttons.resolveCommissionerInGuildOrDm(nonCommish, cfg), false);
  const missing = { member: null, user: { id: "u4" }, client: guildClient([], { fail: true }) };
  assert.equal(await buttons.resolveCommissionerInGuildOrDm(missing, cfg), false);
});
