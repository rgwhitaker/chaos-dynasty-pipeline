import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTs(relPath, mocks = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(`(function(exports, require) {${compiled}\n})`, {
    console,
    Buffer,
    URL,
    Date,
    process: { env: {} },
  })(exports, (name) => {
    if (name === "node:crypto") return crypto;
    if (name in mocks) return mocks[name];
    throw new Error(`Unexpected import: ${name}`);
  });
  return exports;
}

const SECRET = "super-secret-key-at-least-32-chars-long-123456";

test("signSessionCookie and verifySessionCookie round trip", () => {
  const mod = loadTs("./session.ts");
  const now = 1_766_500_000;
  const token = mod.signSessionCookie("123456789012345678", SECRET, now);
  const parsed = mod.verifySessionCookie(token, SECRET, now + 60);
  assert.deepEqual({ ...parsed }, {
    uid: "123456789012345678",
    iat: now,
    exp: now + mod.DISCORD_SESSION_TTL_SECONDS,
  });
});

test("verifySessionCookie rejects tampered payload, tampered sig, wrong version, wrong secret, expired exp, and bad uid", () => {
  const mod = loadTs("./session.ts");
  const now = 1_766_500_000;
  const token = mod.signSessionCookie("123456789012345678", SECRET, now);
  const [ver, payload, sig] = token.split(".");

  // Tampered payload
  const fakePayload = Buffer.from(
    JSON.stringify({ uid: "999999999999999999", iat: now, exp: now + 9999 }),
  ).toString("base64url");
  assert.equal(mod.verifySessionCookie(`${ver}.${fakePayload}.${sig}`, SECRET, now), null);

  // Tampered signature
  const badSig = sig.slice(0, -2) + (sig.endsWith("AA") ? "BB" : "AA");
  assert.equal(mod.verifySessionCookie(`${ver}.${payload}.${badSig}`, SECRET, now), null);

  // Wrong version
  assert.equal(mod.verifySessionCookie(`v2.${payload}.${sig}`, SECRET, now), null);

  // Wrong secret
  assert.equal(mod.verifySessionCookie(token, "wrong-secret-key-at-least-32-chars", now), null);

  // Expired
  assert.equal(
    mod.verifySessionCookie(token, SECRET, now + mod.DISCORD_SESSION_TTL_SECONDS + 1),
    null,
  );

  // Malformed uid
  assert.throws(() => mod.signSessionCookie("not-a-snowflake", SECRET, now));
});

test("verifySameOrigin enforces Origin host and Sec-Fetch-Site", () => {
  const mod = loadTs("./session.ts");

  const goodReq = new Request("https://chaos.example.com/api/auth/discord/logout", {
    method: "POST",
    headers: {
      origin: "https://chaos.example.com",
      host: "chaos.example.com",
      "sec-fetch-site": "same-origin",
    },
  });
  assert.equal(mod.verifySameOrigin(goodReq), true);

  const forwardedGood = new Request("http://localhost:3000/api/auth/discord/logout", {
    method: "POST",
    headers: {
      origin: "https://chaos.example.com",
      "x-forwarded-host": "chaos.example.com, internal.proxy",
      host: "localhost:3000",
    },
  });
  assert.equal(mod.verifySameOrigin(forwardedGood), true);

  const missingOrigin = new Request("https://chaos.example.com/api/auth/discord/logout", {
    method: "POST",
    headers: { host: "chaos.example.com" },
  });
  assert.equal(mod.verifySameOrigin(missingOrigin), false);

  const foreignOrigin = new Request("https://chaos.example.com/api/auth/discord/logout", {
    method: "POST",
    headers: {
      origin: "https://evil.example.com",
      host: "chaos.example.com",
    },
  });
  assert.equal(mod.verifySameOrigin(foreignOrigin), false);

  const crossSite = new Request("https://chaos.example.com/api/auth/discord/logout", {
    method: "POST",
    headers: {
      origin: "https://chaos.example.com",
      host: "chaos.example.com",
      "sec-fetch-site": "cross-site",
    },
  });
  assert.equal(mod.verifySameOrigin(crossSite), false);
});
