import { SupabaseEgressUsage } from "@/components/SupabaseEgressUsage";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { resolveBoardPageAccess } from "@/lib/adminBoard/auth";
import { DISCORD_SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

type DailyRow = {
  usage_date: string;
  feature: string;
  calls: number;
  tokens: number;
  characters: number;
  cost_usd: number;
};

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4">
      <div className="cd-card w-full max-w-md p-8 text-center">
        <h1 className="font-display text-2xl font-bold tracking-wide text-[var(--text-primary)]">{title}</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">{body}</p>
      </div>
    </main>
  );
}

function newYorkDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export default async function AiUsageAdminPage() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(DISCORD_SESSION_COOKIE_NAME)?.value ?? null;
  const access = await resolveBoardPageAccess(sessionCookie);

  if (access.kind === "unavailable") {
    return (
      <Notice
        title="AI Usage Unavailable"
        body="Discord sign in and Commissioner role verification are not configured on this environment."
      />
    );
  }
  if (access.kind === "signed_out") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4">
        <div className="cd-card flex w-full max-w-md flex-col items-center gap-4 p-8 text-center">
          <h1 className="font-display text-2xl font-bold tracking-wide text-[var(--text-primary)]">AI Usage Sign In</h1>
          <p className="text-sm text-[var(--text-secondary)]">Sign in with your Discord account to verify your Commissioner role.</p>
          <a
            href="/api/auth/discord/login?returnTo=%2Fadmin%2Fai-usage"
            className="inline-flex items-center rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]"
          >
            Sign in with Discord
          </a>
        </div>
      </main>
    );
  }
  if (access.kind === "unknown") {
    return <Notice title="Could Not Verify Role" body="Discord did not respond in time to verify your Commissioner role. Refresh the page and try again." />;
  }
  if (access.kind !== "allowed") {
    notFound();
  }

  const today = newYorkDate(new Date());
  const start = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000);
  const startDate = newYorkDate(start);
  const monthStart = today.slice(0, 8) + "01";

  const client = getSupabaseServiceClient();
  const { data, error } = await client
    .from("ai_usage_daily")
    .select("usage_date, feature, calls, tokens, characters, cost_usd")
    .gte("usage_date", startDate < monthStart ? startDate : monthStart)
    .order("usage_date", { ascending: true });
  if (error) {
    return <Notice title="AI Usage Unavailable" body="The usage view could not be loaded." />;
  }

  const rows = (data ?? []) as DailyRow[];
  const chartRows = rows.filter((row) => row.usage_date >= startDate);
  const monthRows = rows.filter((row) => row.usage_date >= monthStart && row.usage_date <= today);

  const byFeature = new Map<string, number>();
  for (const row of chartRows) {
    byFeature.set(row.feature, (byFeature.get(row.feature) ?? 0) + Number(row.cost_usd));
  }
  const chart = [...byFeature.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const maxCost = Math.max(0.000001, ...chart.map(([, cost]) => cost));

  const monthByFeature = new Map<string, { calls: number; tokens: number; characters: number; cost: number }>();
  for (const row of monthRows) {
    const current = monthByFeature.get(row.feature) ?? { calls: 0, tokens: 0, characters: 0, cost: 0 };
    current.calls += Number(row.calls);
    current.tokens += Number(row.tokens);
    current.characters += Number(row.characters);
    current.cost += Number(row.cost_usd);
    monthByFeature.set(row.feature, current);
  }
  const table = [...monthByFeature.entries()].sort((a, b) => b[1].cost - a[1].cost || a[0].localeCompare(b[0]));

  return (
    <main className="mx-auto min-h-screen max-w-5xl bg-[var(--bg-canvas)] px-4 py-8 text-[var(--text-primary)]">
      <h1 className="font-display text-3xl font-bold tracking-wide">AI Usage</h1>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">Commissioner view of tracked AI and voice cost. Dates are America/New_York.</p>

      <section className="cd-card mt-6 p-6">
        <h2 className="font-display text-xl font-bold">Last 30 days by feature</h2>
        <ul className="mt-4 space-y-3">
          {chart.length === 0 ? <li className="text-sm text-[var(--text-secondary)]">No usage in the last 30 days.</li> : null}
          {chart.map(([feature, cost]) => (
            <li key={feature}>
              <div className="flex justify-between text-sm">
                <span>{feature}</span>
                <span>${cost.toFixed(4)}</span>
              </div>
              <div className="mt-1 h-3 rounded bg-[var(--bg-muted)]">
                <div
                  className="h-3 rounded bg-[var(--accent-primary)]"
                  style={{ width: `${Math.max(2, (cost / maxCost) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="cd-card mt-6 overflow-x-auto p-6">
        <h2 className="font-display text-xl font-bold">Month to date</h2>
        <table className="mt-4 w-full text-left text-sm">
          <thead>
            <tr className="text-[var(--text-secondary)]">
              <th className="py-2">Feature</th>
              <th className="py-2">Calls</th>
              <th className="py-2">Tokens</th>
              <th className="py-2">Characters</th>
              <th className="py-2">Cost</th>
            </tr>
          </thead>
          <tbody>
            {table.length === 0 ? (
              <tr>
                <td className="py-2" colSpan={5}>No usage this month.</td>
              </tr>
            ) : null}
            {table.map(([feature, totals]) => (
              <tr key={feature} className="border-t border-[var(--border-subtle)]">
                <td className="py-2">{feature}</td>
                <td className="py-2">{totals.calls}</td>
                <td className="py-2">{totals.tokens}</td>
                <td className="py-2">{totals.characters}</td>
                <td className="py-2">${totals.cost.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <SupabaseEgressUsage />
    </main>
  );
}
