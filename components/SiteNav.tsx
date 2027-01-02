"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MobileNav } from "./MobileNav";
import { NavAuthControl } from "./NavAuthControl";
import { ThemeToggle } from "./ThemeToggle";
import { useViewerCoach } from "./ViewerCoachProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import {
  getVisibleNavGroups,
  isNavGroupActive,
  isNavItemCurrent,
  NAV_FOCUS,
  navHighlight,
  resolveNavHref,
} from "@/lib/website/navConfig";

export interface SiteNavProps {
  weekLabel?: string;
  syncKind?: "Light" | "Weekly";
}

export function SiteNav({ weekLabel, syncKind = "Light" }: SiteNavProps) {
  const pathname = usePathname();
  const viewer = useViewerCoach();
  const groups = getVisibleNavGroups(viewer);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const focusLast = useRef<string | null>(null);
  const skipFocusReturn = useRef(false);
  const openMenuRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    openMenuRef.current = openMenu;
  }, [openMenu]);

  useEffect(() => {
    setOpenMenu(null);
  }, [pathname]);

  useEffect(() => {
    const close = () => setOpenMenu(null);
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, []);

  useEffect(() => {
    if (!openMenu || focusLast.current !== openMenu) return;
    const frame = requestAnimationFrame(() => {
      const items = document.querySelectorAll<HTMLElement>(
        "#desktop-nav-" + openMenu + " [role='menuitem']",
      );
      items[items.length - 1]?.focus();
      focusLast.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [openMenu]);

  return (
    <header data-site-header-navigation="" className="sticky top-0 z-40 border-b border-[var(--border-main)] bg-[var(--bg-nav)]/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-8 lg:flex-nowrap lg:px-3 xl:px-8">
        <div className="flex w-full items-center justify-between gap-3 lg:w-auto lg:shrink-0 lg:gap-2 lg:justify-start xl:gap-5">
          <Link href="/" aria-label="Chaos Dynasty, CFB 27 Companion" onClick={() => setOpenMenu(null)} className={"flex items-center gap-2.5 lg:gap-1.5 xl:gap-2.5 rounded-lg " + NAV_FOCUS}>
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
                stroke="var(--accent-secondary)"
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
                stroke="var(--accent-secondary)"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <div className="sr-only whitespace-nowrap leading-none sm:not-sr-only sm:block">
              <div className="brand-wordmark text-[20px] lg:text-[17px] xl:text-[20px] font-black text-[var(--text-primary)]">
                Chaos Dynasty
              </div>
              <div className="mt-0.5 text-[9.5px] font-bold uppercase tracking-[0.16em] text-[var(--accent-secondary)]">
                CFB 27 Companion
              </div>
            </div>
          </Link>

          <nav aria-label="Primary" className="hidden flex-nowrap items-center gap-0.5 lg:flex">
            {groups.map((group) => {
              const active = isNavGroupActive(group, pathname);
              if (group.id === "dashboard") {
                const item = group.items[0];
                return (
                  <Link
                    key={group.id}
                    href="/"
                    onClick={() => setOpenMenu(null)}
                    aria-current={isNavItemCurrent(item, pathname, viewer) ? "page" : undefined}
                    className={"whitespace-nowrap rounded-lg px-2.5 py-2 text-[13.5px] lg:px-1 lg:text-[12.5px] xl:px-2.5 xl:text-[13.5px] transition " + navHighlight(active) + " " + NAV_FOCUS}
                  >
                    {item.label}
                  </Link>
                );
              }
              const contentId = "desktop-nav-" + group.id;
              return (
                <DropdownMenu
                  key={group.id}
                  modal={false}
                  open={openMenu === group.id}
                  onOpenChange={(open) => {
                    setOpenMenu((previous) => (open ? group.id : previous === group.id ? null : previous));
                  }}
                >
                  <DropdownMenuTrigger
                    type="button"
                    data-desktop-nav-trigger={group.id}
                    aria-controls={contentId}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => setOpenMenu((previous) => (previous === group.id ? null : group.id))}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowUp") {
                        event.preventDefault();
                        focusLast.current = group.id;
                        setOpenMenu(group.id);
                      }
                    }}
                    className={"inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 text-[13.5px] lg:px-1 lg:text-[12.5px] xl:px-2.5 xl:text-[13.5px] transition " + navHighlight(active) + " " + NAV_FOCUS}
                  >
                    {group.label}
                    <ChevronDown aria-hidden="true" size={14} className="hidden xl:block" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    id={contentId}
                    align="start"
                    onPointerDownOutside={(event) => {
                      const target = event.target;
                      if (target instanceof Element && target.closest("[data-desktop-nav-trigger]")) {
                        event.preventDefault();
                      }
                    }}
                    onCloseAutoFocus={(event) => {
                      if (skipFocusReturn.current) {
                        event.preventDefault();
                        skipFocusReturn.current = false;
                      } else if (openMenuRef.current !== null && openMenuRef.current !== group.id) {
                        event.preventDefault();
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Tab") return;
                      event.preventDefault();
                      const header = document.querySelector("[data-site-header-navigation]");
                      const focusable = Array.from(
                        header?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [],
                      ).filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
                      const index = focusable.findIndex((el) => el.dataset.desktopNavTrigger === group.id);
                      const next = focusable[index + (event.shiftKey ? -1 : 1)];
                      skipFocusReturn.current = true;
                      setOpenMenu(null);
                      next?.focus();
                    }}
                  >
                    {group.items.map((item) => {
                      const href = resolveNavHref(item, viewer);
                      if (!href) return null;
                      const current = isNavItemCurrent(item, pathname, viewer);
                      return (
                        <DropdownMenuItem
                          key={item.route}
                          asChild
                          className={navHighlight(current) + " data-[highlighted]:bg-[var(--bg-elevated)] " + NAV_FOCUS + (current ? " data-[highlighted]:bg-[var(--accent-tint)]" : "")}
                        >
                          <Link
                            href={href}
                            aria-current={current ? "page" : undefined}
                            onClick={() => setOpenMenu(null)}
                          >
                            {item.label}
                          </Link>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            })}
          </nav>
          <MobileNav viewer={viewer} />
        </div>

        <div className="flex w-full max-w-full flex-wrap items-center gap-1.5 sm:gap-2 lg:w-auto lg:shrink-0 lg:flex-nowrap lg:justify-end">
          {weekLabel ? (
            <span className="inline-flex min-h-7 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--accent-stroke)] bg-[var(--accent-tint)] px-2.5 py-1 lg:px-1.5 xl:px-2.5 text-[11.5px] font-bold text-[var(--accent-primary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-ready)]" />
              {weekLabel}
            </span>
          ) : null}
          <span className="hidden rounded-full border border-[var(--border-main)] bg-[var(--bg-elevated)] px-2.5 py-1 lg:px-1.5 xl:px-2.5 text-[11.5px] font-semibold text-[var(--text-secondary)] sm:inline-flex">
            Sync: {syncKind}
          </span>
          <NavAuthControl />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
