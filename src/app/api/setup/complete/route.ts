import { NextResponse } from "next/server";
import { setSetting } from "@/lib/settings";

export async function POST() {
  await setSetting("setup.completed", "true");
  return NextResponse.json({ success: true });
}
