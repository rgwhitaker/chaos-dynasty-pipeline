import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

export function migrationArguments(env, args) {
  const projectRef = env.SUPABASE_PROJECT_REF?.trim();
  if (!projectRef || !/^[a-z]{20}$/.test(projectRef)) {
    throw new Error("SUPABASE_PROJECT_REF must be the 20-letter Supabase project reference.");
  }
  if (!env.SUPABASE_ACCESS_TOKEN?.trim()) {
    throw new Error("SUPABASE_ACCESS_TOKEN is required to run migrations.");
  }
  if (args.some((arg) => arg !== "--dry-run") || args.length > 1) {
    throw new Error("The only supported argument is --dry-run.");
  }
  return ["db", "push", "--yes", "--skip-vault", `--remote=${projectRef}`, ...args];
}

export function runMigrations(env, input, run = spawnSync) {
  const args = migrationArguments(env, input);
  const require = createRequire(import.meta.url);
  const cli = require.resolve("supabase/dist/supabase.js");
  const result = run(process.execPath, [cli, ...args], { stdio: "inherit", env });
  if (result.error) {
    throw new Error(`Could not start the Supabase CLI: ${result.error.message}`);
  }
  if (result.status === null) {
    throw new Error(`Supabase CLI terminated without an exit code${result.signal ? ` (${result.signal})` : ""}.`);
  }
  return result.status;
}

export async function allMigrationsApplied(env, fetchImpl = fetch, migrationDir = path.resolve("supabase/migrations")) {
  migrationArguments(env, []);
  const projectRef = env.SUPABASE_PROJECT_REF.trim();
  const local = readdirSync(migrationDir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => name.split("_")[0])
    .sort();
  if (local.length === 0 || local.some((version) => !/^[0-9]+$/.test(version))) {
    throw new Error("Could not determine the local migration list.");
  }
  const response = await fetchImpl(
    "https://api.supabase.com/v1/projects/" + projectRef + "/database/query",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.SUPABASE_ACCESS_TOKEN.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "select version from supabase_migrations.schema_migrations order by version" }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok) {
    throw new Error("Could not verify applied migrations: HTTP " + response.status);
  }
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("Unexpected migration history response.");
  const remote = rows.map((row) => String(row.version)).sort();
  return local.length === remote.length && local.every((version, i) => version === remote[i]);
}

export async function runMigrationsWithVerification(env, args, run = spawnSync, fetchImpl = fetch, migrationDir) {
  const argv = migrationArguments(env, args);
  const require = createRequire(import.meta.url);
  const cli = require.resolve("supabase/dist/supabase.js");
  const result = run(process.execPath, [cli, ...argv], {
    env,
    stdio: ["inherit", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw new Error("Could not start the Supabase CLI: " + result.error.message);
  if (result.status === null || result.status === undefined) {
    throw new Error("Supabase CLI terminated without an exit code.");
  }
  if (result.status === 0) return 0;
  const output = String(result.stdout ?? "") + String(result.stderr ?? "");
  if (!output.includes("IPv6 is not supported on your current network")) return result.status;

  if (await allMigrationsApplied(env, fetchImpl, migrationDir)) {
    console.log("Verified through the Supabase API that all migrations are already applied. Continuing deployment.");
    return 0;
  }
  console.error("Migration history differs from the local migrations. Deployment remains blocked.");
  return result.status;
}

async function main() {
  try {
    process.exitCode = await runMigrationsWithVerification(process.env, process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
