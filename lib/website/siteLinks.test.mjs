import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadSiteLinks(env = {}) {
  const source = readFileSync(new URL("./siteLinks.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    process: { env },
  })(exports, (name) => {
    throw new Error(`Unexpected import: ${name}`);
  });
  return exports;
}

test("siteUrl uses NEXT_PUBLIC_APP_URL when configured and strips trailing slashes", () => {
  const mod = loadSiteLinks({ NEXT_PUBLIC_APP_URL: "https://chaos.example.com///" });
  assert.equal(mod.getSiteBaseUrl(), "https://chaos.example.com");
  assert.equal(mod.siteUrl("/"), "https://chaos.example.com");
  assert.equal(mod.siteUrl("/records"), "https://chaos.example.com/records");
  assert.equal(mod.siteUrl("teams/alabama"), "https://chaos.example.com/teams/alabama");
});

test("siteUrl falls back to production Railway URL when NEXT_PUBLIC_APP_URL is unset", () => {
  const mod = loadSiteLinks({});
  assert.equal(mod.getSiteBaseUrl(), mod.DEFAULT_SITE_URL);
  assert.equal(mod.siteUrl("/newsletter"), `${mod.DEFAULT_SITE_URL}/newsletter`);
});

test("teamPageSlug maps all 7 active teams cleanly including Miami aliases", () => {
  const mod = loadSiteLinks({});
  assert.equal(mod.teamPageSlug("Alabama"), "alabama");
  assert.equal(mod.teamPageSlug("Oregon"), "oregon");
  assert.equal(mod.teamPageSlug("Ohio State"), "ohio-state");
  assert.equal(mod.teamPageSlug("Clemson"), "clemson");
  assert.equal(mod.teamPageSlug("Georgia"), "georgia");
  assert.equal(mod.teamPageSlug("Miami"), "miami");
  assert.equal(mod.teamPageSlug("Miami (FL)"), "miami");
  assert.equal(mod.teamPageSlug("miami-fl"), "miami");
  assert.equal(mod.teamPageSlug("Texas"), "texas");
});
