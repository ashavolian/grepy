import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { updateFindingStatus, applyFix } from "@/lib/review/orchestrator";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; findingId: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, findingId } = await params;
  const agent = await prisma.agent.findUnique({ where: { id } });

  if (!agent || agent.userId !== session.user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await req.json();
  const { action } = body as { action: "approve" | "deny" };

  if (action === "deny") {
    const finding = await updateFindingStatus(id, findingId, "denied");
    if (!finding) {
      return NextResponse.json({ error: "Finding not found" }, { status: 404 });
    }
    return NextResponse.json({ finding });
  }

  if (action === "approve") {
    // Mark as approved, then start fixing
    await updateFindingStatus(id, findingId, "approved");
    const finding = await applyFix(id, findingId, agent.worktreePath);
    if (!finding) {
      return NextResponse.json({ error: "Finding not found" }, { status: 404 });
    }
    return NextResponse.json({ finding });
  }

  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
