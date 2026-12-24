import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function compileTs(relPath, requireImpl) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Buffer,
    URL,
    Date,
    process: { env: {} },
  })(exports, requireImpl);
  return exports;
}

const FULL_ENV = {
  DISCORD_CLIENT_ID: "123",
  DISCORD_CLIENT_SECRET: "sec",
  DISCORD_OAUTH_REDIRECT_URI: "https://chaos.example.com/api/auth/discord/callback",
  DISCORD_SESSION_SECRET: "secret-at-least-32-characters-long-123456",
  DISCORD_BOT_TOKEN: "bot-token",
  DISCORD_GUILD_ID: "1262440958897688688",
  DISCORD_COMMISSIONER_ROLE_ID: "1270857109885423758",
};

function loadWebSession() {
  const sessionMod = compileTs("./session.ts", (n) => (n === "node:crypto" ? crypto : null));
  const oauthMod = compileTs("./discordOAuth.ts", (n) => (n === "node:crypto" ? crypto : null));
  const guildMod = compileTs("./guildMember.ts", (n) => (n === "./discordOAuth" ? oauthMod : null));

  return compileTs("./webSession.ts", (name) => {
    if (name === "react") return { cache: (fn) => fn };
    if (name === "next/headers") return { cookies: async () => new Map() };
    if (name === "@/bot/dynastyMembers") {
      return {
        isDynastySyncAccount: (m) => m.user_name.toLowerCase() === "pc-sync-01",
        resolveCoachDisplayName: ({ displayName, userName }) => displayName || userName,
      };
    }
    if (name === "@/bot/dynastyStatus") return { getDynastyApiClient: () => ({}) };
    if (name === "@/bot/store/dynastyMemberLinks") return { getDynastyMemberLinkStore: () => ({}) };
    if (name === "@/bot/ui/teamLogos") {
      return { teamLogoSlug: (t) => t.toLowerCase().replace(/\s+/g, "-") };
    }
    if (name === "@/lib/website/dashboardHelpers") {
      return { toTeamPageSlug: (t) => t.toLowerCase().replace(/\s+/g, "-") };
    }
    if (name === "./discordOAuth") return oauthMod;
    if (name === "./guildMember") return guildMod;
    if (name === "./session") return sessionMod;
    throw new Error(`Unexpected import: ${name}`);
  });
}

const SAMPLE_MEMBERS = {
  league_id: 42,
  season: 2026,
  period: { id: 1, name: "Preseason", first_seen_at: "2026-12-20T00:00:00Z" },
  data: [
    { user_id: 101, user_name: "rgwhitaker", team_key: 1, team_name: "Alabama", ready_to_advance: false },
    { user_id: 102, user_name: "JPATT", team_key: 2, team_name: "Ohio State", ready_to_advance: false },
    { user_id: 999, user_name: "pc-sync-01", team_key: 99, team_name: "Sync", ready_to_advance: false },
  ],
};

const SAMPLE_LINKS = [
  { discordUserId: "11111111111111111", leagueId: 42, memberUserId: 101, teamKey: 1, displayName: "Rob" },
  { discordUserId: "22222222222222222", leagueId: 42, memberUserId: 102, teamKey: 2, displayName: null },
  { discordUserId: "99999999999999999", leagueId: 42, memberUserId: 999, teamKey: 99, displayName: "SyncBot" },
];

test("resolveViewerCoach maps linked coach, preserves JPATT, excludes pc-sync-01, and handles unlinked user", async () => {
  const mod = loadWebSession();

  const rob = await mod.resolveViewerCoach("11111111111111111", {
    env: FULL_ENV,
    lookupMember: async () => ({
      status: "member",
      roles: [FULL_ENV.DISCORD_COMMISSIONER_ROLE_ID],
      user: { id: "11111111111111111", username: "rob" },
    }),
    loadMembers: async () => SAMPLE_MEMBERS,
    loadLinks: async () => SAMPLE_LINKS,
  });
  assert.equal(rob.signedIn, true);
  assert.equal(rob.displayName, "Rob");
  assert.equal(rob.teamKey, 1);
  assert.equal(rob.teamName, "Alabama");
  assert.equal(rob.teamSlug, "alabama");
  assert.equal(rob.logoSlug, "alabama");
  assert.equal(rob.isCommissioner, true);

  // JPATT stays JPATT
  const jpatt = await mod.resolveViewerCoach("22222222222222222", {
    env: FULL_ENV,
    lookupMember: async () => ({ status: "member", roles: [] }),
    loadMembers: async () => SAMPLE_MEMBERS,
    loadLinks: async () => SAMPLE_LINKS,
  });
  assert.equal(jpatt.displayName, "JPATT");
  assert.equal(jpatt.teamName, "Ohio State");
  assert.equal(jpatt.isCommissioner, false);

  // pc-sync-01 treated as not a coach
  const syncUser = await mod.resolveViewerCoach("99999999999999999", {
    env: FULL_ENV,
    lookupMember: async () => ({
      status: "member",
      roles: [],
      user: { id: "99999999999999999", username: "syncacct" },
    }),
    loadMembers: async () => SAMPLE_MEMBERS,
    loadLinks: async () => SAMPLE_LINKS,
  });
  assert.equal(syncUser.signedIn, true);
  assert.equal(syncUser.teamKey, null);
  assert.equal(syncUser.displayName, "syncacct");

  // Unlinked Discord user
  const guest = await mod.resolveViewerCoach("33333333333333333", {
    env: FULL_ENV,
    lookupMember: async () => ({
      status: "member",
      roles: [],
      user: { id: "33333333333333333", username: "guest", global_name: "Guest Fan" },
    }),
    loadMembers: async () => SAMPLE_MEMBERS,
    loadLinks: async () => SAMPLE_LINKS,
  });
  assert.equal(guest.signedIn, true);
  assert.equal(guest.teamKey, null);
  assert.equal(guest.displayName, "Guest Fan");
});
