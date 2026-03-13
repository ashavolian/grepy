import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getBranchDiff } from "@/lib/worktree-manager";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const agent = await prisma.agent.findUnique({ where: { id } });

  if (!agent || agent.userId !== session.user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const diff = await getBranchDiff(agent.worktreePath);
    return NextResponse.json({ diff, branch: agent.branchName });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to get diff" },
      { status: 500 }
    );
  }
}
