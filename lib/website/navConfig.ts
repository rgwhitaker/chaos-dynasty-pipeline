export type NavAccess = "public" | "coach" | "commissioner";
export type NavKind = "link" | "detail" | "redirect";

export interface NavItem {
  readonly route: string;
  readonly label: string;
  readonly access: NavAccess;
  readonly kind: NavKind;
  readonly parent?: string;
}

export interface NavGroup {
  readonly id: string;
  readonly label: string;
  readonly placement?: "account";
  readonly items: readonly NavItem[];
}

export interface NavViewer {
  configured?: boolean;
  signedIn?: boolean;
  isCommissioner?: boolean;
  teamSlug?: string | null;
  loading?: boolean;
  error?: unknown;
}

const pub = (route: string, label: string): NavItem => ({ route, label, access: "public", kind: "link" });
const detail = (route: string, label: string, parent?: string): NavItem => ({
  route,
  label,
  access: "public",
  kind: "detail",
  ...(parent ? { parent } : {}),
});
const coach = (route: string, label: string): NavItem => ({ route, label, access: "coach", kind: "link" });

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    items: [pub("/", "Dashboard")],
  },
  {
    id: "dynasty",
    label: "Dynasty",
    items: [
      pub("/schedule", "Schedule"),
      detail("/pvp-schedule/[gameKey]", "User vs User Availability", "/schedule"),
      pub("/game-of-the-week", "Game of the Week"),
      pub("/standings", "Standings & Elo"),
      pub("/coaches-poll", "Coaches Poll"),
      pub("/rivalries", "Rivalries"),
      pub("/coaches", "Coaches"),
      detail("/coaches/[slug]", "Coach Profile", "/coaches"),
      pub("/records", "Record Book"),
      pub("/hall-of-fame", "Hall of Fame"),
      pub("/history", "History"),
    ],
  },
  {
    id: "rosters",
    label: "Rosters & Recruiting",
    items: [
      pub("/rosters", "Rosters"),
      coach("/teams/[slug]", "My Team"),
      coach("/depth-chart", "My Depth Chart"),
      pub("/compare", "Compare"),
      pub("/recruiting", "Recruiting"),
      pub("/recruiting-battles", "Recruiting Battles"),
      pub("/portal-scout", "Portal Scout"),
    ],
  },
  {
    id: "media",
    label: "Media & Pools",
    items: [
      pub("/watch", "Watch"),
      detail("/watch/[game]", "Stream", "/watch"),
      pub("/newsletter", "Daily Drive"),
      detail("/newsletter/[season]/[periodId]", "Daily Drive Edition", "/newsletter"),
      pub("/blitz-room", "Blitz Room"),
      pub("/rumor-mill", "Rumor Mill"),
      pub("/sportsbook", "Sportsbook"),
      { route: "/betting", label: "Sportsbook", access: "public", kind: "redirect", parent: "/sportsbook" },
      pub("/pickem", "Pick'em"),
      pub("/survivor", "Survivor"),
    ],
  },
  {
    id: "commissioner",
    label: "Commissioner",
    placement: "account",
    items: [
      { route: "/commissioner", label: "Commissioner", access: "commissioner", kind: "link" },
      { route: "/admin/board", label: "Engineering Board", access: "commissioner", kind: "detail", parent: "/commissioner" },
      { route: "/admin/ai-usage", label: "AI Usage", access: "commissioner", kind: "link" },
    ],
  },
];

/* Single access filter for every navigation surface. */
export function getVisibleNavItems(viewer: NavViewer | null | undefined): readonly NavItem[] {
  const signedIn = Boolean(
    viewer && viewer.configured === true && viewer.signedIn === true && !viewer.loading && !viewer.error,
  );
  return NAV_GROUPS.flatMap((group) => group.items).filter((item) => {
    if (item.kind !== "link") return false;
    if (item.access === "public") return true;
    if (!signedIn || !viewer) return false;
    if (item.access === "coach") return typeof viewer.teamSlug === "string" && viewer.teamSlug.length > 0;
    return viewer.isCommissioner === true;
  });
}

export function getVisibleNavGroups(
  viewer: NavViewer | null | undefined,
  surface: "primary" | "account" = "primary",
): NavGroup[] {
  const visible = new Set(getVisibleNavItems(viewer).map((item) => item.route));
  return NAV_GROUPS.filter((group) => (group.placement ?? "primary") === surface)
    .map((group) => ({ ...group, items: group.items.filter((item) => visible.has(item.route)) }))
    .filter((group) => group.items.length > 0);
}

export function resolveNavHref(item: NavItem, viewer: NavViewer | null | undefined): string | null {
  if (item.kind !== "link") return null;
  if (item.route === "/teams/[slug]") {
    return viewer?.configured === true && viewer.signedIn === true && viewer.teamSlug
      ? "/teams/" + viewer.teamSlug
      : null;
  }
  return item.route;
}

function cleanPath(pathname: string | null | undefined): string {
  const path = (pathname || "/").split(/[?#]/)[0];
  if (path.length > 1 && path.endsWith("/")) return path.replace(/\/+$/, "") || "/";
  return path || "/";
}

function matchesRoute(route: string, pathname: string): boolean {
  if (route === "/") return pathname === "/";
  const pattern = route.split("/").filter(Boolean);
  const actual = pathname.split("/").filter(Boolean);
  if (route.includes("[")) {
    return (
      pattern.length === actual.length &&
      pattern.every((part, index) => (part.startsWith("[") && part.endsWith("]") ? actual[index].length > 0 : part === actual[index]))
    );
  }
  return pathname === route;
}

export function isNavGroupActive(group: Pick<NavGroup, "id">, pathname: string | null | undefined): boolean {
  const path = cleanPath(pathname);
  const full = NAV_GROUPS.find((entry) => entry.id === group.id);
  return Boolean(full?.items.some((item) => matchesRoute(item.route, path)));
}

export function isNavItemCurrent(
  item: NavItem,
  pathname: string | null | undefined,
  viewer: NavViewer | null | undefined,
): boolean {
  const href = resolveNavHref(item, viewer);
  return href !== null && cleanPath(pathname) === href;
}

export const NAV_FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]";
export function navHighlight(active: boolean): string {
  return active
    ? "bg-[var(--accent-tint)] font-bold text-[var(--accent-primary)] shadow-[inset_0_-2px_0_var(--accent-primary)]"
    : "font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]";
}
