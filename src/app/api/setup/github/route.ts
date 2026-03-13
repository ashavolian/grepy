import { NextResponse } from "next/server";
import { setSetting } from "@/lib/settings";

export async function POST(req: Request) {
  try {
    const { token, owner, repo } = await req.json();

    if (token) await setSetting("github.token", token, true);
    if (owner) await setSetting("github.owner", owner);
    if (repo) await setSetting("github.repo", repo);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to save" },
      { status: 500 }
    );
  }
}
