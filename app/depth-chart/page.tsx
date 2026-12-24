import type { Metadata } from "next";
import { cookies } from "next/headers";
import { SiteNav } from "@/components/SiteNav";
import { DepthChartClient } from "@/components/depthChart/DepthChartClient";
import { isDiscordLoginConfigured } from "@/lib/auth/discordOAuth";
import { hasCommissionerRoleStrict, lookupGuildMember } from "@/lib/auth/guildMember";
import { DISCORD_SESSION_COOKIE_NAME, verifySessionCookie } from "@/lib/auth/session";
import { resolveViewerCoach } from "@/lib/auth/webSession";
import { loadNavMeta } from "@/lib/website/dashboardData";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "My Depth Chart",
  robots: {
    index: false,
    follow: false,
  },
};

export interface DepthChartPageProps {
  searchParams?: Promise<{ team?: string | string[] }>;
}

export default async function DepthChartPage({ searchParams }: DepthChartPageProps) {
  const nav = await loadNavMeta();
  if (!isDiscordLoginConfigured()) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
        <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-16 sm:px-8">
          <section className="cd-card p-6 text-center">
            <h1 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              Depth Chart Unavailable
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Discord login is not configured on this server.
            </p>
          </section>
        </main>
      </div>
    );
  }

  const cookieStore = await cookies();
  const rawSession = cookieStore.get(DISCORD_SESSION_COOKIE_NAME)?.value;
  const session = verifySessionCookie(rawSession, process.env.DISCORD_SESSION_SECRET);

  if (!session) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
        <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-16 sm:px-8">
          <section className="cd-card p-6 text-center">
            <h1 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              My Depth Chart
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Sign in with Discord to manage your depth chart.
            </p>
            <a
              href="/api/auth/discord/login?returnTo=%2Fdepth-chart"
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-5 py-2.5 text-sm font-extrabold text-[var(--accent-primary)] transition hover:opacity-90"
            >
              Sign in with Discord
            </a>
          </section>
        </main>
      </div>
    );
  }

  const resolvedParams = searchParams ? await searchParams : {};
  const rawTeam = Array.isArray(resolvedParams.team) ? resolvedParams.team[0] : resolvedParams.team;
  const requestedTeamKey =
    rawTeam && /^\d+$/.test(rawTeam.trim()) ? Number.parseInt(rawTeam.trim(), 10) : null;

  const viewer = await resolveViewerCoach(session.uid);

  let previewTeamKey: number | null = null;
  if (requestedTeamKey !== null && requestedTeamKey !== viewer.teamKey) {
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
                Discord did not respond in time to verify your Commissioner role. Refresh and try again.
              </p>
            </section>
          </main>
        </div>
      );
    }
    if (!hasCommissionerRoleStrict(liveLookup)) {
      return (
        <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
          <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
          <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-16 sm:px-8">
            <section className="cd-card p-6 text-center">
              <h1 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
                Access Denied
              </h1>
              <p className="mt-2 text-sm text-[var(--text-secondary)]">
                Commissioner role is required to view another team&apos;s depth chart.
              </p>
            </section>
          </main>
        </div>
      );
    }
    previewTeamKey = requestedTeamKey;
  } else if (viewer.teamKey === null) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
        <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-16 sm:px-8">
          <section className="cd-card p-6 text-center">
            <h1 className="font-display text-2xl font-black uppercase tracking-wide text-[var(--text-primary)]">
              My Depth Chart
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Your Discord account is not linked to a coach in this dynasty.
            </p>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SiteNav weekLabel={nav.weekLabel} syncKind={nav.syncKind} />
      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-8">
        <DepthChartClient previewTeamKey={previewTeamKey} />
      </main>
    </div>
  );
}
