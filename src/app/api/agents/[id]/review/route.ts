import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { startReview, getSession, cancelReview } from "@/lib/review/orchestrator";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const reviewSession = await getSession(id);
  if (!reviewSession) {
    return NextResponse.json({ status: "idle", findings: [], promptsSelected: [], reviewers: [], progress: { completed: 0, total: 0 } });
  }

  return NextResponse.json(reviewSession);
}

export async function POST(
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
    const reviewSession = await startReview(id, agent.worktreePath);
    return NextResponse.json(reviewSession);
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to start review" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  await cancelReview(id);
  return NextResponse.json({ status: "idle" });
}
