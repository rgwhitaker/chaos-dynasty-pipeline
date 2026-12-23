import { NextResponse } from "next/server";
import logoData from "@/bot/ui/teamLogoData.json";

const LOGOS: Readonly<Record<string, string>> = logoData;

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const cleaned = slug.toLowerCase().replace(/[^a-z0-9-]/g, "");
  const encoded = LOGOS[cleaned];
  if (!encoded) {
    return new NextResponse("Not Found", { status: 404 });
  }
  const bytes = Buffer.from(encoded, "base64");
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
