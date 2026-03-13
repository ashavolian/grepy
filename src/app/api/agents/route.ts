import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { createAgent } from "@/lib/agent-manager";
import { getSetting } from "@/lib/settings";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sortBy = (await getSetting("agents.sortBy")) || "created";
  const orderBy =
    sortBy === "alphabetical"
      ? { name: "asc" as const }
      : sortBy === "lastUsed"
        ? { lastUsedAt: "desc" as const }
        : { createdAt: "desc" as const }; // "created" and "manual" both fall back to createdAt

  const agents = await prisma.agent.findMany({
    where: { userId: session.user.id, parentAgentId: null },
    orderBy,
    include: {
      repo: {
        select: { id: true, name: true, fullName: true, owner: true, repoName: true },
      },
    },
  });

  return NextResponse.json({ agents, sortBy });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { name, branchName, repoId, autoName } = await req.json();

    if (!name) {
      return NextResponse.json(
        { error: "Agent name is required" },
        { status: 400 }
      );
    }

    const agentId = await createAgent({
      name,
      engine: "anthropic",
      userId: session.user.id,
      branchName,
      repoId,
      autoName: !!autoName,
    });

    const agent = await prisma.agent.findUnique({
      where: { id: agentId },
      include: {
        repo: {
          select: { id: true, name: true, fullName: true, owner: true, repoName: true },
        },
      },
    });
    return NextResponse.json({ agent }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to create agent" },
      { status: 500 }
    );
  }
}
