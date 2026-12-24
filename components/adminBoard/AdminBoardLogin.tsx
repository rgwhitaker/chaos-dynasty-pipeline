"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ThemeToggle } from "@/components/ThemeToggle";

function CrestIcon() {
  return (
    <svg
      width="42"
      height="42"
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M24 3L41 10V23C41 34.5 33.6 42.3 24 45C14.4 42.3 7 34.5 7 23V10L24 3Z"
        fill="var(--crest-outer)"
        stroke="var(--crest-outer-stroke)"
        strokeWidth="1.2"
      />
      <path
        d="M24 4.6L39.4 11V23C39.4 33.6 32.7 40.8 24 43.4C15.3 40.8 8.6 33.6 8.6 23V11L24 4.6Z"
        fill="var(--crest-fill)"
        stroke="var(--crest-stroke)"
        strokeWidth="1.8"
      />
      <text
        x="24"
        y="29"
        textAnchor="middle"
        fill="var(--crest-text)"
        fontSize="14"
        fontWeight="800"
        fontFamily="var(--font-display), sans-serif"
      >
        CD
      </text>
    </svg>
  );
}

export function AdminBoardLogin() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password.trim() || submitting) return;

    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/api/admin/board/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      if (response.ok) {
        setPassword("");
        router.refresh();
        return;
      }

      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error ?? "Sign in failed");
    } catch {
      setError("Network error while signing in");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col bg-[var(--bg-canvas)] px-4 py-6">
      <div className="mx-auto flex w-full max-w-md justify-end">
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center">
        <div className="cd-card w-full max-w-md p-8">
          <div className="flex items-center gap-3">
            <CrestIcon />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                Chaos Dynasty
              </p>
              <h1 className="brand-wordmark text-2xl font-bold text-[var(--text-primary)]">
                Engineering Board
              </h1>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="admin-board-password"
                className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Password
              </label>
              <input
                id="admin-board-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
                className="mt-1.5 w-full rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
                placeholder="Enter board password"
              />
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-[var(--status-not)]/40 bg-[var(--status-not-bg)] px-3 py-2 text-xs font-medium text-[var(--status-not)]"
              >
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={submitting || !password.trim()}
              className="w-full cursor-pointer rounded-lg bg-[var(--accent-primary)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
