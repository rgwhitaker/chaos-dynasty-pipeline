/**
 * Run order coordination between the Daily Drive and the Blitz Room episode.
 *
 * The sync gate starts the Daily Drive without awaiting it, so the gate and sync are never
 * held up. When the Blitz episode is generated, it waits here for that period's edition:
 * it uses an edition that is already published, waits while one is being generated, and
 * gives up after a bounded wait. Any miss means the episode uses today's packet unchanged.
 */

export type DailyDriveRunState = "running" | "published" | "skipped" | "failed";

export interface DailyDriveEditionStatusLike {
  status: "generating" | "published" | "failed";
}

interface RunRecord {
  state: DailyDriveRunState;
  updatedAt: number;
}

const RUN_TTL_MS = 60 * 60_000;
const runs = new Map<string, RunRecord>();

export const DEFAULT_BLITZ_DAILY_DRIVE_WAIT_MS = 10 * 60_000;
export const DEFAULT_BLITZ_DAILY_DRIVE_GRACE_MS = 20_000;
export const DEFAULT_BLITZ_DAILY_DRIVE_POLL_MS = 5_000;

export function dailyDriveRunKey(leagueId: number, season: number, periodId: number): string {
  return leagueId + ":" + season + ":" + periodId;
}

export function markDailyDriveRun(key: string, state: DailyDriveRunState, now = Date.now()): void {
  runs.set(key, { state, updatedAt: now });
}

export function getDailyDriveRun(key: string, now = Date.now()): DailyDriveRunState | undefined {
  const rec = runs.get(key);
  if (!rec) return undefined;
  if (now - rec.updatedAt > RUN_TTL_MS) {
    runs.delete(key);
    return undefined;
  }
  return rec.state;
}

export function resetDailyDriveRunsForTests(): void {
  runs.clear();
}

function envMs(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function getBlitzDailyDriveWaitMs(): number {
  return envMs("BLITZ_DAILY_DRIVE_WAIT_MS", DEFAULT_BLITZ_DAILY_DRIVE_WAIT_MS);
}

export function getBlitzDailyDriveGraceMs(): number {
  return envMs("BLITZ_DAILY_DRIVE_GRACE_MS", DEFAULT_BLITZ_DAILY_DRIVE_GRACE_MS);
}

export type DailyDriveWaitOutcome = "published" | "failed" | "skipped" | "timeout" | "not_started";

export interface DailyDriveWaitResult<E> {
  outcome: DailyDriveWaitOutcome;
  edition?: E;
  waitedMs: number;
}

export interface DailyDriveWaitOptions<E extends DailyDriveEditionStatusLike> {
  key: string;
  loadEdition: () => Promise<E | undefined>;
  timeoutMs?: number;
  graceMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Wait for the period's Daily Drive edition.
 * - published: returned right away, or as soon as it publishes.
 * - generating, or marked running by the gate: poll until published, failed, or timeout.
 * - failed: stop right away.
 * - no row and no run recorded: the edition may be skipped or not started yet, so allow a
 *   short grace window, then fall back.
 */
export async function waitForDailyDriveEdition<E extends DailyDriveEditionStatusLike>(
  options: DailyDriveWaitOptions<E>,
): Promise<DailyDriveWaitResult<E>> {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = options.timeoutMs ?? getBlitzDailyDriveWaitMs();
  const graceMs = Math.min(options.graceMs ?? getBlitzDailyDriveGraceMs(), timeoutMs);
  const pollMs = Math.max(1, options.pollMs ?? DEFAULT_BLITZ_DAILY_DRIVE_POLL_MS);
  const start = now();

  for (;;) {
    let edition: E | undefined;
    try {
      edition = await options.loadEdition();
    } catch {
      edition = undefined;
    }
    const elapsed = now() - start;
    if (edition?.status === "published") return { outcome: "published", edition, waitedMs: elapsed };
    if (edition?.status === "failed") return { outcome: "failed", waitedMs: elapsed };

    const run = getDailyDriveRun(options.key, now());
    if (run === "failed") return { outcome: "failed", waitedMs: elapsed };
    if (run === "skipped" && edition?.status !== "generating") return { outcome: "skipped", waitedMs: elapsed };

    const inProgress = edition?.status === "generating" || run === "running";
    if (inProgress) {
      if (elapsed >= timeoutMs) return { outcome: "timeout", waitedMs: elapsed };
    } else if (elapsed >= graceMs) {
      return { outcome: "not_started", waitedMs: elapsed };
    }
    const remaining = (inProgress ? timeoutMs : graceMs) - elapsed;
    await sleep(Math.max(1, Math.min(pollMs, remaining)));
  }
}

/**
 * Record the outcome of a Daily Drive run once it settles, based on the stored edition.
 */
export function settleDailyDriveRun(
  key: string,
  edition: DailyDriveEditionStatusLike | undefined,
  now = Date.now(),
): DailyDriveRunState {
  const state: DailyDriveRunState =
    edition?.status === "published"
      ? "published"
      : edition?.status === "failed"
        ? "failed"
        : edition?.status === "generating"
          ? "running"
          : "skipped";
  markDailyDriveRun(key, state, now);
  return state;
}
