export const DEFAULT_SITE_URL = "https://chaos-dynasty-pipeline-production.up.railway.app";

export function getSiteBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  return raw.replace(/\/+$/, "");
}

export function siteUrl(path = "/"): string {
  const base = getSiteBaseUrl();
  if (!path || path === "/") return base;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${base}${normalized}`;
}

const TEAM_PAGE_SLUG_ALIASES: Record<string, string> = {
  "miami (fl)": "miami",
  "miami-fl": "miami",
  miami: "miami",
  alabama: "alabama",
  oregon: "oregon",
  "ohio state": "ohio-state",
  "ohio-state": "ohio-state",
  clemson: "clemson",
  georgia: "georgia",
  texas: "texas",
};

export function teamPageSlug(teamName: string): string {
  const lower = teamName.trim().toLowerCase();
  if (lower in TEAM_PAGE_SLUG_ALIASES) {
    return TEAM_PAGE_SLUG_ALIASES[lower];
  }
  return lower
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
