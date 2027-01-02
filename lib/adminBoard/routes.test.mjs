import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const ENV_BACKUP = {
  DISCORD_CLIENT_ID: process.env.DISCORD_CLIENT_ID,
  DISCORD_CLIENT_SECRET: process.env.DISCORD_CLIENT_SECRET,
  DISCORD_OAUTH_REDIRECT_URI: process.env.DISCORD_OAUTH_REDIRECT_URI,
  DISCORD_SESSION_SECRET: process.env.DISCORD_SESSION_SECRET,
  DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN,
  DISCORD_GUILD_ID: process.env.DISCORD_GUILD_ID,
  DISCORD_COMMISSIONER_ROLE_ID: process.env.DISCORD_COMMISSIONER_ROLE_ID,
  ADMIN_BOARD_API_TOKEN: process.env.ADMIN_BOARD_API_TOKEN,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  ENGINEERING_BOARD_WEBHOOK_URL: process.env.ENGINEERING_BOARD_WEBHOOK_URL,
  ENGINEERING_BOARD_WEBHOOK_SECRET: process.env.ENGINEERING_BOARD_WEBHOOK_SECRET,
};

function restoreEnv() {
  for (const [k, v] of Object.entries(ENV_BACKUP)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function setConfiguredEnv() {
  process.env.DISCORD_CLIENT_ID = "client";
  process.env.DISCORD_CLIENT_SECRET = "client-secret";
  process.env.DISCORD_OAUTH_REDIRECT_URI = "https://chaos.example/api/auth/discord/callback";
  process.env.DISCORD_SESSION_SECRET = "discord-session-secret-0123456789abcdef";
  process.env.DISCORD_BOT_TOKEN = "bot-token";
  process.env.DISCORD_GUILD_ID = "800000000000000001";
  process.env.DISCORD_COMMISSIONER_ROLE_ID = "900000000000000001";
  process.env.ADMIN_BOARD_API_TOKEN = "test-bearer-token";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  delete process.env.ENGINEERING_BOARD_WEBHOOK_URL;
  delete process.env.ENGINEERING_BOARD_WEBHOOK_SECRET;
}

function makeTask(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    taskKey: "DBM-40",
    title: "Admin Board",
    status: "backlog",
    priority: "p1",
    owner: "developer",
    ownerLabel: null,
    category: "website",
    notes: "Build board",
    isBlocked: false,
    blockedReason: null,
    sortOrder: 1000,
    version: 1,
    kickedOffAt: null,
    kickoffDeliveryId: null,
    kickoffWebhookStatus: null,
    kickoffWebhookError: null,
    kickoffAttempts: 0,
    source: "board",
    sourceHash: null,
    externalRef: null,
    doneAt: null,
    archivedAt: null,
    createdAt: "2026-12-24T01:00:00.000Z",
    updatedAt: "2026-12-24T01:00:00.000Z",
    ...overrides,
  };
}

test("22. route handlers enforce 401 unauthenticated, 400 invalid status, 409 version conflict, and kickoff on create in active_kickoff", async () => {
  setConfiguredEnv();
  try {
    let kickoffClaimed = false;
    const baseTasksMod = createTsLoader().load("lib/adminBoard/tasks.ts");

    const fakeRepo = {
      async listTasks() {
        return [makeTask()];
      },
      async getTaskById() {
        return makeTask({
          status: "active_kickoff",
          kickoffWebhookStatus: "not_configured",
        });
      },
      async createTask(input) {
        return makeTask({
          title: input.title,
          status: input.status ?? "backlog",
        });
      },
      async updateTask(_id, input) {
        if (input.version !== 2) {
          return {
            ok: false,
            reason: "conflict",
            current: makeTask({ version: 2 }),
          };
        }
        return {
          ok: true,
          task: makeTask({ version: 3, title: input.title ?? "Admin Board" }),
          previousStatus: "backlog",
        };
      },
      async claimKickoff({ deliveryId }) {
        kickoffClaimed = true;
        return makeTask({
          status: "active_kickoff",
          kickedOffAt: "2026-12-24T02:00:00.000Z",
          kickoffDeliveryId: deliveryId,
          kickoffWebhookStatus: "pending",
          kickoffAttempts: 1,
        });
      },
      async recordKickoffOutcome() {
        return makeTask({
          status: "active_kickoff",
          kickoffWebhookStatus: "not_configured",
        });
      },
    };

    const loader = createTsLoader({
      "@/lib/adminBoard/tasks": {
        ...baseTasksMod,
        getAdminBoardRepository: () => fakeRepo,
      },
    });

    const tasksRoute = loader.load("app/api/admin/board/tasks/route.ts");
    const taskByIdRoute = loader.load("app/api/admin/board/tasks/[id]/route.ts");

    const unauthRes = await tasksRoute.GET(new Request("https://chaos.example/api/admin/board/tasks"));
    assert.equal(unauthRes.status, 401);

    const badStatusRes = await tasksRoute.POST(
      new Request("https://chaos.example/api/admin/board/tasks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-bearer-token",
        },
        body: JSON.stringify({ title: "Bad", status: "not_a_column" }),
      }),
    );
    assert.equal(badStatusRes.status, 400);

    const conflictRes = await taskByIdRoute.PATCH(
      new Request("https://chaos.example/api/admin/board/tasks/11111111-1111-4111-8111-111111111111", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-bearer-token",
        },
        body: JSON.stringify({ version: 1, title: "Stale edit" }),
      }),
      { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) },
    );
    assert.equal(conflictRes.status, 409);

    const kickoffCreateRes = await tasksRoute.POST(
      new Request("https://chaos.example/api/admin/board/tasks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-bearer-token",
        },
        body: JSON.stringify({ title: "Immediate Kickoff", status: "active_kickoff" }),
      }),
    );
    assert.equal(kickoffCreateRes.status, 201);
    assert.equal(kickoffClaimed, true);
    const createdPayload = await kickoffCreateRes.json();
    assert.equal(createdPayload.kickoff.claimed, true);
    assert.equal(createdPayload.kickoff.status, "not_configured");
  } finally {
    restoreEnv();
  }
});

test("24. stealth check: SiteNav has no /admin link and robots.ts disallows /admin and /api/admin", () => {
  const siteNavSource = readFileSync(
    new URL("../../components/SiteNav.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(siteNavSource, /\/admin/i);
  const navConfig = createTsLoader().load("lib/website/navConfig.ts");
  const commissionerViewer = { configured: true, signedIn: true, isCommissioner: true };
  assert.doesNotMatch(JSON.stringify(navConfig.getVisibleNavGroups(commissionerViewer)), /\/admin/i);
  assert.deepEqual(navConfig.getVisibleNavGroups({ configured: true, signedIn: true, isCommissioner: false }, "account"), []);

  const robotsMod = createTsLoader().load("app/robots.ts");
  const rules = robotsMod.default();
  const ruleList = Array.isArray(rules.rules) ? rules.rules : [rules.rules];
  const disallowed = ruleList.flatMap((r) => (Array.isArray(r.disallow) ? r.disallow : [r.disallow]));
  assert.ok(disallowed.includes("/admin"));
  assert.ok(disallowed.includes("/api/admin"));
});

const DISCORD_ROLE = "900000000000000001";

function discordCookie(uid = "700000000000000001") {
  const session = createTsLoader().load("lib/auth/session.ts");
  return session.DISCORD_SESSION_COOKIE_NAME + "=" + session.signSessionCookie(uid, process.env.DISCORD_SESSION_SECRET);
}

test("23. board routes use the strict Discord Commissioner gate: 401 signed out, 403 non commissioner, 403 cross origin, 200 commissioner", async () => {
  setConfiguredEnv();
  const originalFetch = globalThis.fetch;
  let roles = [DISCORD_ROLE];
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ roles, user: { id: "700000000000000001", username: "rob" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  try {
    const baseTasksMod = createTsLoader().load("lib/adminBoard/tasks.ts");
    const loader = createTsLoader({
      "@/lib/adminBoard/tasks": {
        ...baseTasksMod,
        getAdminBoardRepository: () => ({
          async listTasks() {
            return [makeTask()];
          },
        }),
      },
    });
    const tasksRoute = loader.load("app/api/admin/board/tasks/route.ts");
    const reorderRoute = loader.load("app/api/admin/board/tasks/reorder/route.ts");

    const signedOut = await tasksRoute.GET(new Request("https://chaos.example/api/admin/board/tasks"));
    assert.equal(signedOut.status, 401);

    const commissioner = await tasksRoute.GET(
      new Request("https://chaos.example/api/admin/board/tasks", { headers: { cookie: discordCookie() } }),
    );
    assert.equal(commissioner.status, 200);

    roles = ["1234"];
    const nonCommissioner = await tasksRoute.GET(
      new Request("https://chaos.example/api/admin/board/tasks", { headers: { cookie: discordCookie() } }),
    );
    assert.equal(nonCommissioner.status, 403);

    roles = [DISCORD_ROLE];
    const crossOrigin = await reorderRoute.POST(
      new Request("https://chaos.example/api/admin/board/tasks/reorder", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: discordCookie(),
          host: "chaos.example",
          origin: "https://evil.example",
        },
        body: JSON.stringify({}),
      }),
    );
    assert.equal(crossOrigin.status, 403);

    const savedToken = process.env.DISCORD_CLIENT_SECRET;
    delete process.env.DISCORD_CLIENT_SECRET;
    const unconfigured = await tasksRoute.GET(
      new Request("https://chaos.example/api/admin/board/tasks", { headers: { cookie: discordCookie() } }),
    );
    assert.equal(unconfigured.status, 503);
    process.env.DISCORD_CLIENT_SECRET = savedToken;
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv();
  }
});
