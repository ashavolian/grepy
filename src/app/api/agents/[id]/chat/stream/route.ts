import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getRunningProcess, attachBufferListeners, getAgentEmitter } from "@/lib/agent-manager";
import { getOrCreateBuffer } from "@/lib/chat-buffer";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { id } = await params;
  const agent = await prisma.agent.findUnique({ where: { id } });

  if (!agent || agent.userId !== session.user.id) {
    return new Response("Not found", { status: 404 });
  }

  // Ensure listeners are attached
  const proc = getRunningProcess(id);
  if (proc) {
    attachBufferListeners(id, proc);
  }

  // Load buffer (including persisted messages) before starting stream
  const buffer = await getOrCreateBuffer(id);

  const emitter = getAgentEmitter(id);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      function send(data: Record<string, unknown>) {
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // Stream closed
          cleanup();
        }
      }

      // Send initial state (buffer already loaded above)
      send({
        type: "init",
        outputLines: buffer.outputLines,
        message: buffer.message,
        done: buffer.done,
        fileChanges: buffer.fileChanges,
        toolCalls: buffer.toolCalls,
        usage: buffer.usage,
      });

      // Heartbeat to keep connection alive
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: heartbeat\n\n`));
        } catch {
          cleanup();
        }
      }, 15000);

      // Event handlers
      function onMessage(data: { content: string; isGenerating: boolean; metaLine?: string }) {
        send({
          type: "message",
          content: data.content,
          isGenerating: data.isGenerating,
          ...(data.metaLine ? { metaLine: data.metaLine } : {}),
        });
      }

      function onOutput(data: { line: string }) {
        send({ type: "output", line: data.line });
      }

      function onToolCall(data: Record<string, unknown>) {
        send({ type: "tool_call", ...data });
      }

      function onFileChange(data: Record<string, unknown>) {
        send({ type: "file_change", ...data });
      }

      function onThinking(data: { content: string; isThinking: boolean }) {
        send({ type: "thinking", content: data.content, isThinking: data.isThinking });
      }

      function onRawEvent(data: Record<string, unknown>) {
        // Don't spread `data` — it has its own `type` field that would
        // overwrite the SSE message type. Nest it explicitly instead.
        send({
          type: "raw_event",
          eventType: data.type,
          payload: data.payload,
          timestamp: data.timestamp,
        });
      }

      function onUsage(data: Record<string, unknown>) {
        send({ type: "usage", ...data });
      }

      function onExit() {
        send({ type: "exit" });
      }

      function onError(data: { message: string }) {
        send({ type: "error", message: data.message });
      }

      emitter.on("message", onMessage);
      emitter.on("output", onOutput);
      emitter.on("tool_call", onToolCall);
      emitter.on("file_change", onFileChange);
      emitter.on("thinking", onThinking);
      emitter.on("raw_event", onRawEvent);
      emitter.on("usage", onUsage);
      emitter.on("exit", onExit);
      emitter.on("error", onError);

      function cleanup() {
        clearInterval(heartbeat);
        emitter.off("message", onMessage);
        emitter.off("output", onOutput);
        emitter.off("tool_call", onToolCall);
        emitter.off("file_change", onFileChange);
        emitter.off("thinking", onThinking);
        emitter.off("raw_event", onRawEvent);
        emitter.off("usage", onUsage);
        emitter.off("exit", onExit);
        emitter.off("error", onError);
      }

      // Cleanup when client disconnects
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // Already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
