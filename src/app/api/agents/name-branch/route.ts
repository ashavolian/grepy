import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getActionModel, getActionPrompt } from "@/lib/action-models";
import { callModel } from "@/lib/llm";

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { agentId, message, repoName } = await req.json();

    if (!message?.trim()) {
      return NextResponse.json(
        { error: "Message is required" },
        { status: 400 }
      );
    }

    const model = await getActionModel("nameBranch");
    const systemPrompt = await getActionPrompt("nameBranch");

    const userContent = repoName
      ? `Repository: ${repoName}\n\nMessage: ${message.trim()}`
      : message.trim();

    const result = await callModel({
      model,
      system: systemPrompt,
      messages: [{ role: "user", content: userContent }],
      maxTokens: 1024,
      reasoningEffort: "none",
    });

    // Sanitize: take first line, strip whitespace, enforce kebab-case
    const raw = result.trim().split("\n")[0].trim();
    const branchName = raw
      .replace(/[^a-zA-Z0-9/\-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+/, "")
      .replace(/-$/, "")
      .toLowerCase();

    if (!branchName) {
      return NextResponse.json(
        { error: "Could not generate a valid branch name" },
        { status: 422 }
      );
    }

    // If an agentId was provided, update the agent's name in the database
    if (agentId && branchName) {
      const agent = await prisma.agent.findUnique({ where: { id: agentId } });
      if (agent && agent.userId === session.user.id) {
        await prisma.agent.update({
          where: { id: agentId },
          data: { name: branchName, autoName: false },
        });
      }
    }

    return NextResponse.json({ branchName });
  } catch (err: any) {
    console.error("[name-branch] Failed:", err);
    return NextResponse.json(
      { error: err.message || "Failed to generate branch name" },
      { status: 500 }
    );
  }
}
