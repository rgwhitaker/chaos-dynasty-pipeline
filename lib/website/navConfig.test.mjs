import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createTsLoader } from "../season/testLoader.mjs";
import { createNavTestLoader, renderNav } from "./navTestLoader.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const nav = createTsLoader().load("lib/website/navConfig.ts");
const React = createRequire(import.meta.url)("react");

const commissioner = { configured: true, signedIn: true, isCommissioner: true, teamSlug: "ohio-state" };
const coach = { configured: true, signedIn: true, isCommissioner: false, teamSlug: "ohio-state" };
const unauthorized = {
  coach,
  unlinked: { configured: true, signedIn: false, isCommissioner: false },
  signedInUnlinked: { configured: true, signedIn: true, isCommissioner: false, teamSlug: null },
  signedOut: { configured: true, signedIn: false, isCommissioner: false },
  unconfigured: { configured: false, signedIn: true, isCommissioner: true, teamSlug: "ohio-state" },
  loading: { configured: false, signedIn: false },
  loadingInconsistent: { ...commissioner, loading: true },
  error: { ...commissioner, error: "failed" },
  missing: {},
  inconsistentSignedOut: { configured: true, signedIn: false, isCommissioner: true, teamSlug: "ohio-state" },
};

function pages(dir, prefix = "") {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const segment = /^\(.*\)$/.test(entry.name) ? "" : "/" + entry.name;
      found.push(...pages(path.join(dir, entry.name), prefix + segment));
    } else if (/^page\.(tsx|ts|jsx|js)$/.test(entry.name)) {
      found.push(prefix || "/");
    }
  }
  return found;
}

function hrefs(html) {
  return [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
}

test("every app page appears exactly once in the navigation config", () => {
  const actual = pages(path.join(root, "app")).sort();
  const configured = nav.NAV_GROUPS.flatMap((group) => group.items.map((item) => item.route)).sort();
  assert.equal(actual.length, 32);
  assert.deepEqual(configured, actual);
  assert.equal(new Set(configured).size, configured.length);
});

test("all previous navigation links remain available to an authorized viewer", () => {
  const previous = [
    "/", "/standings", "/compare", "/schedule", "/watch", "/game-of-the-week", "/rosters",
    "/recruiting", "/recruiting-battles", "/portal-scout", "/rumor-mill", "/records", "/coaches",
    "/hall-of-fame", "/rivalries", "/history", "/newsletter", "/blitz-room", "/sportsbook",
    "/pickem", "/coaches-poll", "/survivor", "/teams/ohio-state", "/depth-chart", "/commissioner",
  ];
  assert.equal(previous.length, 25);
  const { desktop } = renderNav(commissioner);
  const links = hrefs(desktop);
  for (const href of [...previous, "/admin/ai-usage"]) {
    assert.ok(links.includes(href), "missing " + href);
  }
  const primary = desktop.match(/<nav aria-label="Primary"[\s\S]*?<\/nav>/)?.[0] ?? "";
  const primaryLinks = hrefs(primary);
  assert.equal(new Set(primaryLinks).size, primaryLinks.length, "duplicate primary links");
  for (const href of previous.filter((h) => h !== "/commissioner")) assert.ok(primaryLinks.includes(href), href);
  assert.equal(primaryLinks.includes("/commissioner"), false, "commissioner stays in the account menu");
  assert.equal(primaryLinks.includes("/admin/ai-usage"), false);
  assert.deepEqual(nav.getVisibleNavGroups(commissioner).map((g) => g.label), [
    "Dashboard", "Dynasty", "Rosters & Recruiting", "Media & Pools",
  ]);
  assert.deepEqual(nav.getVisibleNavGroups(commissioner, "account")[0].items.map((i) => i.route), [
    "/commissioner", "/admin/ai-usage",
  ]);

  const expanded = new Set();
  for (const pathname of ["/", "/standings", "/rosters", "/watch"]) {
    for (const h of hrefs(renderNav(commissioner, { pathname }).mobile)) expanded.add(h);
  }
  for (const href of previous.filter((h) => h !== "/commissioner")) assert.ok(expanded.has(href), "mobile missing " + href);
});

test("admin and coach links are hidden from unauthorized viewers and disappear after sign out", () => {
  const allowed = renderNav(commissioner, { pathname: "/depth-chart" });
  assert.match(allowed.desktop, /href="\/commissioner"/);
  assert.match(allowed.desktop, /href="\/admin\/ai-usage"/);

  for (const [name, viewer] of Object.entries(unauthorized)) {
    for (const pathname of ["/", "/standings", "/rosters", "/watch"]) {
      const out = renderNav(viewer, { pathname });
      for (const html of [out.desktop, out.mobile]) {
        assert.doesNotMatch(html, /\/commissioner|\/admin|AI Usage|Engineering Board/, name);
        if (name !== "coach") {
          assert.doesNotMatch(html, /href="\/depth-chart"|href="\/teams\//, name);
        }
      }
      assert.deepEqual(nav.getVisibleNavGroups(viewer, "account"), [], name);
    }
  }

  const signedOut = renderNav({ configured: true, signedIn: false, isCommissioner: false }, { pathname: "/depth-chart" });
  assert.doesNotMatch(signedOut.desktop + signedOut.mobile, /\/commissioner|\/admin|\/depth-chart|\/teams\//);
  assert.match(signedOut.desktop, /Sign in with Discord/);
  assert.deepEqual(nav.getVisibleNavGroups(null).map((g) => g.id), ["dashboard", "dynasty", "rosters", "media"]);
});

test("active groups follow detail routes and My Team is current only for the viewer team", () => {
  const active = (pathname) => nav.NAV_GROUPS.filter((g) => nav.isNavGroupActive(g, pathname)).map((g) => g.id);
  assert.deepEqual(active("/"), ["dashboard"]);
  assert.deepEqual(active("/coaches-poll"), ["dynasty"]);
  assert.deepEqual(active("/coaches/someone"), ["dynasty"]);
  assert.deepEqual(active("/newsletter/2026/12"), ["media"]);
  assert.deepEqual(active("/teams/other"), ["rosters"]);
  assert.deepEqual(active("/pvp-schedule/game"), ["dynasty"]);
  assert.deepEqual(active("/watchful"), []);
  assert.deepEqual(active("/admin/ai-usage"), ["commissioner"]);

  const team = nav.NAV_GROUPS.flatMap((g) => g.items).find((i) => i.route === "/teams/[slug]");
  assert.equal(nav.isNavItemCurrent(team, "/teams/ohio-state", coach), true);
  assert.equal(nav.isNavItemCurrent(team, "/teams/other", coach), false);
  const { desktop } = renderNav(coach, { pathname: "/standings" });
  assert.match(desktop, /<a href="\/standings"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/standings"/);
});

test("mobile menu renders its trigger, expands the active group, and closes when any link is clicked", () => {
  const out = renderNav(coach, { pathname: "/rosters", expandDesktop: false });
  assert.match(out.desktop, /aria-label="Open Dynasty Menu"/);
  assert.match(out.desktop, /aria-label="Color theme"/);
  assert.match(out.mobile, /Dynasty/);
  assert.match(out.mobile, /href="\/rosters"/);
  assert.doesNotMatch(out.mobile, /href="\/standings"/);

  const triggers = [...out.mobile.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
  assert.equal(triggers.length, 3);
  assert.equal(triggers.filter((t) => t.includes('aria-expanded="true"')).length, 1);
  assert.equal(triggers.filter((t) => t.includes('aria-expanded="false"')).length, 2);
  for (const t of triggers) assert.match(t, /aria-controls="mobile-nav-/);

  const load = createNavTestLoader({ viewer: coach, pathname: "/rosters" });
  const { MobileNavContent } = load("components/MobileNav.tsx");
  let closed = 0;
  const tree = MobileNavContent({ pathname: "/rosters", viewer: coach, onNavigate: () => { closed += 1; } });
  const anchors = [];
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!React.isValidElement(node)) return;
    if (node.props.href && node.props.onClick) anchors.push(node);
    walk(node.props.children);
  }
  walk(tree);
  assert.ok(anchors.length > 0);
  anchors.forEach((anchor) => anchor.props.onClick());
  assert.equal(closed, anchors.length);
});
