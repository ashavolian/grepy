import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getRunningProcess, attachBufferListeners } from "@/lib/agent-manager";
import { getOrCreateBuffer } from "@/lib/chat-buffer";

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

  const proc = getRunningProcess(id);
  const buffer = await getOrCreateBuffer(id);

  // Log once per ~10 polls to avoid flooding (use a counter on the buffer)
  const pollCount = ((buffer as any)._pollCount || 0) + 1;
  (buffer as any)._pollCount = pollCount;
  if (pollCount <= 3 || pollCount % 20 === 0) {
    console.log(
      `[status] agent=${id} poll#${pollCount} proc=${!!proc} alive=${proc?.alive ?? "n/a"} pid=${proc?.pid ?? "none"} done=${buffer.done} hasMsg=${!!buffer.message} toolCalls=${buffer.toolCalls.length} fileChanges=${buffer.fileChanges.length}`
    );
  }

  // Ensure listeners are attached (idempotent).
  if (proc) {
    attachBufferListeners(id, proc);
  }

  // If the process is gone and the buffer never got a response,
  // just mark done silently so the frontend stops polling.
  if (!proc && !buffer.done && !buffer.message) {
    buffer.done = true;
  }

  return NextResponse.json(buffer);
}
