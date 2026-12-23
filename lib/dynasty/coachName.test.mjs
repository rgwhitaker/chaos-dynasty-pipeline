import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("./coachName.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, { console })(exports, (name) => {
  throw new Error(`Unexpected import in coachName.ts: ${name}`);
});

const {
  MAX_DISPLAY_NAME_LENGTH,
  normalizeDisplayName,
  resolveCoachDisplayName,
  buildCoachDisplayNameMap,
  buildCoachDisplayNameByTeamKey,
  coachDisplayNameForMember,
} = exports;

test("coachName.ts has no imports from @/bot or discord.js", () => {
  assert.doesNotMatch(source, /from\s+["']@\/bot/);
  assert.doesNotMatch(source, /from\s+["']discord\.js["']/);
});

test("normalizeDisplayName trims, collapses whitespace, strips mentions/unsafe chars, and caps at 32 code points", () => {
  assert.equal(normalizeDisplayName("  Rob   Whitaker  "), "Rob Whitaker");
  assert.equal(normalizeDisplayName(""), null);
  assert.equal(normalizeDisplayName("   \t\n "), null);
  assert.equal(normalizeDisplayName(null), null);
  assert.equal(normalizeDisplayName(undefined), null);
  assert.equal(normalizeDisplayName("<@123456>"), null);
  assert.equal(normalizeDisplayName("<@!123456>"), null);
  assert.equal(normalizeDisplayName("<@&999>"), null);
  assert.equal(normalizeDisplayName("<#555>"), null);
  assert.equal(normalizeDisplayName("@"), null);
  assert.equal(normalizeDisplayName("@Rob"), "Rob");
  assert.equal(normalizeDisplayName("Hello <@123> Rob <>"), "Hello Rob");
  assert.equal(normalizeDisplayName("R\u200Bob\uFEFF"), "Rob");

  const long33 = "a".repeat(33);
  assert.equal(normalizeDisplayName(long33).length, MAX_DISPLAY_NAME_LENGTH);

  // Emoji counted by code point (each emoji is 2 UTF-16 code units, 1 code point)
  const emojis33 = "🏈".repeat(33);
  assert.equal(Array.from(normalizeDisplayName(emojis33)).length, 32);
});

test("resolveCoachDisplayName enforces precedence and never returns pc-sync-01", () => {
  assert.equal(
    resolveCoachDisplayName({ displayName: "Rob", userName: "RibFalcon", discordDisplayName: "rwhit" }),
    "Rob",
  );
  assert.equal(
    resolveCoachDisplayName({ displayName: "   ", userName: "RibFalcon", discordDisplayName: "rwhit" }),
    "RibFalcon",
  );
  assert.equal(
    resolveCoachDisplayName({ displayName: null, userName: "", discordDisplayName: "rwhit" }),
    "rwhit",
  );
  assert.equal(
    resolveCoachDisplayName({ displayName: null, userName: "", fallback: "Alabama" }),
    "Alabama",
  );
  assert.equal(resolveCoachDisplayName({}), "Coach");

  // Sync account is never returned and displayName on a sync row is ignored
  assert.equal(
    resolveCoachDisplayName({ displayName: "FakeName", userName: "pc-sync-01" }),
    "Coach",
  );
  assert.equal(
    resolveCoachDisplayName({ displayName: "FakeName", userName: "PC-SYNC-01", fallback: "Sync" }),
    "Sync",
  );
});

test("buildCoachDisplayNameMap / ByTeamKey and coachDisplayNameForMember handle 64-bit IDs and fallback chain", () => {
  const links = [
    { memberUserId: 169583228, teamKey: 1, displayName: "  Rob " },
    { memberUserId: 1005453896963, teamKey: 145, displayName: "Tony" },
    { memberUserId: 246579300, teamKey: 2, displayName: "   " },
    { memberUserId: 170550045, teamKey: 3, displayName: null },
  ];
  const byMember = buildCoachDisplayNameMap(links);
  const byTeam = buildCoachDisplayNameByTeamKey(links);

  assert.equal(byMember.get(169583228), "Rob");
  assert.equal(byMember.get(1005453896963), "Tony");
  assert.equal(byMember.has(246579300), false);
  assert.equal(byMember.has(170550045), false);
  assert.equal(byTeam.get(145), "Tony");

  // Match by memberUserId
  assert.equal(
    coachDisplayNameForMember({ user_id: 1005453896963, team_key: 999, user_name: "vAutoBoard" }, byMember, byTeam),
    "Tony",
  );
  // Fallback to teamKey
  assert.equal(
    coachDisplayNameForMember({ user_id: 999999, team_key: 1, user_name: "RibFalcon" }, byMember, byTeam),
    "Rob",
  );
  // Fallback to gamertag
  assert.equal(
    coachDisplayNameForMember({ user_id: 246579300, team_key: 2, user_name: "Buckeye3333" }, byMember, byTeam),
    "Buckeye3333",
  );
  // Sync account never returned
  assert.equal(
    coachDisplayNameForMember({ user_id: 999, team_key: 1, user_name: "pc-sync-01" }, byMember, byTeam),
    "Coach",
  );
});
