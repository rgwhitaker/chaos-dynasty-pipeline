#!/usr/bin/env node
/* Standalone idempotent CLI to backfill pre-calculated CFB analytics snapshots.
   Usage:
     node scripts/backfill-cfb-analytics.mjs
     node scripts/backfill-cfb-analytics.mjs season=2026
     node scripts/backfill-cfb-analytics.mjs week=1
     node scripts/backfill-cfb-analytics.mjs dryrun=1
*/

import { createClient } from "@supabase/supabase-js";
import { DynastyClient } from "cfb27-dynasty";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTsLoader } from "../lib/season/testLoader.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const opts = {
    dynastyId: process.env.LEAGUE_DYNASTY_ID?.trim() || process.env.DYNASTY_ID?.trim() || "default",
    seasonYear: undefined,
    weekIndex: undefined,
    dryRun: false,
  };

  for (const arg of argv) {
    if (!arg.includes("=")) {
      throw new Error(
        `Invalid argument "${arg}". Use key=value form: season=2026 week=1 dryrun=1 dynasty=default`,
      );
    }
    const eqIdx = arg.indexOf("=");
    const key = arg.slice(0, eqIdx).trim().toLowerCase();
    const val = arg.slice(eqIdx + 1).trim();

    if (key === "season") {
      const num = Number.parseInt(val, 10);
      if (!Number.isFinite(num) || num < 1900 || num > 2200) {
        throw new Error(`Invalid season value: ${val}`);
      }
      opts.seasonYear = num;
    } else if (key === "week") {
      const num = Number.parseInt(val, 10);
      if (!Number.isFinite(num) || num < 0) {
        throw new Error(`Invalid week value: ${val}`);
      }
      opts.weekIndex = num;
    } else if (key === "dryrun") {
      opts.dryRun = val === "1" || val.toLowerCase() === "true";
    } else if (key === "dynasty") {
      if (!val) throw new Error("dynasty value cannot be empty");
      opts.dynastyId = val;
    } else {
      throw new Error(`Unknown argument key "${key}". Supported keys: season, week, dryrun, dynasty`);
    }
  }

  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = process.env.DYNASTY_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!apiKey) {
    throw new Error("DYNASTY_API_KEY is required in the environment.");
  }
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY are required.");
  }

  const loader = createTsLoader();
  const { recomputeCfbAnalyticsSnapshot } = loader.load(
    path.join(rootDir, "lib/analytics/recompute.ts"),
  );

  const apiClient = new DynastyClient({ apiKey });
  const supabaseClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const result = await recomputeCfbAnalyticsSnapshot({
    dynastyId: opts.dynastyId,
    trigger: "cli_backfill",
    apiClient,
    supabaseClient,
    seasonYear: opts.seasonYear,
    weekIndex: opts.weekIndex,
    dryRun: opts.dryRun,
    force: true,
  });

  console.log(
    JSON.stringify(
      {
        mode: opts.dryRun ? "dryrun" : "write",
        dynastyId: result.dynastyId,
        seasonNumber: result.seasonNumber,
        seasonYear: result.seasonYear,
        weekIndex: result.weekIndex,
        sourceDataVersion: result.sourceDataVersion,
        status: result.status,
        counts: {
          dynasty_team_roster_analytics: result.rosterRows,
          dynasty_matchup_speed_analytics: result.matchupRows,
          dynasty_team_season_analytics: result.teamSeasonRows,
          dynasty_player_season_analytics: result.playerRows,
        },
        warnings: result.warnings,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("Backfill failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
