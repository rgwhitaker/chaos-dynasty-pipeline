import { NextResponse } from "next/server";
import { requireCommissioner } from "@/lib/auth/commissioner";
import {
  commissionerOverrideGameResult,
  commissionerOverridePickemPick,
  commissionerOverrideSurvivorPick,
  commissionerResetWeek,
  commissionerSetSurvivorStrikes,
  commissionerSetWeekStatus,
  loadCommissionerPickemState,
  type PickemPickMode,
  type PickemPickSide,
  type PickemWeekStatus,
  type SurvivorPickResultStatus,
} from "@/lib/pickem";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  try {
    const url = new URL(request.url);
    const weekParam = url.searchParams.get("week");
    const requestedWeek = weekParam !== null && /^\d+$/.test(weekParam) ? Number(weekParam) : undefined;
    const state = await loadCommissionerPickemState(requestedWeek);
    return NextResponse.json(state, { headers: NO_STORE });
  } catch (error) {
    console.error("Failed to load commissioner Pick'em state", error);
    return NextResponse.json({ error: "Could not load Pick'em admin state." }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(request: Request) {
  const auth = await requireCommissioner(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: NO_STORE });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400, headers: NO_STORE });
  }

  const payload = body as Record<string, unknown>;
  const action = typeof payload.action === "string" ? payload.action : "";

  try {
    if (action === "set_survivor_strikes") {
      const maxStrikes = Number(payload.maxStrikes);
      if (!Number.isInteger(maxStrikes) || maxStrikes < 1 || maxStrikes > 5) {
        return NextResponse.json({ error: "maxStrikes must be between 1 and 5." }, { status: 400, headers: NO_STORE });
      }
      const allowTeamReuse = typeof payload.allowTeamReuse === "boolean" ? payload.allowTeamReuse : undefined;
      const settings = await commissionerSetSurvivorStrikes(auth.discordUserId, maxStrikes, allowTeamReuse);
      return NextResponse.json({ ok: true, settings }, { headers: NO_STORE });
    }

    if (action === "override_game_result") {
      const weekIndex = Number(payload.weekIndex);
      const gameKey = Number(payload.gameKey);
      const homeScore = Number(payload.homeScore);
      const awayScore = Number(payload.awayScore);
      if (
        !Number.isInteger(weekIndex) ||
        !Number.isInteger(gameKey) ||
        !Number.isInteger(homeScore) ||
        !Number.isInteger(awayScore) ||
        homeScore < 0 ||
        awayScore < 0
      ) {
        return NextResponse.json({ error: "Valid weekIndex, gameKey, homeScore, and awayScore are required." }, { status: 400, headers: NO_STORE });
      }
      await commissionerOverrideGameResult({ weekIndex, gameKey, homeScore, awayScore });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "override_pick") {
      const weekIndex = Number(payload.weekIndex);
      const gameKey = Number(payload.gameKey);
      const discordUserId = typeof payload.discordUserId === "string" ? payload.discordUserId.trim() : "";
      const pickedSide: PickemPickSide | null =
        payload.pickedSide === "home" || payload.pickedSide === "away" ? payload.pickedSide : null;
      const pickMode: PickemPickMode | undefined =
        payload.pickMode === "ats" || payload.pickMode === "straight" ? payload.pickMode : undefined;
      if (!Number.isInteger(weekIndex) || !Number.isInteger(gameKey) || !discordUserId || !pickedSide) {
        return NextResponse.json({ error: "Valid weekIndex, gameKey, discordUserId, and pickedSide are required." }, { status: 400, headers: NO_STORE });
      }
      await commissionerOverridePickemPick({ weekIndex, gameKey, discordUserId, pickedSide, pickMode });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "override_survivor_pick") {
      const weekIndex = Number(payload.weekIndex);
      const discordUserId = typeof payload.discordUserId === "string" ? payload.discordUserId.trim() : "";
      const allowed: SurvivorPickResultStatus[] = ["pending", "survived", "eliminated", "void"];
      const resultStatus = allowed.includes(payload.resultStatus as SurvivorPickResultStatus)
        ? (payload.resultStatus as SurvivorPickResultStatus)
        : null;
      const strikesAdded = Number(payload.strikesAdded) === 1 ? 1 : 0;
      if (!Number.isInteger(weekIndex) || !discordUserId || !resultStatus) {
        return NextResponse.json({ error: "Valid weekIndex, discordUserId, and resultStatus are required." }, { status: 400, headers: NO_STORE });
      }
      await commissionerOverrideSurvivorPick({ weekIndex, discordUserId, resultStatus, strikesAdded });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    if (action === "set_week_status") {
      const weekIndex = Number(payload.weekIndex);
      const validStatuses: PickemWeekStatus[] = ["open", "locked", "scored"];
      const status = validStatuses.includes(payload.status as PickemWeekStatus)
        ? (payload.status as PickemWeekStatus)
        : null;
      if (!Number.isInteger(weekIndex) || !status) {
        return NextResponse.json({ error: "Valid weekIndex and status are required." }, { status: 400, headers: NO_STORE });
      }
      const week = await commissionerSetWeekStatus(weekIndex, status);
      return NextResponse.json({ ok: true, week }, { headers: NO_STORE });
    }

    if (action === "reset_week") {
      const weekIndex = Number(payload.weekIndex);
      if (!Number.isInteger(weekIndex) || weekIndex < 0) {
        return NextResponse.json({ error: "Valid weekIndex is required." }, { status: 400, headers: NO_STORE });
      }
      await commissionerResetWeek(weekIndex);
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400, headers: NO_STORE });
  } catch (error) {
    console.error("Commissioner Pick'em action failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Commissioner action failed." },
      { status: 500, headers: NO_STORE },
    );
  }
}
