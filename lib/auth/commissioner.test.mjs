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
    URLSearchParams,
    Date,
    AbortSignal,
    Request,
    process: { env: {} },
  })(exports, requireImpl);
  return exports;
}

function loadAuthStack() {
  const sessionMod = compileTs("./session.ts", (n) => {
    if (n === "node:crypto") return crypto;
    throw new Error(n);
  });
  const oauthMod = compileTs("./discordOAuth.ts", (n) => {
    if (n === "node:crypto") return crypto;
    throw new Error(n);
  });
  const guildMod = compileTs("./guildMember.ts", (n) => {
    if (n === "./discordOAuth") return oauthMod;
    throw new Error(n);
  });
  const commMod = compileTs("./commissioner.ts", (n) => {
    if (n === "./discordOAuth") return oauthMod;
    if (n === "./guildMember") return guildMod;
    if (n === "./session") return sessionMod;
    throw new Error(n);
  });
  return { sessionMod, oauthMod, guildMod, commMod };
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

test("hasCommissionerRoleStrict allows only Commissioner role and rejects unset role id, non-members, and errors", () => {
  const { guildMod } = loadAuthStack();
  assert.equal(
    guildMod.hasCommissionerRoleStrict(
      { status: "member", roles: ["1270857109885423758"] },
      FULL_ENV,
    ),
    true,
  );
  // Admin / ManageGuild permissions without Commissioner role must be denied
  assert.equal(
    guildMod.hasCommissionerRoleStrict(
      { status: "member", roles: ["999999999999999999"], permissions: "8" },
      FULL_ENV,
    ),
    false,
  );
  // Unset DISCORD_COMMISSIONER_ROLE_ID denies everyone
  assert.equal(
    guildMod.hasCommissionerRoleStrict(
      { status: "member", roles: ["1270857109885423758"] },
      { ...FULL_ENV, DISCORD_COMMISSIONER_ROLE_ID: "" },
    ),
    false,
  );
  assert.equal(guildMod.hasCommissionerRoleStrict({ status: "not_member" }, FULL_ENV), false);
  assert.equal(guildMod.hasCommissionerRoleStrict({ status: "unknown" }, FULL_ENV), false);
});

test("requireCommissioner enforces unconfigured 503, unauthenticated 401, same origin 403, live role check 403/503", async () => {
  const { sessionMod, commMod } = loadAuthStack();
  const now = 1_766_500_000;
  const cookie = sessionMod.signSessionCookie("123456789012345678", FULL_ENV.DISCORD_SESSION_SECRET, now);

  // Unconfigured -> 503
  const req0 = new Request("https://chaos.example.com/api/commissioner/state", { method: "GET" });
  const res0 = await commMod.requireCommissioner(req0, { env: {} });
  assert.equal(res0.ok, false);
  assert.equal(res0.status, 503);

  // Unauthenticated -> 401
  const res1 = await commMod.requireCommissioner(req0, { env: FULL_ENV, nowSec: now });
  assert.equal(res1.ok, false);
  assert.equal(res1.status, 401);

  // Cross-origin mutation -> 403
  const badMut = new Request("https://chaos.example.com/api/commissioner/ready", {
    method: "PATCH",
    headers: {
      cookie: `${sessionMod.DISCORD_SESSION_COOKIE_NAME}=${cookie}`,
      origin: "https://evil.example.com",
      host: "chaos.example.com",
    },
  });
  const res2 = await commMod.requireCommissioner(badMut, {
    env: FULL_ENV,
    nowSec: now,
    lookupMember: async () => ({ status: "member", roles: [FULL_ENV.DISCORD_COMMISSIONER_ROLE_ID] }),
  });
  assert.equal(res2.ok, false);
  assert.equal(res2.status, 403);

  // Valid mutation with Commissioner role -> ok
  const goodMut = new Request("https://chaos.example.com/api/commissioner/ready", {
    method: "PATCH",
    headers: {
      cookie: `${sessionMod.DISCORD_SESSION_COOKIE_NAME}=${cookie}`,
      origin: "https://chaos.example.com",
      host: "chaos.example.com",
      "sec-fetch-site": "same-origin",
    },
  });
  const res3 = await commMod.requireCommissioner(goodMut, {
    env: FULL_ENV,
    nowSec: now,
    lookupMember: async () => ({ status: "member", roles: [FULL_ENV.DISCORD_COMMISSIONER_ROLE_ID] }),
  });
  assert.deepEqual({ ...res3 }, { ok: true, discordUserId: "123456789012345678" });

  // Discord lookup unknown -> 503
  const res4 = await commMod.requireCommissioner(goodMut, {
    env: FULL_ENV,
    nowSec: now,
    lookupMember: async () => ({ status: "unknown" }),
  });
  assert.equal(res4.ok, false);
  assert.equal(res4.status, 503);
});

test("live lookup bypasses 5 minute display cache after role revocation", async () => {
  const { guildMod } = loadAuthStack();
  guildMod.clearGuildMemberCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    const roles = calls === 1 ? [FULL_ENV.DISCORD_COMMISSIONER_ROLE_ID] : [];
    return new Response(JSON.stringify({ roles }), { status: 200 });
  };

  // First cached lookup sees Commissioner role
  const cached1 = await guildMod.lookupGuildMember("123456789012345678", {
    env: FULL_ENV,
    fetchImpl,
    nowMs: 1000,
  });
  assert.equal(guildMod.hasCommissionerRoleStrict(cached1, FULL_ENV), true);

  // Second non-live lookup hits cache
  const cached2 = await guildMod.lookupGuildMember("123456789012345678", {
    env: FULL_ENV,
    fetchImpl,
    nowMs: 2000,
  });
  assert.equal(calls, 1);
  assert.equal(guildMod.hasCommissionerRoleStrict(cached2, FULL_ENV), true);

  // Live lookup bypasses cache and sees revoked role
  const live = await guildMod.lookupGuildMember("123456789012345678", {
    live: true,
    env: FULL_ENV,
    fetchImpl,
    nowMs: 3000,
  });
  assert.equal(calls, 2);
  assert.equal(guildMod.hasCommissionerRoleStrict(live, FULL_ENV), false);
});
