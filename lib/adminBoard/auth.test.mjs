import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const loader = createTsLoader();
const auth = loader.load("lib/adminBoard/auth.ts");
const session = loader.load("lib/auth/session.ts");

const ROLE = "900000000000000001";
const FULL_ENV = {
  DISCORD_CLIENT_ID: "client",
  DISCORD_CLIENT_SECRET: "client-secret",
  DISCORD_OAUTH_REDIRECT_URI: "https://chaos.example/api/auth/discord/callback",
  DISCORD_SESSION_SECRET: "discord-session-secret-0123456789abcdef",
  DISCORD_BOT_TOKEN: "bot-token",
  DISCORD_GUILD_ID: "800000000000000001",
  DISCORD_COMMISSIONER_ROLE_ID: ROLE,
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
};
const hasSupabase = () => true;
const commissioner = async () => ({ status: "member", roles: [ROLE] });
const member = async () => ({ status: "member", roles: ["1234"] });

function cookieFor(uid = "700000000000000001") {
  return `${session.DISCORD_SESSION_COOKIE_NAME}=${session.signSessionCookie(uid, FULL_ENV.DISCORD_SESSION_SECRET)}`;
}

function req(path, init = {}) {
  return new Request(`https://chaos.example${path}`, init);
}

function sameOriginHeaders(extra = {}) {
  return { host: "chaos.example", origin: "https://chaos.example", ...extra };
}

test("1. board is configured only with Discord commissioner checks and Supabase, never a password", () => {
  assert.equal(auth.isBoardConfigured(FULL_ENV, hasSupabase), true);
  assert.equal(auth.isBoardConfigured({ ...FULL_ENV, ADMIN_BOARD_PASSWORD: "pw" }, hasSupabase), true);
  const noOauth = { ...FULL_ENV };
  delete noOauth.DISCORD_CLIENT_SECRET;
  assert.equal(auth.isBoardConfigured(noOauth, hasSupabase), false);
  const noRole = { ...FULL_ENV };
  delete noRole.DISCORD_COMMISSIONER_ROLE_ID;
  assert.equal(auth.isBoardConfigured(noRole, hasSupabase), false);
  assert.equal(auth.isBoardConfigured(FULL_ENV, () => false), false);
  assert.equal("verifyBoardPassword" in auth, false);
  assert.equal("ADMIN_BOARD_COOKIE_NAME" in auth, false);
});

test("2. unconfigured returns 503 for API and unavailable for page", async () => {
  const env = { ADMIN_BOARD_PASSWORD: "pw" };
  const res = await auth.requireBoardAuth(req("/api/admin/board/tasks", { headers: { cookie: cookieFor() } }), {
    env,
    hasSupabase,
    lookupMember: commissioner,
  });
  assert.equal(res.ok, false);
  assert.equal(res.response.status, 503);
  assert.equal(res.response.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
  assert.equal(res.response.headers.get("cache-control"), "no-store, private");
  const page = await auth.resolveBoardPageAccess(cookieFor().split("=")[1], { env, hasSupabase, lookupMember: commissioner });
  assert.equal(page.kind, "unavailable");
});

test("3. signed out returns 401 for API and signed_out for page", async () => {
  const res = await auth.requireBoardAuth(req("/api/admin/board/tasks"), { env: FULL_ENV, hasSupabase, lookupMember: commissioner });
  assert.equal(res.response.status, 401);
  const bad = await auth.requireBoardAuth(
    req("/api/admin/board/tasks", { headers: { cookie: `${session.DISCORD_SESSION_COOKIE_NAME}=garbage` } }),
    { env: FULL_ENV, hasSupabase, lookupMember: commissioner },
  );
  assert.equal(bad.response.status, 401);
  const legacy = await auth.requireBoardAuth(
    req("/api/admin/board/tasks", { headers: { cookie: "chaos_admin_board=v1.9999999999.abc" } }),
    { env: FULL_ENV, hasSupabase, lookupMember: commissioner },
  );
  assert.equal(legacy.response.status, 401);
  assert.equal((await auth.resolveBoardPageAccess(null, { env: FULL_ENV, hasSupabase })).kind, "signed_out");
});

test("4. signed in without the strict Commissioner role returns 403 for API and forbidden for page", async () => {
  const res = await auth.requireBoardAuth(req("/api/admin/board/tasks", { headers: { cookie: cookieFor() } }), {
    env: FULL_ENV,
    hasSupabase,
    lookupMember: member,
  });
  assert.equal(res.response.status, 403);
  const notMember = await auth.requireBoardAuth(req("/api/admin/board/tasks", { headers: { cookie: cookieFor() } }), {
    env: FULL_ENV,
    hasSupabase,
    lookupMember: async () => ({ status: "not_member" }),
  });
  assert.equal(notMember.response.status, 403);
  assert.equal(
    (await auth.resolveBoardPageAccess(cookieFor().split("=").slice(1).join("="), { env: FULL_ENV, hasSupabase, lookupMember: member })).kind,
    "forbidden",
  );
});

test("5. strict Commissioner is allowed for API and page", async () => {
  const res = await auth.requireBoardAuth(req("/api/admin/board/tasks", { headers: { cookie: cookieFor() } }), {
    env: FULL_ENV,
    hasSupabase,
    lookupMember: commissioner,
  });
  assert.equal(res.ok, true);
  assert.equal(res.kind, "discord");
  assert.equal(res.discordUserId, "700000000000000001");
  const page = await auth.resolveBoardPageAccess(cookieFor().split("=").slice(1).join("="), {
    env: FULL_ENV,
    hasSupabase,
    lookupMember: commissioner,
  });
  assert.equal(page.kind, "allowed");
});

test("6. unknown Discord lookup fails closed with 503 and unknown page state", async () => {
  const res = await auth.requireBoardAuth(req("/api/admin/board/tasks", { headers: { cookie: cookieFor() } }), {
    env: FULL_ENV,
    hasSupabase,
    lookupMember: async () => ({ status: "unknown" }),
  });
  assert.equal(res.response.status, 503);
  assert.equal(
    (await auth.resolveBoardPageAccess(cookieFor().split("=").slice(1).join("="), {
      env: FULL_ENV,
      hasSupabase,
      lookupMember: async () => { throw new Error("down"); },
    })).kind,
    "unknown",
  );
});

test("7. same-origin CSRF is enforced on mutating board requests for Discord sessions", async () => {
  for (const method of ["POST", "PATCH", "DELETE"]) {
    const cross = await auth.requireBoardAuth(
      req("/api/admin/board/tasks", {
        method,
        headers: { cookie: cookieFor(), host: "chaos.example", origin: "https://evil.example" },
      }),
      { env: FULL_ENV, hasSupabase, lookupMember: commissioner },
    );
    assert.equal(cross.response.status, 403, method);
    const noOrigin = await auth.requireBoardAuth(
      req("/api/admin/board/tasks", { method, headers: { cookie: cookieFor(), host: "chaos.example" } }),
      { env: FULL_ENV, hasSupabase, lookupMember: commissioner },
    );
    assert.equal(noOrigin.response.status, 403, method);
    const ok = await auth.requireBoardAuth(
      req("/api/admin/board/tasks", { method, headers: { cookie: cookieFor(), ...sameOriginHeaders() } }),
      { env: FULL_ENV, hasSupabase, lookupMember: commissioner },
    );
    assert.equal(ok.ok, true, method);
  }
  const readCross = await auth.requireBoardAuth(
    req("/api/admin/board/tasks", { headers: { cookie: cookieFor(), host: "chaos.example", origin: "https://evil.example" } }),
    { env: FULL_ENV, hasSupabase, lookupMember: commissioner },
  );
  assert.equal(readCross.ok, true);
});

test("8. optional machine bearer token still works for sync and is rejected when wrong", async () => {
  const env = { ...FULL_ENV, ADMIN_BOARD_API_TOKEN: "machine-token" };
  const ok = await auth.requireBoardAuth(
    req("/api/admin/board/sync", { method: "POST", headers: { authorization: "Bearer machine-token" } }),
    { env, hasSupabase, lookupMember: member },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.kind, "bearer");
  const bad = await auth.requireBoardAuth(
    req("/api/admin/board/sync", { method: "POST", headers: { authorization: "Bearer wrong" } }),
    { env, hasSupabase, lookupMember: member },
  );
  assert.equal(bad.response.status, 401);
  const disabled = await auth.requireBoardAuth(
    req("/api/admin/board/tasks/x/kickoff", { method: "POST", headers: { authorization: "Bearer machine-token" } }),
    { env, hasSupabase, allowBearer: false, lookupMember: member },
  );
  assert.equal(disabled.response.status, 401);
});

test("9. login route is retired with 410 and logout delegates to Discord logout", async () => {
  const login = loader.load("app/api/admin/board/login/route.ts");
  assert.equal((await login.POST()).status, 410);
  assert.equal((await login.GET()).status, 410);

  const logout = loader.load("app/api/admin/board/logout/route.ts");
  const cross = await logout.POST(req("/api/admin/board/logout", { method: "POST", headers: { host: "chaos.example", origin: "https://evil.example" } }));
  assert.equal(cross.status, 403);
  const ok = await logout.POST(req("/api/admin/board/logout", { method: "POST", headers: sameOriginHeaders() }));
  assert.equal(ok.status, 204);
  const setCookie = ok.headers.get("set-cookie") ?? "";
  assert.match(setCookie, new RegExp(`${session.DISCORD_SESSION_COOKIE_NAME}=;`));
  assert.match(setCookie, /Max-Age=0/);
});

test("10. no password gate remains and admin board is linked only from the commissioner console", () => {
  const files = [
    "lib/adminBoard/auth.ts",
    "app/admin/board/page.tsx",
    "app/api/admin/board/login/route.ts",
    "app/api/admin/board/logout/route.ts",
    "components/adminBoard/AdminBoardClient.tsx",
  ];
  for (const f of files) {
    const src = readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /ADMIN_BOARD_PASSWORD|ADMIN_BOARD_SESSION_SECRET|AdminBoardLogin/, f);
  }
  const page = readFileSync(new URL("../../app/admin/board/page.tsx", import.meta.url), "utf8");
  assert.match(page, /\/api\/auth\/discord\/login\?returnTo=%2Fadmin%2Fboard/);
  assert.match(page, /notFound\(\)/);
  const client = readFileSync(new URL("../../components/adminBoard/AdminBoardClient.tsx", import.meta.url), "utf8");
  assert.match(client, /\/api\/auth\/discord\/logout/);
  const consoleSrc = readFileSync(new URL("../../components/CommissionerConsole.tsx", import.meta.url), "utf8");
  assert.match(consoleSrc, /href="\/admin\/board"/);
  assert.doesNotMatch(consoleSrc, /password/i);
});
