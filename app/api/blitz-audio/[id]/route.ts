import { serveBlitzAudio } from "@/lib/blitzRoom/audioProxy";
import { getSupabaseServiceClient, hasSupabaseServiceCredentials } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!hasSupabaseServiceCredentials()) {
    return new Response(request.method === "HEAD" ? null : "Audio temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const { id } = await context.params;
  const response = await serveBlitzAudio(getSupabaseServiceClient(), request, id);
  if (request.method === "HEAD" && response.body) {
    await response.body.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  }
  return response;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handle(request, context);
}

export async function HEAD(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handle(request, context);
}
