import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createTsLoader } from "../lib/season/testLoader.mjs";

const DEFAULT_BOARD_PATH = "/workspace/chaos-dynasty-task-board.md";

async function main() {
  const boardPath = process.env.TASK_BOARD_PATH || DEFAULT_BOARD_PATH;
  const dryRun = process.env.SYNC_DRY_RUN === "1" || process.env.SYNC_DRY_RUN === "true";
  const prune = process.env.SYNC_PRUNE === "1" || process.env.SYNC_PRUNE === "true";

  const loader = createTsLoader();
  const { parseTaskBoardMarkdown } = loader.load("lib/adminBoard/parser.ts");
  const { createAdminBoardRepository } = loader.load("lib/adminBoard/tasks.ts");

  const markdown = readFileSync(path.resolve(boardPath), "utf8");
  const { tasks, warnings } = parseTaskBoardMarkdown(markdown);

  for (const warning of warnings) {
    console.warn("[sync-engineering-board] warning:", warning);
  }

  console.log(`[sync-engineering-board] parsed ${tasks.length} tasks from ${boardPath}`);

  if (dryRun) {
    for (const task of tasks) {
      console.log(
        `  [${task.status}] ${task.taskKey} (${task.priority}, ${task.owner}) ${task.title}`,
      );
    }
    console.log("[sync-engineering-board] dry run complete; no writes performed.");
    return;
  }

  const syncUrl = process.env.ADMIN_BOARD_SYNC_URL?.trim();
  const apiToken = process.env.ADMIN_BOARD_API_TOKEN?.trim();

  if (syncUrl && apiToken) {
    const endpoint = syncUrl.endsWith("/api/admin/board/sync")
      ? syncUrl
      : `${syncUrl.replace(/\/+$/, "")}/api/admin/board/sync`;

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify({ tasks, prune }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Remote sync failed with HTTP ${response.status}: ${text}`);
    }

    const result = await response.json();
    console.log("[sync-engineering-board] remote sync complete:", JSON.stringify(result.summary));
    return;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing credentials. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or ADMIN_BOARD_SYNC_URL and ADMIN_BOARD_API_TOKEN.",
    );
  }

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const repo = createAdminBoardRepository(client);
  const summary = await repo.syncTasks(tasks, { prune });
  console.log("[sync-engineering-board] direct Supabase sync complete:", JSON.stringify(summary));
}

main().catch((err) => {
  console.error("[sync-engineering-board] error:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
