import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { resolveBoardPageAccess } from "@/lib/adminBoard/auth";
import { getAdminBoardRepository } from "@/lib/adminBoard/tasks";
import { DISCORD_SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { AdminBoardClient } from "@/components/adminBoard/AdminBoardClient";

export const dynamic = "force-dynamic";

function BoardNotice({ title, body }: { title: string; body: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4">
      <div className="cd-card w-full max-w-md p-8 text-center">
        <h1 className="font-display text-2xl font-bold tracking-wide text-[var(--text-primary)]">
          {title}
        </h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">{body}</p>
      </div>
    </main>
  );
}

export default async function AdminBoardPage() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(DISCORD_SESSION_COOKIE_NAME)?.value ?? null;
  const access = await resolveBoardPageAccess(sessionCookie);

  if (access.kind === "unavailable") {
    return (
      <BoardNotice
        title="Admin Board Unavailable (configure Discord OAuth)"
        body="Discord sign in and Commissioner role verification are not configured on this environment."
      />
    );
  }

  if (access.kind === "signed_out") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4">
        <div className="cd-card flex w-full max-w-md flex-col items-center gap-4 p-8 text-center">
          <span className="rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            Restricted Board
          </span>
          <h1 className="font-display text-2xl font-bold tracking-wide text-[var(--text-primary)]">
            Engineering Board Sign In
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Sign in with your Discord account to verify your Commissioner role.
          </p>
          <a
            href="/api/auth/discord/login?returnTo=%2Fadmin%2Fboard"
            className="inline-flex items-center rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-primary)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)] transition hover:opacity-90"
          >
            Sign in with Discord
          </a>
        </div>
      </main>
    );
  }

  if (access.kind === "unknown") {
    return (
      <BoardNotice
        title="Could Not Verify Role"
        body="Discord did not respond in time to verify your Commissioner role. Refresh the page and try again."
      />
    );
  }

  if (access.kind === "forbidden") {
    notFound();
  }

  const repo = getAdminBoardRepository();
  const initialTasks = await repo.listTasks();

  return <AdminBoardClient initialTasks={initialTasks} />;
}
