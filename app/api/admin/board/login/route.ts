import { adminJson } from "@/lib/adminBoard/auth";

export const dynamic = "force-dynamic";

function retired() {
  return adminJson(
    { error: "Password login is retired. Sign in with Discord instead." },
    { status: 410 },
  );
}

export async function GET() {
  return retired();
}

export async function POST() {
  return retired();
}
