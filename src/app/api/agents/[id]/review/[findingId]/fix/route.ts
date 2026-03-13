import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { updateFindingStatus, streamFix, resolveFixModel } from "@/lib/review/orchestrator";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string; findingId: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { id, findingId } = await params;
  const agent = await prisma.agent.findUnique({ where: { id } });

  if (!agent || agent.userId !== session.user.id) {
    return new Response("Not found", { status: 404 });
  }

  // Mark as approved (fire-and-forget — streamFix will update status to "fixing" anyway)
  updateFindingStatus(id, findingId, "approved").catch(() => {});

  const encoder = new TextEncoder();
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();

  // Resolve which model will be used so the client can display it
  const resolvedModel = await resolveFixModel();

  // Run the streaming loop in the background so the response starts flushing immediately
  (async () => {
    try {
      console.log(`[fix] Starting fix for finding ${findingId} with model ${resolvedModel}`);
      // Send the model name as the first event so the UI can display it
      await writer.write(encoder.encode(`data: ${JSON.stringify({ model: resolvedModel })}\n\n`));
      for await (const chunk of streamFix(findingId, agent.worktreePath)) {
        await writer.write(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      }
      console.log(`[fix] Fix completed for finding ${findingId}`);
      await writer.write(encoder.encode(`data: [DONE]\n\n`));
    } catch (err: any) {
      console.error(`[fix] Fix failed for finding ${findingId}:`, err.message || err);
      await writer.write(encoder.encode(`data: ${JSON.stringify({ error: err.message })}\n\n`));
    } finally {
      await writer.close();
    }
  })();

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
