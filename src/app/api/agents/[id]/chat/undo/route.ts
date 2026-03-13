import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getBufferSync } from "@/lib/chat-buffer";
import { getRunningProcess, interruptAgent, killSubagents } from "@/lib/agent-manager";
import { execFileSync } from "child_process";

export async function POST(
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

  const { messageId, revert } = await req.json();
  if (!messageId) {
    return NextResponse.json({ error: "messageId required" }, { status: 400 });
  }

  // Find the target message
  const message = await prisma.message.findUnique({ where: { id: messageId } });
  if (!message || message.agentId !== id) {
    return NextResponse.json({ error: "Message not found" }, { status: 404 });
  }

  if (message.role !== "user") {
    return NextResponse.json({ error: "Can only undo user messages" }, { status: 400 });
  }

  try {
    // Interrupt the parent agent and kill all running subagents
    interruptAgent(id);
    await killSubagents(id);

    // If reverting, reset git to the state before this message
    if (revert && message.commitShaBefore) {
      execFileSync("git", ["reset", "--hard", message.commitShaBefore], {
        cwd: agent.worktreePath,
        encoding: "utf-8",
        stdio: "pipe",
      });
    }

    // Delete this message and all messages after it
    await prisma.message.deleteMany({
      where: {
        agentId: id,
        createdAt: { gte: message.createdAt },
      },
    });

    // Rebuild the in-memory buffer from remaining messages
    const remaining = await prisma.message.findMany({
      where: { agentId: id },
      orderBy: { createdAt: "asc" },
    });

    const buf = getBufferSync(id);
    buf.outputLines = remaining.map((msg) => {
      if (msg.role === "user") return `> ${msg.content}`;
      if (msg.role === "error") return `error: ${msg.content}`;
      return msg.content;
    });

    // Sync the engine's in-memory conversation history to match the DB.
    // Count how many user turns remain so the engine can truncate properly.
    const remainingUserTurns = remaining.filter((m) => m.role === "user").length;
    const proc = getRunningProcess(id);
    if (proc && 'undoToTurn' in proc && typeof proc.undoToTurn === 'function') {
      proc.undoToTurn(remainingUserTurns);
    } else if (proc?.undoLastTurn) {
      proc.undoLastTurn();
    }

    return NextResponse.json({
      success: true,
      originalMessage: message.content,
      reverted: revert && !!message.commitShaBefore,
    });
  } catch (err: any) {
    console.error("[chat/undo] failed:", err);
    return NextResponse.json(
      { error: err.message || "Undo failed" },
      { status: 500 }
    );
  }
}
