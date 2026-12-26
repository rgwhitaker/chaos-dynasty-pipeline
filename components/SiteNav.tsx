"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavAuthControl } from "./NavAuthControl";
import { ThemeToggle } from "./ThemeToggle";

const NAV_LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/standings", label: "Standings & Elo" },
  { href: "/compare", label: "Compare" },
  { href: "/schedule", label: "Schedule" },
  { href: "/watch", label: "Watch" },
  { href: "/game-of-the-week", label: "Game of the Week" },
  { href: "/rosters", label: "Rosters" },
  { href: "/recruiting", label: "Recruiting" },
  { href: "/recruiting-battles", label: "Recruiting Battles" },
  { href: "/portal-scout", label: "Portal Scout" },
  { href: "/rumor-mill", label: "Rumor Mill" },
  { href: "/records", label: "Record Book" },
  { href: "/coaches", label: "Coaches" },
  { href: "/hall-of-fame", label: "Hall of Fame" },
  { href: "/rivalries", label: "Rivalries" },
  { href: "/history", label: "History" },
  { href: "/newsletter", label: "Daily Drive" },
  { href: "/blitz-room", label: "Blitz Room" },
  { href: "/sportsbook", label: "Sportsbook" },
  { href: "/pickem", label: "Pick'em" },
  { href: "/coaches-poll", label: "Coaches Poll" },
  { href: "/survivor", label: "Survivor" },
] as const;

export interface SiteNavProps {
  weekLabel?: string;
  syncKind?: "Light" | "Weekly";
}

export function SiteNav({ weekLabel, syncKind = "Light" }: SiteNavProps) {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-main)] bg-[var(--bg-nav)]/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-8">
        <div className="flex items-center gap-5">
          <Link href="/" className="flex items-center gap-2.5">
            <svg
              width="38"
              height="38"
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
              <path
                d="M24 8L36 12.9V22.8C36 31.4 30.7 37.4 24 39.7C17.3 37.4 12 31.4 12 22.8V12.9L24 8Z"
                fill="var(--crest-inner)"
                stroke="#38BDF8"
                strokeOpacity="0.45"
                strokeWidth="1"
              />
              <text
                x="24"
                y="29.5"
                textAnchor="middle"
                fontFamily="var(--font-display), Barlow Condensed, sans-serif"
                fontWeight="900"
                fontSize="21"
                fill="var(--crest-text)"
              >
                C
              </text>
              <line
                x1="18"
                y1="34"
                x2="30"
                y2="34"
                stroke="#38BDF8"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <div className="leading-none">
              <div className="brand-wordmark text-[20px] font-black text-[var(--text-primary)]">
                Chaos Dynasty
              </div>
              <div className="mt-0.5 text-[9.5px] font-bold uppercase tracking-[0.16em] text-[var(--accent-secondary)]">
                CFB 27 Companion
              </div>
            </div>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-0.5 lg:flex">
            {NAV_LINKS.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-2 text-[13.5px] transition ${
                    active
                      ? "bg-[var(--accent-tint)] font-bold text-[var(--accent-primary)] shadow-[inset_0_-2px_0_var(--accent-primary)]"
                      : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {weekLabel ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-1 text-[11.5px] font-bold text-[var(--accent-primary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-ready)]" />
              {weekLabel}
            </span>
          ) : null}
          <span className="hidden rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--text-secondary)] sm:inline-flex">
            Sync: {syncKind}
          </span>
          <NavAuthControl />
          <ThemeToggle />
        </div>
      </div>

      <nav
        aria-label="Mobile"
        className="flex items-center gap-1 overflow-x-auto border-t border-[var(--border-main)] px-4 py-1.5 lg:hidden"
      >
        {NAV_LINKS.map((item) => {
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs transition ${
                active
                  ? "bg-[var(--accent-tint)] font-bold text-[var(--accent-primary)]"
                  : "font-medium text-[var(--text-secondary)]"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
