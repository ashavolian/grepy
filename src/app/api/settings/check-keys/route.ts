import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { checkEncryptionHealth } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const brokenKeys = await checkEncryptionHealth();
  return NextResponse.json({ ok: brokenKeys.length === 0, brokenKeys });
}
