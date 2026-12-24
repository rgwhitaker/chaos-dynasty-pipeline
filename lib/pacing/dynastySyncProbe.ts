import type {
  DynastyClient,
  MembersResponse,
  RosterPlayer,
  SyncRun,
} from "cfb27-dynasty";
import { isPlayableWeek } from "@/lib/pacing/phaseThrottle";
import type { GateObservation, WeekSyncGateRow } from "@/lib/pacing/syncGate";

export interface DynastySyncProbe {
  /** Fresh read of cached Dynasty API members + recent sync runs. */
  readCurrent(): Promise<{ members: MembersResponse; syncRuns: SyncRun[] }>;
  /** Read recent sync runs from GET /v1/sync. */
  listSyncRuns(): Promise<SyncRun[]>;
  /** Observe weekly sync status and data readiness for a waiting gate. */
  checkReadiness(
    gate: WeekSyncGateRow,
    options?: { expectedUserTeamKeys?: readonly number[]; existingMembers?: MembersResponse },
  ): Promise<GateObservation>;
}

function isNotSyncedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { status?: number; statusCode?: number; code?: string; message?: string };
  if (err.status === 404 || err.statusCode === 404) return true;
  if (typeof err.code === "string" && err.code.toLowerCase().includes("not_synced")) return true;
  if (typeof err.message === "string" && /\b404\b|not[_\s-]?synced/i.test(err.message)) return true;
  return false;
}

export function deriveRosterPeriodByTeamKey(
  players: readonly RosterPlayer[],
): Map<number, number> {
  const map = new Map<number, number>();
  for (const player of players) {
    const prev = map.get(player.team_key);
    if (prev === undefined || player.period_id > prev) {
      map.set(player.team_key, player.period_id);
    }
  }
  return map;
}

/**
 * Single adapter isolating Dynasty API sync reads.
 * If the provider ships an on-demand light/weekly sync trigger later, only this adapter changes.
 */
export function createDynastySyncProbe(client: Pick<
  DynastyClient,
  "listMembers" | "listSyncRuns" | "listSchedule" | "listRosters"
>): DynastySyncProbe {
  return {
    async readCurrent() {
      const [members, syncRes] = await Promise.all([
        client.listMembers(undefined, { timeoutMs: 10_000 }),
        client.listSyncRuns({ timeoutMs: 10_000 }),
      ]);
      return { members, syncRuns: syncRes.data ?? [] };
    },

    async listSyncRuns() {
      const res = await client.listSyncRuns({ timeoutMs: 10_000 });
      return res.data ?? [];
    },

    async checkReadiness(gate, options) {
      const [syncRes, membersRes] = await Promise.all([
        client.listSyncRuns({ timeoutMs: 10_000 }),
        options?.existingMembers
          ? Promise.resolve(options.existingMembers)
          : client.listMembers(undefined, { timeoutMs: 10_000 }),
      ]);

      const syncRuns = syncRes.data ?? [];
      const snapshotPeriodId = membersRes.period?.id ?? null;

      const expectedUserTeamKeys = options?.expectedUserTeamKeys ?? (
        (membersRes.data ?? [])
          .filter((m) => m.team_key != null)
          .map((m) => m.team_key as number)
      );

      let scheduleGameCount: number | null = null;
      let scheduleNotSynced = false;
      if (isPlayableWeek(gate.weekIndex)) {
        try {
          const sched = await client.listSchedule({ season: gate.seasonYear }, { timeoutMs: 10_000 });
          scheduleGameCount = sched.data?.length ?? 0;
        } catch (error) {
          if (isNotSyncedError(error)) {
            scheduleNotSynced = true;
          } else {
            throw error;
          }
        }
      }

      let rosterPeriodByTeamKey = new Map<number, number>();
      let rosterNotSynced = false;
      try {
        const rosters = await client.listRosters(
          { season: gate.seasonYear, scope: "user" },
          { timeoutMs: 10_000 },
        );
        rosterPeriodByTeamKey = deriveRosterPeriodByTeamKey(rosters.data ?? []);
      } catch (error) {
        if (isNotSyncedError(error)) {
          rosterNotSynced = true;
        } else {
          throw error;
        }
      }

      return {
        syncRuns,
        snapshotPeriodId,
        scheduleGameCount,
        scheduleNotSynced,
        rosterPeriodByTeamKey,
        expectedUserTeamKeys,
        rosterNotSynced,
      };
    },
  };
}
