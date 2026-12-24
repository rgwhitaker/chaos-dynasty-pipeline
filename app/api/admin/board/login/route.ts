import {
  ADMIN_BOARD_SESSION_MAX_AGE_SECONDS,
  FAILED_LOGIN_DELAY_MS,
  adminJson,
  buildSessionCookieHeader,
  extractClientIp,
  getBoardEnvConfig,
  getSharedLoginRateLimiter,
  signSessionToken,
  unavailableResponse,
  verifyBoardPassword,
} from "@/lib/adminBoard/auth";
import { BoardValidationError, readBoundedJsonBody } from "@/lib/adminBoard/tasks";

export const dynamic = "force-dynamic";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function POST(request: Request) {
  const config = getBoardEnvConfig();
  if (!config) {
    return unavailableResponse();
  }

  const ip = extractClientIp(request);
  const limiter = getSharedLoginRateLimiter();
  const limitStatus = limiter.check(ip);
  if (limitStatus.limited) {
    return adminJson(
      { error: "Too many login attempts. Try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(limitStatus.retryAfterSeconds) },
      },
    );
  }

  let body: unknown;
  try {
    body = await readBoundedJsonBody(request);
  } catch (err) {
    if (err instanceof BoardValidationError) {
      return adminJson({ error: err.message }, { status: 400 });
    }
    return adminJson({ error: "Invalid request" }, { status: 400 });
  }

  const password =
    body && typeof body === "object" && "password" in body && typeof (body as { password?: unknown }).password === "string"
      ? (body as { password: string }).password
      : "";

  if (!verifyBoardPassword(password, config.password)) {
    const afterFailure = limiter.recordFailure(ip);
    await delay(FAILED_LOGIN_DELAY_MS);
    if (afterFailure.limited) {
      return adminJson(
        { error: "Too many login attempts. Try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(afterFailure.retryAfterSeconds) },
        },
      );
    }
    return adminJson({ error: "Incorrect password" }, { status: 401 });
  }

  limiter.clear(ip);
  const expSeconds = Math.floor(Date.now() / 1000) + ADMIN_BOARD_SESSION_MAX_AGE_SECONDS;
  const token = signSessionToken(config.sessionSecret, expSeconds);

  return adminJson(
    { ok: true },
    {
      status: 200,
      headers: {
        "Set-Cookie": buildSessionCookieHeader(token),
      },
    },
  );
}
