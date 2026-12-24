import { NextResponse } from "next/server";
import {
  rejectClientOwnershipFields,
  requireDepthChartCoach,
} from "@/lib/depthChart/access";
import {
  getDepthChartState,
  saveManualDepthChart,
} from "@/lib/depthChart/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, private" };

export async function GET(request: Request) {
  const auth = await requireDepthChartCoach(request, { mutation: false });
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const result = await getDepthChartState(auth);
    return NextResponse.json(result.body, {
      status: result.status,
      headers: { ...NO_STORE_HEADERS, ...(result.headers ?? {}) },
    });
  } catch (error) {
    console.error("Failed to load depth chart", error);
    return NextResponse.json(
      { error: "Could not load depth chart." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function PUT(request: Request) {
  const auth = await requireDepthChartCoach(request, { mutation: true });
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: auth.status, headers: NO_STORE_HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const ownershipError = rejectClientOwnershipFields(body);
  if (ownershipError) {
    return NextResponse.json(
      { error: ownershipError },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const payload = body && typeof body === "object" ? (body as Record<string, unknown>) : {};

  try {
    const result = await saveManualDepthChart(auth, {
      slots: payload.slots,
      version: payload.version,
    });
    return NextResponse.json(result.body, {
      status: result.status,
      headers: { ...NO_STORE_HEADERS, ...(result.headers ?? {}) },
    });
  } catch (error) {
    console.error("Failed to save depth chart", error);
    return NextResponse.json(
      { error: "Could not save depth chart." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
