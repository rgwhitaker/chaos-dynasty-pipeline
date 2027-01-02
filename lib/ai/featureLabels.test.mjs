import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const expected = {
  ["lib/blitzRoom/" + "v2/" + "live.ts"]: "blitz_script",
  ["lib/blitzRoom/" + "v2/" + "writer.ts"]: "blitz_script",
  ["lib/blitzRoom/" + "v2/" + "talkingPoints.ts"]: "blitz_script",
  ["lib/blitzRoom/" + "v2/" + "factFix.ts"]: "blitz_factfix",
  ["lib/blitzRoom/" + "v2/" + "factCheck.ts"]: "blitz_factfix",
  "lib/grok/blitzCritic.ts": "blitz_factfix",
  "lib/grok/blitzScript.ts": "blitz_script",
  "lib/grok/blitzMemory.ts": "blitz_memory",
  "lib/grok/newspaper.ts": "daily_drive",
  "lib/rumorMill/copy.ts": "rumor_mill",
  "lib/portalScout/aiScout.ts": "portal_scout",
  "lib/coaches/avatarService.ts": "avatars",
  "bot/matchups.ts": "matchup_posters",
  "lib/grok/rosterTalent.ts": "roster_talent",
  "lib/grok/boxScore.ts": "box_scores",
  "lib/grok/screenshot.ts": "screenshot_analysis",
  "lib/grok/scoreReport.ts": "score_reports",
  "lib/grok/recordBreak.ts": "record_book",
  "lib/depthChart/aiOptimizer.ts": "depth_chart",
  "bot/chat.ts": "discord_chat",
  "bot/commissionerOverrideChat.ts": "commissioner_override",
  "bot/coachHistory.ts": "coach_history",
  "lib/grok/roasts.ts": "roasts",
  "bot/blitzRoom.ts": "blitz_tts",
  ["lib/blitzRoom/" + "v2/" + "render.ts"]: "blitz_tts",
};

test("every listed caller carries its feature label", () => {
  for (const [file, feature] of Object.entries(expected)) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    assert.match(source, new RegExp(`feature: "${feature}"`), file);
  }
  const script = readFileSync(new URL("../../lib/grok/blitzScript.ts", import.meta.url), "utf8");
  assert.match(script, /feature: "blitz_xposts"/);
});

test("portal scout quota rows are separate from usage rows", () => {
  const ledger = readFileSync(new URL("../../lib/ai/usageLedger.ts", import.meta.url), "utf8");
  assert.match(ledger, /kind: "quota"/);
  assert.match(ledger, /counts_toward_cap: true/);
  assert.match(ledger, /\.eq\("counts_toward_cap", true\)/);
});
