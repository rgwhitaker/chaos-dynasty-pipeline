import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const ENV_BACKUP = {
  ADMIN_BOARD_PASSWORD: process.env.ADMIN_BOARD_PASSWORD,
  ADMIN_BOARD_SESSION_SECRET: process.env.ADMIN_BOARD_SESSION_SECRET,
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
  process.env.ADMIN_BOARD_PASSWORD = "test-password";
  process.env.ADMIN_BOARD_SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789";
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

  const robotsMod = createTsLoader().load("app/robots.ts");
  const rules = robotsMod.default();
  const ruleList = Array.isArray(rules.rules) ? rules.rules : [rules.rules];
  const disallowed = ruleList.flatMap((r) => (Array.isArray(r.disallow) ? r.disallow : [r.disallow]));
  assert.ok(disallowed.includes("/admin"));
  assert.ok(disallowed.includes("/api/admin"));
});
