import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { deleteAgent, getAgentRepoContext } from "@/lib/agent-manager";
import { getPullRequest } from "@/lib/github";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  let agent = await prisma.agent.findUnique({
    where: { id },
    include: {
      repo: {
        select: { id: true, name: true, fullName: true, owner: true, repoName: true },
      },
    },
  });

  if (!agent || agent.userId !== session.user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Sync PR merged status from GitHub if there's a PR and it's not already marked merged
  if (agent.prNumber && !agent.prMerged) {
    try {
      const repoCtx = await getAgentRepoContext(id);
      if (repoCtx) {
        const pr = await getPullRequest(agent.prNumber, repoCtx);
        if (pr.merged) {
          await prisma.agent.update({
            where: { id },
            data: { prMerged: true },
          });
          agent = { ...agent, prMerged: true };
        }
      }
    } catch {
      // Non-critical — just serve cached DB value
    }
  }

  return NextResponse.json({ agent });
}

export async function PATCH(
  req: Request,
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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const updates: Record<string, unknown> = {};

  if (body.mcpConfig !== undefined) {
    updates.mcpConfig = body.mcpConfig;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  }

  const updated = await prisma.agent.update({
    where: { id },
    data: updates,
  });

  return NextResponse.json({ agent: updated });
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
  const agent = await prisma.agent.findUnique({ where: { id } });

  if (!agent || agent.userId !== session.user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await deleteAgent(id);
  return NextResponse.json({ success: true });
}
