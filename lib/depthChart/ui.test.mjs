import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = path.resolve(new URL("../..", import.meta.url).pathname);

function readRepoFile(relPath) {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

test("Test 24: UI signed out prompt, linked-coach-only nav entries, and 390px overflow/touch target guards", () => {
  const pageSrc = readRepoFile("app/depth-chart/page.tsx");
  assert.match(pageSrc, /export const dynamic = "force-dynamic"/);
  assert.match(pageSrc, /index:\s*false/);
  assert.match(pageSrc, /Sign in with Discord to manage your depth chart/);
  assert.ok(pageSrc.includes("/api/auth/discord/login?returnTo=%2Fdepth-chart"));
  assert.ok(pageSrc.includes("overflow-x-hidden"));

  const stripSrc = readRepoFile("components/MyTeamStrip.tsx");
  assert.ok(stripSrc.includes('href="/depth-chart"'));
  assert.ok(stripSrc.includes("My Depth Chart"));
  const unlinkedIdx = stripSrc.indexOf("Your Discord account is not linked");
  const depthLinkIdx = stripSrc.indexOf('href="/depth-chart"');
  assert.ok(unlinkedIdx > 0 && depthLinkIdx > unlinkedIdx);

  const navAuthSrc = readRepoFile("components/NavAuthControl.tsx");
  assert.ok(navAuthSrc.includes("viewer.teamSlug ?"));
  assert.ok(navAuthSrc.includes('href="/depth-chart"'));
  assert.ok(navAuthSrc.includes("My Depth Chart"));

  const chipSrc = readRepoFile("components/depthChart/PlayerChip.tsx");
  assert.ok(chipSrc.includes("min-h-[44px]"));
  assert.ok(chipSrc.includes("min-w-[44px]"));
  assert.ok(chipSrc.includes("aria-label="));

  const robotsSrc = readRepoFile("app/robots.ts");
  assert.ok(robotsSrc.includes('"/depth-chart"'));
  assert.ok(robotsSrc.includes('"/api/depth-chart"'));

  const nextCfgSrc = readRepoFile("next.config.ts");
  assert.ok(nextCfgSrc.includes('"/depth-chart"'));
  assert.ok(nextCfgSrc.includes('"/api/depth-chart/:path*"'));
});

test("Test 26: zero double hyphens (outside CSS var) and zero en/em dashes in all depth chart files", () => {
  const filesToScan = [
    "supabase/migrations/20261223000024_member_depth_charts.sql",
    "types/cfb27-dynasty.d.ts",
    "lib/depthChart/types.ts",
    "lib/depthChart/slots.ts",
    "lib/depthChart/roster.ts",
    "lib/depthChart/scoring.ts",
    "lib/depthChart/deterministic.ts",
    "lib/depthChart/rationale.ts",
    "lib/depthChart/aiOptimizer.ts",
    "lib/depthChart/rateLimit.ts",
    "lib/depthChart/repository.ts",
    "lib/depthChart/access.ts",
    "lib/depthChart/service.ts",
    "app/api/depth-chart/route.ts",
    "app/api/depth-chart/optimize/route.ts",
    "app/api/depth-chart/reset/route.ts",
    "app/depth-chart/page.tsx",
    "components/depthChart/PlayerChip.tsx",
    "components/depthChart/RationaleCallout.tsx",
    "components/depthChart/SlotCard.tsx",
    "components/depthChart/DepthChartTabs.tsx",
    "components/depthChart/StrategyBar.tsx",
    "components/depthChart/DepthChartClient.tsx",
    "components/MyTeamStrip.tsx",
    "components/NavAuthControl.tsx",
    "next.config.ts",
    "app/robots.ts",
  ];

  const doubleHyphenRe = new RegExp("\\u002d\\u002d");
  const unicodeDashRe = /[\u2013\u2014\u2015]/;

  for (const relPath of filesToScan) {
    const content = readRepoFile(relPath);
    assert.doesNotMatch(content, unicodeDashRe, `Unicode dash found in ${relPath}`);
    const withoutCssVars = content.replace(/var\(\u002d\u002d[a-z0-9-]+\)/gi, "");
    assert.doesNotMatch(withoutCssVars, doubleHyphenRe, `Double hyphen found in ${relPath}`);
  }
});
