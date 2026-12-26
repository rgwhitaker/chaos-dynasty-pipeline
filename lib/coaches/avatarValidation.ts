export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIN_BYTES = 1024;
export const AVATAR_ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const DEFAULT_AVATAR_DAILY_LIMIT = 3;
export const DEFAULT_AVATAR_MONTHLY_LIMIT = 10;

export type DetectedImageMime = "image/jpeg" | "image/png" | "image/webp";

export function detectImageMimeFromMagicBytes(bytes: Uint8Array): DetectedImageMime | null {
  if (bytes.length < 12) return null;
  /* JPEG: FF D8 FF */
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  /* PNG: 89 50 4E 47 0D 0A 1A 0A */
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  /* WebP: RIFF....WEBP */
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export interface AvatarUploadValidationResult {
  ok: boolean;
  detectedMime?: DetectedImageMime;
  error?: string;
}

export function validateAvatarUpload(input: {
  bytes: Uint8Array;
  declaredMime?: string | null;
  maxBytes?: number;
}): AvatarUploadValidationResult {
  const maxBytes = input.maxBytes ?? AVATAR_MAX_BYTES;
  if (!input.bytes || input.bytes.byteLength < AVATAR_MIN_BYTES) {
    return { ok: false, error: "Image file is too small or empty. Upload a real portrait photo." };
  }
  if (input.bytes.byteLength > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    return { ok: false, error: `Photo exceeds the ${maxMb} MB limit. Please choose a smaller image.` };
  }
  if (input.declaredMime) {
    const normalized = input.declaredMime.trim().toLowerCase();
    if (normalized && !AVATAR_ALLOWED_MIME_TYPES.has(normalized)) {
      return { ok: false, error: "Only JPEG, PNG, and WebP photos are supported." };
    }
  }
  const detected = detectImageMimeFromMagicBytes(input.bytes);
  if (!detected) {
    return {
      ok: false,
      error: "File content is not a valid JPEG, PNG, or WebP image.",
    };
  }
  return { ok: true, detectedMime: detected };
}

export interface AvatarRateLimitRun {
  createdAt: string;
  status: "generated" | "selected" | "discarded" | "failed";
}

export interface AvatarRateLimitCheck {
  allowed: boolean;
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
  retryAfterSeconds: number | null;
  reason?: string;
}

export function checkAvatarRateLimit(input: {
  runs: readonly AvatarRateLimitRun[];
  nowMs?: number;
  dailyLimit?: number;
  monthlyLimit?: number;
}): AvatarRateLimitCheck {
  const nowMs = input.nowMs ?? Date.now();
  const dailyLimit = input.dailyLimit ?? DEFAULT_AVATAR_DAILY_LIMIT;
  const monthlyLimit = input.monthlyLimit ?? DEFAULT_AVATAR_MONTHLY_LIMIT;

  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const monthAgo = nowMs - 30 * 24 * 60 * 60 * 1000;

  /* Failed runs do not burn the coach's quota. */
  const billableTimestamps = input.runs
    .filter((r) => r.status !== "failed")
    .map((r) => Date.parse(r.createdAt))
    .filter((ms) => Number.isFinite(ms) && ms <= nowMs + 60_000)
    .sort((a, b) => a - b);

  const dayRuns = billableTimestamps.filter((ms) => ms >= dayAgo);
  const monthRuns = billableTimestamps.filter((ms) => ms >= monthAgo);

  if (dayRuns.length >= dailyLimit) {
    const oldestInWindow = dayRuns[0]!;
    const retryAfterSeconds = Math.max(60, Math.ceil((oldestInWindow + 24 * 60 * 60 * 1000 - nowMs) / 1000));
    return {
      allowed: false,
      dailyUsed: dayRuns.length,
      dailyLimit,
      monthlyUsed: monthRuns.length,
      monthlyLimit,
      retryAfterSeconds,
      reason: `Daily avatar generation limit reached (${dailyLimit} per 24 hours). Try again later.`,
    };
  }

  if (monthRuns.length >= monthlyLimit) {
    const oldestInMonth = monthRuns[0]!;
    const retryAfterSeconds = Math.max(60, Math.ceil((oldestInMonth + 30 * 24 * 60 * 60 * 1000 - nowMs) / 1000));
    return {
      allowed: false,
      dailyUsed: dayRuns.length,
      dailyLimit,
      monthlyUsed: monthRuns.length,
      monthlyLimit,
      retryAfterSeconds,
      reason: `Monthly avatar generation limit reached (${monthlyLimit} per 30 days).`,
    };
  }

  return {
    allowed: true,
    dailyUsed: dayRuns.length,
    dailyLimit,
    monthlyUsed: monthRuns.length,
    monthlyLimit,
    retryAfterSeconds: null,
  };
}

export function canEditCoachAvatar(input: {
  viewerSignedIn: boolean;
  viewerDiscordId: string | null;
  viewerIsCommissioner: boolean;
  targetDiscordId: string;
}): boolean {
  if (!input.viewerSignedIn || !input.viewerDiscordId) return false;
  if (input.viewerIsCommissioner) return true;
  return input.viewerDiscordId === input.targetDiscordId;
}

export const DEFAULT_AVATAR_LEAGUE_DAILY_IMAGE_BUDGET = 30;

export function leagueDailyImageBudget(env: Record<string, string | undefined> = process.env): number {
  const raw = env.AVATAR_LEAGUE_DAILY_IMAGE_BUDGET?.trim();
  const parsed = raw ? Number(raw) : NaN;
  if (Number.isInteger(parsed) && parsed > 0) return parsed;
  return DEFAULT_AVATAR_LEAGUE_DAILY_IMAGE_BUDGET;
}

export interface AvatarReservationRun {
  id: string;
  coachId: string;
  createdAt: string;
  status: AvatarRateLimitRun["status"];
  imageCount: number;
}

function runOrder(a: AvatarReservationRun, b: AvatarReservationRun): number {
  const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (diff !== 0 && Number.isFinite(diff)) return diff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Decides whether a reservation row that was already inserted may proceed.
 * Runs are ordered by creation time, so when concurrent requests all insert first,
 * only the earliest reservations inside each limit are allowed.
 */
export function evaluateAvatarReservation(input: {
  reservationId: string;
  coachId: string;
  leagueRuns: readonly AvatarReservationRun[];
  reservedImages: number;
  nowMs?: number;
  dailyLimit?: number;
  monthlyLimit?: number;
  leagueDailyImageBudget?: number;
}): { allowed: boolean; reason?: string; retryAfterSeconds?: number } {
  const nowMs = input.nowMs ?? Date.now();
  const dailyLimit = input.dailyLimit ?? DEFAULT_AVATAR_DAILY_LIMIT;
  const monthlyLimit = input.monthlyLimit ?? DEFAULT_AVATAR_MONTHLY_LIMIT;
  const budget = input.leagueDailyImageBudget ?? DEFAULT_AVATAR_LEAGUE_DAILY_IMAGE_BUDGET;
  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const monthAgo = nowMs - 30 * 24 * 60 * 60 * 1000;

  const billable = input.leagueRuns
    .filter((r) => r.status !== "failed" || r.id === input.reservationId)
    .filter((r) => Number.isFinite(Date.parse(r.createdAt)))
    .slice()
    .sort(runOrder);

  const coachMonth = billable.filter(
    (r) => r.coachId === input.coachId && Date.parse(r.createdAt) >= monthAgo,
  );
  const coachDay = coachMonth.filter((r) => Date.parse(r.createdAt) >= dayAgo);
  const dayIndex = coachDay.findIndex((r) => r.id === input.reservationId);
  const monthIndex = coachMonth.findIndex((r) => r.id === input.reservationId);

  if (dayIndex === -1 || monthIndex === -1) {
    return { allowed: false, reason: "Avatar generation reservation was not recorded. Try again." };
  }
  if (dayIndex >= dailyLimit) {
    return {
      allowed: false,
      reason: "Daily avatar generation limit reached (" + dailyLimit + " per 24 hours). Try again later.",
    };
  }
  if (monthIndex >= monthlyLimit) {
    return {
      allowed: false,
      reason: "Monthly avatar generation limit reached (" + monthlyLimit + " per 30 days).",
    };
  }

  let imagesBefore = 0;
  for (const r of billable) {
    if (r.id === input.reservationId) break;
    if (Date.parse(r.createdAt) >= dayAgo) {
      imagesBefore += r.id === input.reservationId ? 0 : Math.max(0, r.imageCount);
    }
  }
  if (imagesBefore + input.reservedImages > budget) {
    return {
      allowed: false,
      reason:
        "League daily avatar image budget limit reached (" + budget + " images per 24 hours). Try again tomorrow.",
    };
  }
  return { allowed: true };
}
