import assert from "node:assert/strict";
import test from "node:test";
import { createTsLoader } from "../season/testLoader.mjs";

const auth = createTsLoader().load("lib/adminBoard/auth.ts");

const SECRET = "0123456789abcdef0123456789abcdef0123456789";

test("1. signed session cookie verifies and rejects expired, tampered, wrong version, and garbage", () => {
  const now = 1766500000;
  const token = auth.signSessionToken(SECRET, now + 3600);
  assert.equal(auth.verifySessionToken(token, SECRET, now), true);

  const expired = auth.signSessionToken(SECRET, now - 1);
  assert.equal(auth.verifySessionToken(expired, SECRET, now), false);

  const [ver, exp, sig] = token.split(".");
  assert.equal(auth.verifySessionToken(`${ver}.${Number(exp) + 1}.${sig}`, SECRET, now), false);
  const flippedChar = sig[0] === "A" ? "B" : "A";
  assert.equal(auth.verifySessionToken(`${ver}.${exp}.${flippedChar}${sig.slice(1)}`, SECRET, now), false);
  assert.equal(auth.verifySessionToken(`v2.${exp}.${sig}`, SECRET, now), false);
  assert.equal(auth.verifySessionToken("v1.12345", SECRET, now), false);
  assert.equal(auth.verifySessionToken("v1.12345.abc.def", SECRET, now), false);
  assert.equal(auth.verifySessionToken("garbage", SECRET, now), false);
  assert.equal(auth.verifySessionToken("", SECRET, now), false);
});

test("2. session cookie signed with a different secret fails", () => {
  const now = 1766500000;
  const token = auth.signSessionToken(SECRET, now + 3600);
  assert.equal(auth.verifySessionToken(token, "different_secret_value_0123456789abcdef", now), false);
});

test("3. password compare accepts right password and rejects shorter, equal, and longer wrong passwords", () => {
  assert.equal(auth.verifyBoardPassword("CorrectHorseBatteryStaple", "CorrectHorseBatteryStaple"), true);
  assert.equal(auth.verifyBoardPassword("Short", "CorrectHorseBatteryStaple"), false);
  assert.equal(auth.verifyBoardPassword("CorrectHorseBatteryStaplX", "CorrectHorseBatteryStaple"), false);
  assert.equal(auth.verifyBoardPassword("CorrectHorseBatteryStapleExtraLong", "CorrectHorseBatteryStaple"), false);
});

test("4. fail closed when password, session secret, or Supabase credentials are missing", () => {
  assert.equal(
    auth.isBoardConfigured({ ADMIN_BOARD_SESSION_SECRET: SECRET }, () => true),
    false,
  );
  assert.equal(
    auth.isBoardConfigured({ ADMIN_BOARD_PASSWORD: "pw" }, () => true),
    false,
  );
  assert.equal(
    auth.isBoardConfigured({ ADMIN_BOARD_PASSWORD: "pw", ADMIN_BOARD_SESSION_SECRET: SECRET }, () => false),
    false,
  );
  assert.equal(
    auth.isBoardConfigured({ ADMIN_BOARD_PASSWORD: "pw", ADMIN_BOARD_SESSION_SECRET: SECRET }, () => true),
    true,
  );

  const req = new Request("https://chaos.example/api/admin/board/tasks");
  const result = auth.requireBoardAuth(req, { env: {}, hasSupabase: () => false });
  assert.equal(result.ok, false);
  assert.equal(result.response.status, 503);
});

test("5. bearer token accepts valid token, rejects invalid token, and rejects when unset", () => {
  assert.equal(auth.verifyBearerToken("Bearer my_secret_token", "my_secret_token"), true);
  assert.equal(auth.verifyBearerToken("Bearer wrong_token", "my_secret_token"), false);
  assert.equal(auth.verifyBearerToken("Bearer my_secret_token", null), false);
  assert.equal(auth.verifyBearerToken("Basic abc", "abc"), false);
});

test("6. rate limiter allows 5 failures, limits 6th within 15 minutes, resets after expiry, and clears on success", () => {
  let currentMs = 1000000;
  const limiter = auth.createLoginRateLimiter({
    maxAttempts: 5,
    windowMs: 15 * 60 * 1000,
    now: () => currentMs,
  });

  for (let i = 0; i < 4; i += 1) {
    const res = limiter.recordFailure("1.2.3.4");
    assert.equal(res.limited, false);
  }
  const fifth = limiter.recordFailure("1.2.3.4");
  assert.equal(fifth.limited, true);
  assert.equal(limiter.check("1.2.3.4").limited, true);
  assert.ok(limiter.check("1.2.3.4").retryAfterSeconds > 0);

  currentMs += 15 * 60 * 1000 + 1;
  assert.equal(limiter.check("1.2.3.4").limited, false);

  limiter.recordFailure("5.6.7.8");
  limiter.recordFailure("5.6.7.8");
  limiter.clear("5.6.7.8");
  assert.equal(limiter.check("5.6.7.8").remaining, 5);
});

test("7. same origin check rejects cross-origin Origin header on cookie mutations", () => {
  const now = 1766500000;
  const token = auth.signSessionToken(SECRET, now + 3600);
  const env = {
    ADMIN_BOARD_PASSWORD: "pw",
    ADMIN_BOARD_SESSION_SECRET: SECRET,
  };

  const crossOriginReq = new Request("https://chaos.example/api/admin/board/tasks", {
    method: "POST",
    headers: {
      host: "chaos.example",
      origin: "https://evil.example",
      cookie: `chaos_admin_board=${token}`,
    },
  });
  const blocked = auth.requireBoardAuth(crossOriginReq, {
    mutating: true,
    env,
    hasSupabase: () => true,
    nowSeconds: now,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.response.status, 403);

  const sameOriginReq = new Request("https://chaos.example/api/admin/board/tasks", {
    method: "POST",
    headers: {
      host: "chaos.example",
      origin: "https://chaos.example",
      cookie: `chaos_admin_board=${token}`,
    },
  });
  const allowed = auth.requireBoardAuth(sameOriginReq, {
    mutating: true,
    env,
    hasSupabase: () => true,
    nowSeconds: now,
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.kind, "cookie");
});
