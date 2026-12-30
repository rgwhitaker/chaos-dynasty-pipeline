import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { CommissionerCoachesPollPanel } from "@/components/CommissionerCoachesPollPanel";
import { CommissionerConsole } from "@/components/CommissionerConsole";
import { CommissionerGameOfTheWeekPanel } from "@/components/CommissionerGameOfTheWeekPanel";
import { CommissionerRivalriesPanel } from "@/components/CommissionerRivalriesPanel";
import { CommissionerPvpSchedulePanel } from "@/components/CommissionerPvpSchedulePanel";
import { CommissionerHallOfFamePanel } from "@/components/CommissionerHallOfFamePanel";
import { SiteNav } from "@/components/SiteNav";
import { isCommissionerChecksConfigured } from "@/lib/auth/discordOAuth";
import { hasCommissionerRoleStrict, lookupGuildMember } from "@/lib/auth/guildMember";
import { DISCORD_SESSION_COOKIE_NAME, verifySessionCookie } from "@/lib/auth/session";
import { loadCommissionerConsoleState } from "@/lib/commissioner/console";
import { loadCommissionerSyncSnapshot } from "@/lib/commissioner/freshRead";
import { loadNavMeta } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export default async function CommissionerPage() {
  const nav = await loadNavMeta();
  if (!isCommissionerChecksConfigured()) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
        <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-16 sm:px-8">
          <section className="cd-card p-6 text-center">
            <h1 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Commissioner Controls Unavailable
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Discord authentication and commissioner role verification are not configured on this
              environment.
            </p>
          </section>
      </main>
      </div>
    );
  }

  const cookieStore = await cookies();
  const raw = cookieStore.get(DISCORD_SESSION_COOKIE_NAME)?.value;
  const session = verifySessionCookie(raw, process.env.DISCORD_SESSION_SECRET);

  if (!session) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
        <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-16 sm:px-8">
          <section className="cd-card flex flex-col items-center gap-4 p-8 text-center">
            <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
              Restricted Console
            </span>
            <h1 className="font-display text-3xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Commissioner Sign In
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Sign in with your Discord account to verify your Commissioner role.
            </p>
            <a
              href="/api/auth/discord/login?returnTo=%2Fcommissioner"
              className="inline-flex items-center rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)] transition hover:opacity-90"
            >
              Sign in with Discord
            </a>
          </section>
        </main>
      </div>
    );
  }

  const liveLookup = await lookupGuildMember(session.uid, { live: true });
  if (liveLookup.status === "unknown") {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
        <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-16 sm:px-8">
          <section className="cd-card p-6 text-center">
            <h1 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Could Not Verify Role
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Discord did not respond in time to verify your Commissioner role. Refresh the page and
              try again.
            </p>
          </section>
        </main>
      </div>
    );
  }

  if (!hasCommissionerRoleStrict(liveLookup)) {
    notFound();
  }

  const [initialState, initialSync] = await Promise.all([
    loadCommissionerConsoleState(),
    loadCommissionerSyncSnapshot(),
  ]);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-8">
        <div>
          <div className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent-primary)]">
            Commissioner Web Console · Strictly Role Gated
          </div>
          <h1 className="font-display mt-1 text-4xl font-black uppercase leading-none tracking-wide text-[var(--text-primary)]">
            Commissioner Controls
          </h1>
        </div>

        <CommissionerConsole initialState={initialState} initialSync={initialSync} />

        <CommissionerGameOfTheWeekPanel />

        <CommissionerHallOfFamePanel />

        <CommissionerCoachesPollPanel />

        <CommissionerRivalriesPanel />
        <CommissionerPvpSchedulePanel />
      </main>
    </div>
  );
}
