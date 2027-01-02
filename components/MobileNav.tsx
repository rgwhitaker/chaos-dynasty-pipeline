"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu } from "lucide-react";
import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  getVisibleNavGroups,
  isNavGroupActive,
  isNavItemCurrent,
  NAV_FOCUS,
  navHighlight,
  resolveNavHref,
  type NavViewer,
} from "@/lib/website/navConfig";

export function MobileNavContent({
  pathname,
  viewer,
  onNavigate,
}: {
  pathname: string | null;
  viewer: NavViewer | null | undefined;
  onNavigate: () => void;
}) {
  const groups = getVisibleNavGroups(viewer);
  return (
    <nav aria-label="Mobile" className="flex flex-col gap-1">
      {groups.map((group) => {
        const active = isNavGroupActive(group, pathname);
        const links = group.items.map((item) => {
          const href = resolveNavHref(item, viewer);
          if (!href) return null;
          const current = isNavItemCurrent(item, pathname, viewer);
          return (
            <Link
              key={item.route}
              href={href}
              onClick={onNavigate}
              aria-current={current ? "page" : undefined}
              className={`flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm transition ${navHighlight(current)} ${NAV_FOCUS}`}
            >
              {item.label}
            </Link>
          );
        });
        if (group.id === "dashboard") return <div key={group.id}>{links}</div>;
        const contentId = "mobile-nav-" + group.id;
        return (
          <Collapsible key={group.id} defaultOpen={active} className="flex flex-col gap-1">
            <CollapsibleTrigger
              type="button"
              aria-controls={contentId}
              className={`group flex min-h-[44px] w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${navHighlight(active)} ${NAV_FOCUS}`}
            >
              {group.label}
              <ChevronDown aria-hidden="true" size={16} className="transition-transform group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent id={contentId} className="ml-3 flex flex-col gap-1 border-l border-[var(--border-main)] pl-2">
              {links}
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </nav>
  );
}

export function MobileNav({ viewer }: { viewer: NavViewer | null | undefined }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (media.matches) setOpen(false);
    };
    const onPopState = () => setOpen(false);
    const onNavigateClick = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[data-site-header-navigation] a")) {
        setOpen(false);
      }
    };
    media.addEventListener("change", onChange);
    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onNavigateClick);
    return () => {
      media.removeEventListener("change", onChange);
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("click", onNavigateClick);
    };
  }, []);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        type="button"
        aria-label="Open Dynasty Menu"
        className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--border-main)] bg-[var(--bg-elevated)] text-[var(--text-primary)] lg:hidden ${NAV_FOCUS}`}
      >
        <Menu aria-hidden="true" size={20} />
      </SheetTrigger>
      <SheetContent closeLabel="Close Dynasty Menu" aria-describedby={undefined}>
        <SheetTitle>Dynasty Menu</SheetTitle>
        <div className="mt-3">
          <MobileNavContent pathname={pathname} viewer={viewer} onNavigate={() => setOpen(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
