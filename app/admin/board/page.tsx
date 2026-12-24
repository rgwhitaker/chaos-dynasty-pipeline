import { cookies } from "next/headers";
import {
  ADMIN_BOARD_COOKIE_NAME,
  getBoardEnvConfig,
  verifySessionToken,
} from "@/lib/adminBoard/auth";
import { getAdminBoardRepository } from "@/lib/adminBoard/tasks";
import { AdminBoardClient } from "@/components/adminBoard/AdminBoardClient";
import { AdminBoardLogin } from "@/components/adminBoard/AdminBoardLogin";

export const dynamic = "force-dynamic";

export default async function AdminBoardPage() {
  const config = getBoardEnvConfig();
  if (!config) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4">
        <div className="cd-card w-full max-w-md p-8 text-center">
          <h1 className="font-display text-2xl font-bold tracking-wide text-[var(--text-primary)]">
            Board unavailable
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            This board is not configured in this environment.
          </p>
        </div>
      </main>
    );
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_BOARD_COOKIE_NAME)?.value ?? null;
  const authenticated = verifySessionToken(token, config.sessionSecret);

  if (!authenticated) {
    return <AdminBoardLogin />;
  }

  const repo = getAdminBoardRepository();
  const initialTasks = await repo.listTasks();

  return <AdminBoardClient initialTasks={initialTasks} />;
}
