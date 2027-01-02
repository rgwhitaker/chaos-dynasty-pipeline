import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

let PGlite;
try {
  ({ PGlite } = await import("/tmp/pglite/node_modules/@electric-sql/pglite/dist/index.js"));
} catch {
  PGlite = null;
}

const migration = readFileSync(new URL("../../supabase/migrations/20270102000042_ai_usage_tracking_and_funds.sql", import.meta.url), "utf8");
const schema = readFileSync(new URL("../../supabase/schema.sql", import.meta.url), "utf8");
/* Synthetic fixture. The production seed is kept outside the repository. */
const seed = `
insert into public.project_fund_ledger
  (entry_date, entry_kind, contributor_type, contributor_name, category, amount_usd, source_key)
values
  ('2026-12-23', 'contribution', 'donor', 'Donor A', null, 70.00, 'test:a'),
  ('2026-12-23', 'contribution', 'donor', 'Donor B', null, 80.00, 'test:b'),
  ('2026-12-23', 'expense', null, null, 'Dynasty API', 12.00, 'recurring:dynasty_api:2026-12'),
  ('2026-12-27', 'expense', null, null, 'Other', 25.00, 'test:expense'),
  ('2026-12-29', 'contribution', 'owner', 'Owner', null, 60.00, 'test:owner'),
  ('2026-12-09', 'contribution', 'owner', 'Owner', null, 32.26, 'recurring:grok_premium:2026-12')
on conflict (source_key) do nothing;
`;

test("migration 000042 is mirrored byte for byte at the end of schema.sql", () => {
  assert.ok(schema.endsWith(migration));
});

test("fund seed totals and monthly report rules", { skip: !PGlite }, async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.ai_usage_ledger (
      id uuid primary key default gen_random_uuid(),
      dynasty_id text not null default 'default',
      feature text not null,
      discord_user_id text,
      model text not null,
      prompt_tokens integer not null default 0,
      completion_tokens integer not null default 0,
      estimated_cost_usd numeric(10, 6) not null default 0,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    insert into public.ai_usage_ledger (feature, model, prompt_tokens, completion_tokens, estimated_cost_usd, created_at)
    values
      ('portal_scout', 'grok-4.3', 1000000, 1000000, 0, '2027-01-15 12:00:00+00'),
      ('portal_scout', 'grok-4.3', 0, 0, 0, '2027-01-16 12:00:00+00'),
      ('portal_scout', 'grok-4.3', 0, 0, 0, '2027-01-17 12:00:00+00');
  `);
  await db.exec(migration);
  const backfill = await db.query(`select estimated_cost_usd, kind, counts_toward_cap, cached_tokens, reasoning_tokens from ai_usage_ledger order by created_at`);
  assert.equal(Number(backfill.rows[0].estimated_cost_usd), 3.75);
  assert.equal(backfill.rows[0].kind, "legacy");
  assert.equal(backfill.rows[0].counts_toward_cap, true);
  assert.equal(backfill.rows[0].cached_tokens, null);

  await db.exec(seed);
  await db.exec(seed);
  const totals = await db.query(`
    select
      coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'donor'), 0) as donors,
      coalesce(sum(amount_usd) filter (where entry_kind = 'expense'), 0) as spend,
      coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'owner'), 0) as owner
    from project_fund_ledger
  `);
  assert.equal(Number(totals.rows[0].donors), 150);
  assert.equal(Number(totals.rows[0].spend), 37);
  assert.equal(Number(totals.rows[0].owner), 92.26);
  assert.equal(Number(totals.rows[0].donors) - Number(totals.rows[0].spend), 113);

  const dec = await db.query(`select public.project_fund_monthly('2026-12') as report`);
  const report = dec.rows[0].report;
  assert.equal(Number(report.donor_funds.total_usd), 150);
  assert.equal(Number(report.manual_expenses_usd), 37);
  assert.equal(Number(report.donor_balance_before_tracked_ai_usd), 113);
  assert.equal(Number(report.owner_out_of_pocket_usd), 92.26);
  assert.deepEqual(report.donor_funds.donor_names, ["Donor A", "Donor B"]);
  assert.equal(JSON.stringify(report).includes("amount"), false);

  await db.exec(`
    insert into ai_usage_ledger (feature, model, prompt_tokens, completion_tokens, estimated_cost_usd, kind, provider, created_at)
    values
      ('blitz_tts', 'xai-tts', 0, 0, 1.5, 'tts', 'xai', '2026-12-31 12:00:00+00'),
      ('blitz_tts', 'xai-tts', 0, 0, 2.5, 'tts', 'xai', '2027-01-01 05:30:00+00'),
      ('discord_chat', 'grok-4.3', 1, 1, 0.1, 'text', 'xai', '2027-03-14 04:30:00+00'),
      ('discord_chat', 'grok-4.3', 1, 1, 0.2, 'text', 'xai', '2027-03-14 05:30:00+00'),
      ('discord_chat', 'grok-4.3', 1, 1, 0.3, 'text', 'xai', '2027-11-07 04:30:00+00'),
      ('discord_chat', 'grok-4.3', 1, 1, 0.4, 'text', 'xai', '2027-11-07 05:30:00+00');
  `);
  const jan = await db.query(`select public.ai_usage_monthly('2027-01') as report`);
  assert.equal(Number(jan.rows[0].report.voice.cost_usd), 2.5);
  assert.equal(Number(jan.rows[0].report.total.cost_usd), 6.25);
  const march = await db.query(`select public.ai_usage_monthly('2027-03') as report`);
  assert.equal(Number(march.rows[0].report.total.calls), 2);
  const nov = await db.query(`select public.ai_usage_monthly('2027-11') as report`);
  assert.equal(Number(nov.rows[0].report.total.calls), 2);
  const empty = await db.query(`select public.ai_usage_monthly('2027-02') as report`);
  assert.equal(Number(empty.rows[0].report.total.calls), 0);
  assert.equal(Number(empty.rows[0].report.total.cost_usd), 0);

  await assert.rejects(() => db.exec(`insert into project_fund_ledger (entry_date, entry_kind, amount_usd) values ('2027-01-01', 'contribution', 1)`));
  await db.exec(`set role anon`);
  await assert.rejects(() => db.query(`select * from project_fund_ledger`));
  await assert.rejects(() => db.query(`select public.project_fund_monthly('2026-12')`));
  await db.exec(`reset role`);
  await db.close();
});

test("recurring fund rows are booked once, only on or after the New York due date", { skip: !PGlite }, async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.ai_usage_ledger (
        id uuid primary key default gen_random_uuid(),
        dynasty_id text not null default 'default',
        feature text not null,
        discord_user_id text,
        model text not null,
        prompt_tokens integer not null default 0,
        completion_tokens integer not null default 0,
        estimated_cost_usd numeric(10, 6) not null default 0,
        metadata jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now()
      );
    `);
    await db.exec(migration);

    /* Freeze only this test copy of the report function at chosen instants. */
    const start = migration.indexOf("create or replace function public.project_fund_monthly");
    const end = migration.indexOf("end $fn$;", start) + "end $fn$;".length;
    assert.ok(start >= 0 && end > start);
    const fn = migration.slice(start, end);
    assert.ok(fn.includes("due <= (now() at time zone 'America/New_York')::date"));
    await db.exec(`
      create function public.test_fund_now() returns timestamptz language sql stable
      as $clock$ select current_setting('test.fund_now')::timestamptz $clock$;
    `);
    await db.exec(fn.replaceAll("now()", "public.test_fund_now()"));
    await db.exec(`
      update public.project_fund_recurring set active = false;
      insert into public.project_fund_recurring
        (name, entry_kind, contributor_type, category, amount_usd, day_of_month, start_date, end_date, active)
      values ('test_charge', 'expense', null, 'Test', 7.00, 20, '2026-12-20', null, true);
    `);

    const run = async (instant) => {
      await db.query("select set_config('test.fund_now', $1, false)", [instant]);
      await db.query("select public.project_fund_monthly('2026-12')");
      const result = await db.query("select source_key from public.project_fund_ledger order by source_key");
      return result.rows.map((row) => row.source_key);
    };
    assert.deepEqual(await run("2026-12-15T17:00:00Z"), []);
    /* 23:30 on Dec 19 in New York, although already Dec 20 in UTC. */
    assert.deepEqual(await run("2026-12-20T04:30:00Z"), []);
    assert.deepEqual(await run("2026-12-20T05:00:00Z"), ["recurring:test_charge:2026-12"]);
    assert.deepEqual(await run("2026-12-20T17:00:00Z"), ["recurring:test_charge:2026-12"]);
    await db.exec("delete from public.project_fund_ledger");
    assert.deepEqual(await run("2026-12-25T17:00:00Z"), ["recurring:test_charge:2026-12"]);
    assert.deepEqual(await run("2026-12-26T17:00:00Z"), ["recurring:test_charge:2026-12"]);

    /* The installed function itself also leaves a future month unbooked. */
    await db.exec(fn);
    await db.query("select public.project_fund_monthly('2099-12')");
    const future = await db.query("select count(*)::int as n from public.project_fund_ledger where entry_date > (now() at time zone 'America/New_York')::date");
    assert.equal(future.rows[0].n, 0);
  } finally {
    await db.close();
  }
});
