import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadOAuth() {
  const source = readFileSync(new URL("./discordOAuth.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Buffer,
    URL,
    URLSearchParams,
    Date,
    AbortSignal,
    process: { env: {} },
  })(exports, (name) => {
    if (name === "node:crypto") return crypto;
    throw new Error(`Unexpected import: ${name}`);
  });
  return exports;
}

const SECRET = "state-secret-key-at-least-32-chars-long-99999";

test("OAuth state cookie round trip, 10 minute expiry, and state mismatch", () => {
  const mod = loadOAuth();
  const now = 1_766_500_000;
  const state = mod.generateOAuthState();
  const cookie = mod.signOAuthStateCookie({ state, returnTo: "/standings?x=1" }, SECRET, now);

  const verified = mod.verifyOAuthStateCookie(cookie, SECRET, now + 60);
  assert.equal(verified?.s, state);
  assert.equal(verified?.r, "/standings?x=1");
  assert.equal(mod.verifyStateEquality(verified.s, state), true);
  assert.equal(mod.verifyStateEquality(verified.s, "different-state-value-123456"), false);

  // Expired after 10 minutes
  assert.equal(mod.verifyOAuthStateCookie(cookie, SECRET, now + 601), null);
});

test("validateReturnTo accepts safe relative paths and rejects open redirects and /api/", () => {
  const mod = loadOAuth();
  assert.equal(mod.validateReturnTo("/standings?x=1"), "/standings?x=1");
  assert.equal(mod.validateReturnTo("/commissioner"), "/commissioner");
  assert.equal(mod.validateReturnTo("//evil.com"), "/");
  assert.equal(mod.validateReturnTo("/\\evil.com"), "/");
  assert.equal(mod.validateReturnTo("https://evil.com"), "/");
  assert.equal(mod.validateReturnTo("javascript:alert(1)"), "/");
  assert.equal(mod.validateReturnTo("/api/auth/discord/logout"), "/");
  assert.equal(mod.validateReturnTo("/api"), "/");
  assert.equal(mod.validateReturnTo("/" + "a".repeat(520)), "/");
});

test("fail closed when any required OAuth or commissioner env var is missing", () => {
  const mod = loadOAuth();
  const fullEnv = {
    DISCORD_CLIENT_ID: "123",
    DISCORD_CLIENT_SECRET: "sec",
    DISCORD_OAUTH_REDIRECT_URI: "https://chaos.example.com/api/auth/discord/callback",
    DISCORD_SESSION_SECRET: SECRET,
    DISCORD_BOT_TOKEN: "bot-tok",
    DISCORD_GUILD_ID: "1262440958897688688",
    DISCORD_COMMISSIONER_ROLE_ID: "1270857109885423758",
  };
  assert.equal(mod.isDiscordLoginConfigured(fullEnv), true);
  assert.equal(mod.isCommissionerChecksConfigured(fullEnv), true);

  for (const key of [
    "DISCORD_CLIENT_ID",
    "DISCORD_CLIENT_SECRET",
    "DISCORD_OAUTH_REDIRECT_URI",
    "DISCORD_SESSION_SECRET",
  ]) {
    const partial = { ...fullEnv, [key]: "" };
    assert.equal(mod.isDiscordLoginConfigured(partial), false, `Missing ${key} must fail closed`);
    assert.equal(mod.isCommissionerChecksConfigured(partial), false);
  }

  for (const key of ["DISCORD_BOT_TOKEN", "DISCORD_GUILD_ID", "DISCORD_COMMISSIONER_ROLE_ID"]) {
    const partial = { ...fullEnv, [key]: "" };
    assert.equal(mod.isDiscordLoginConfigured(partial), true);
    assert.equal(mod.isCommissionerChecksConfigured(partial), false, `Missing ${key} must fail closed`);
  }
});

test("validateReturnTo rejects inputs that normalize to a protocol relative path", () => {
  const mod = loadOAuth();
  assert.equal(mod.validateReturnTo("/..//evil.com"), "/");
  assert.equal(mod.validateReturnTo("/a/../..//evil.com"), "/");
  assert.equal(mod.validateReturnTo("/.%2e//evil.com"), "/");
  assert.equal(mod.validateReturnTo("/standings/../history"), "/history");
});
