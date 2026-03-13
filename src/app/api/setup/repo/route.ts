import { NextResponse } from "next/server";
import { setSetting } from "@/lib/settings";
import { existsSync } from "fs";
import { execSync } from "child_process";

export async function POST(req: Request) {
  try {
    const { repoPath, baseBranch } = await req.json();

    if (!repoPath) {
      return NextResponse.json(
        { error: "Repository path is required" },
        { status: 400 }
      );
    }

    if (!existsSync(repoPath)) {
      return NextResponse.json(
        { error: "Path does not exist" },
        { status: 400 }
      );
    }

    // Verify it's a git repo
    try {
      execSync("git rev-parse --git-dir", { cwd: repoPath, stdio: "pipe" });
    } catch {
      return NextResponse.json(
        { error: "Not a git repository" },
        { status: 400 }
      );
    }

    await setSetting("repo.path", repoPath);
    await setSetting("repo.baseBranch", baseBranch || "main");

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to save" },
      { status: 500 }
    );
  }
}
