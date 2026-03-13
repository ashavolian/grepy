import { NextResponse } from "next/server";
import { setSetting } from "@/lib/settings";

export async function POST(req: Request) {
  try {
    const { mode, domain } = await req.json();

    if (mode === "domain" && domain) {
      await setSetting("public.domain", domain);
    }

    await setSetting("public.mode", mode || "local");

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to save" },
      { status: 500 }
    );
  }
}
