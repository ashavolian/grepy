import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { sendPromptToAgent } from "@/lib/agent-manager";
import { resetBufferForNewTurn, addOutputLine, getBufferSync } from "@/lib/chat-buffer";
import { getHeadSha } from "@/lib/worktree-manager";

const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB decoded
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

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

  const { message, model, enabledMcps, mode, images } = await req.json();
  if (!message && (!images || images.length === 0)) {
    return NextResponse.json({ error: "Message required" }, { status: 400 });
  }

  if (images !== undefined && images !== null) {
    if (!Array.isArray(images) || images.length > MAX_IMAGES) {
      return NextResponse.json(
        { error: `Too many images: maximum ${MAX_IMAGES} allowed` },
        { status: 400 }
      );
    }
    for (const img of images) {
      if (typeof img.data !== "string") {
        return NextResponse.json({ error: "Invalid image data" }, { status: 400 });
      }
      // base64 length * 3/4 ≈ decoded byte size
      if (img.data.length * 0.75 > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { error: `Image too large: maximum ${MAX_IMAGE_BYTES / (1024 * 1024)}MB per image` },
          { status: 400 }
        );
      }
      if (!ALLOWED_IMAGE_TYPES.includes(img.media_type)) {
        return NextResponse.json(
          { error: `Unsupported image type: ${img.media_type}` },
          { status: 400 }
        );
      }
    }
  }

  // Capture HEAD before this turn so we can revert to it later
  const commitShaBefore = getHeadSha(agent.worktreePath);

  const mcpList: string[] = Array.isArray(enabledMcps) ? enabledMcps : [];

  // Reset turn-specific state but keep outputLines history
  resetBufferForNewTurn(id);

  // Track which model is being used for this turn
  if (model) {
    const buf = getBufferSync(id);
    buf.currentModel = model;
  }

  // Inject the user message into the buffer so it's part of the
  // persistent conversation log (survives page refreshes and server restarts).
  // Store the commitShaBefore so we can revert if the user wants to undo.
  const displayMessage = message || (images && images.length > 0 ? `[${images.length} image${images.length > 1 ? 's' : ''}]` : "");
  const messageId = await addOutputLine(id, `> ${displayMessage}`, "user", { commitShaBefore });

  // Store the message ID on the buffer so the agent manager can update it with commitSha
  if (messageId) {
    const buf = getBufferSync(id);
    (buf as any).currentUserMessageId = messageId;
  }

  try {
    const logMsg = message || (images?.length ? `[${images.length} image(s)]` : "(empty)");
    console.log(`[chat] sending prompt to agent ${id}: "${logMsg.slice(0, 50)}..."${mcpList.length ? ` mcps=[${mcpList.join(",")}]` : ""}${mode ? ` mode=${mode}` : ""}`);
    await sendPromptToAgent(id, message, model, mode, mcpList, images);
    console.log(`[chat] prompt sent successfully`);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error(`[chat] ERROR:`, err.message || err);
    return NextResponse.json(
      { error: err.message || "Failed to send message" },
      { status: 500 }
    );
  }
}