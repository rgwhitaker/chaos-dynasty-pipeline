"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { TeamMedallion } from "./TeamMedallion";
import {
  resetViewerCoachCache,
  useViewerCoach,
} from "./ViewerCoachProvider";

export function NavAuthControl() {
  const viewer = useViewerCoach();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  if (!viewer.configured) {
    return null;
  }

  if (!viewer.signedIn) {
    const returnTo = encodeURIComponent(pathname || "/");
    return (
      <a
        href={`/api/auth/discord/login?returnTo=${returnTo}`}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-1.5 text-[11.5px] font-bold text-[var(--accent-primary)] transition hover:opacity-90"
      >
        Sign in with Discord
      </a>
    );
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/discord/logout", {
        method: "POST",
        credentials: "same-origin",
      });
      resetViewerCoachCache(true);
      setMenuOpen(false);
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((prev) => !prev)}
        className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2 py-1 text-left transition hover:border-[var(--accent-stroke)]"
      >
        {viewer.logoSlug && viewer.teamName ? (
          <TeamMedallion slug={viewer.logoSlug} teamName={viewer.teamName} size={24} />
        ) : (
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent-tint)] text-[10px] font-extrabold text-[var(--accent-primary)]">
            {(viewer.displayName ?? "U").slice(0, 2).toUpperCase()}
          </span>
        )}
        <span className="max-w-[110px] truncate text-[12px] font-bold text-[var(--text-primary)]">
          {viewer.displayName ?? "Coach"}
        </span>
        <span aria-hidden="true" className="text-[10px] text-[var(--text-muted)]">
          ▾
        </span>
      </button>

      {menuOpen ? (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-1.5 w-48 rounded-xl border border-[var(--border-main)] bg-[var(--bg-surface)] p-1.5 shadow-lg"
        >
          {viewer.teamSlug ? (
            <>
              <Link
                role="menuitem"
                href={`/teams/${viewer.teamSlug}`}
                onClick={() => setMenuOpen(false)}
                className="block rounded-lg px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-elevated)]"
              >
                My Team
              </Link>
              <Link
                role="menuitem"
                href="/depth-chart"
                onClick={() => setMenuOpen(false)}
                className="block rounded-lg px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-elevated)]"
              >
                My Depth Chart
              </Link>
            </>
          ) : null}

          {viewer.isCommissioner ? (
            <Link
              role="menuitem"
              href="/commissioner"
              onClick={() => setMenuOpen(false)}
              className="block rounded-lg px-3 py-2 text-xs font-semibold text-[var(--accent-primary)] transition hover:bg-[var(--accent-tint)]"
            >
              Commissioner
            </Link>
          ) : null}

          <button
            type="button"
            role="menuitem"
            disabled={signingOut}
            onClick={handleSignOut}
            className="block w-full rounded-lg px-3 py-2 text-left text-xs font-semibold text-[var(--text-secondary)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            {signingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
