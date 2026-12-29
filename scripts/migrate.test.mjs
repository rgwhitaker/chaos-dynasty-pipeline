import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { migrationArguments, runMigrations } from "./migrate.mjs";

const env = {
  SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
  SUPABASE_ACCESS_TOKEN: "test-token",
};

test("migrations target only the specified hosted project without seeding or vault changes", () => {
  assert.deepEqual(migrationArguments(env, []), [
    "db", "push", "--yes", "--skip-vault", "--remote=abcdefghijklmnopqrst",
  ]);
  assert.deepEqual(migrationArguments(env, ["--dry-run"]).slice(-1), ["--dry-run"]);
  assert.ok(!migrationArguments(env, []).join(" ").includes(env.SUPABASE_ACCESS_TOKEN));
});

test("a failed or interrupted CLI blocks deployment", () => {
  let invocation;
  const status = runMigrations(env, [], (...args) => {
    invocation = args;
    return { status: 17 };
  });
  assert.equal(status, 17);
  assert.equal(invocation[2].env.SUPABASE_ACCESS_TOKEN, env.SUPABASE_ACCESS_TOKEN);
  assert.ok(!invocation[1].join(" ").includes(env.SUPABASE_ACCESS_TOKEN));
  assert.throws(() => runMigrations(env, [], () => ({ status: null, signal: "SIGTERM" })), /SIGTERM/);
  assert.throws(() => runMigrations(env, [], () => ({ error: new Error("not installed") })), /not installed/);
});

test("missing credentials, malformed targets, and unsupported options fail closed", () => {
  assert.throws(() => migrationArguments({}, []), /SUPABASE_PROJECT_REF/);
  assert.throws(() => migrationArguments({ ...env, SUPABASE_PROJECT_REF: "staging" }, []), /project reference/);
  assert.throws(() => migrationArguments({ ...env, SUPABASE_ACCESS_TOKEN: "" }, []), /SUPABASE_ACCESS_TOKEN/);
  assert.throws(() => migrationArguments(env, ["--include-seed"]), /only supported argument/);
  const result = spawnSync(process.execPath, ["scripts/migrate.mjs"], {
    env: { ...process.env, SUPABASE_PROJECT_REF: "", SUPABASE_ACCESS_TOKEN: "" },
    encoding: "utf8",
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SUPABASE_PROJECT_REF/);
});

test("connection failure allows deployment only when the API confirms every migration is applied", async (t) => {
  const { runMigrationsWithVerification } = await import("./migrate.mjs");
  const { readdirSync } = await import("node:fs");
  t.mock.method(process.stderr, "write", () => true);
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const versions = readdirSync("supabase/migrations").filter((n) => n.endsWith(".sql")).map((n) => ({ version: n.split("_")[0] }));
  const fail = () => ({ status: 1, stdout: "", stderr: "IPv6 is not supported on your current network" });
  const api = (rows) => async () => new Response(JSON.stringify(rows), { status: 200 });
  assert.equal(await runMigrationsWithVerification(env, [], fail, api(versions)), 0);
  assert.equal(await runMigrationsWithVerification(env, [], fail, api(versions.slice(1))), 1);
  await assert.rejects(runMigrationsWithVerification(env, [], fail, async () => new Response("", { status: 500 })));
  let called = false;
  assert.equal(await runMigrationsWithVerification(env, [], () => ({ status: 4, stderr: "SQL error" }), async () => { called = true; }), 4);
  assert.equal(called, false);
});
