import { spawnSync } from "node:child_process";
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

function main() {
  try {
    process.exitCode = runMigrations(process.env, process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
