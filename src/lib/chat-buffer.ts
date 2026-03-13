// In-memory buffer for engine events per agent with database persistence

import { prisma } from "./db";

export interface UsageData {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalCost: number;
}

interface ChatBuffer {
  message: { content: string } | null;
  toolCalls: any[];
  fileChanges: any[];
  outputLines: string[];
  done: boolean;
  initialized: boolean; // Track if we've loaded from DB
  usage: UsageData | null;
  currentModel: string | null; // Model used for the current turn
}

// Persist buffers across Next.js HMR
const globalForBuffers = globalThis as unknown as {
  messageBuffers: Map<string, ChatBuffer> | undefined;
};
const messageBuffers =
  globalForBuffers.messageBuffers ?? new Map<string, ChatBuffer>();
if (process.env.NODE_ENV !== "production")
  globalForBuffers.messageBuffers = messageBuffers;

function createEmptyBuffer(): ChatBuffer {
  return {
    message: null,
    toolCalls: [],
    fileChanges: [],
    outputLines: [],
    done: false,
    initialized: false,
    usage: null,
    currentModel: null,
  };
}

/**
 * Get or create a buffer, loading persisted messages from the database.
 * This is an async operation - use getOrCreateBufferSync for synchronous access
 * when you know the buffer is already initialized.
 */
export async function getOrCreateBuffer(agentId: string): Promise<ChatBuffer> {
  if (!messageBuffers.has(agentId)) {
    messageBuffers.set(agentId, createEmptyBuffer());
  }
  
  const buf = messageBuffers.get(agentId)!;
  
  // Load persisted messages from database if not already initialized
  if (!buf.initialized) {
    try {
      const messages = await prisma.message.findMany({
        where: { agentId },
        orderBy: { createdAt: "asc" },
      });
      
      // Convert stored messages to output lines format
      buf.outputLines = messages.map((msg) => {
        if (msg.role === "user") {
          return `> ${msg.content}`;
        } else if (msg.role === "error") {
          return `error: ${msg.content}`;
        }
        return msg.content;
      });
      
      buf.initialized = true;
    } catch (err) {
      console.error(`[chat-buffer] Failed to load messages for agent ${agentId}:`, err);
      buf.initialized = true; // Mark as initialized to prevent retry loops
    }
  }
  
  return buf;
}

/**
 * Synchronous buffer access - use only when you know the buffer exists and is initialized.
 * Falls back to creating an empty buffer if not found.
 */
export function getBufferSync(agentId: string): ChatBuffer {
  if (!messageBuffers.has(agentId)) {
    messageBuffers.set(agentId, createEmptyBuffer());
  }
  return messageBuffers.get(agentId)!;
}

/**
 * Add a line to the output and persist it to the database.
 * Returns the created message ID (or null if persistence failed).
 */
export async function addOutputLine(
  agentId: string,
  line: string,
  role: "user" | "assistant" | "system" | "error" = "assistant",
  extra?: { commitShaBefore?: string | null }
): Promise<string | null> {
  const buf = getBufferSync(agentId);
  buf.outputLines.push(line);

  // Extract the actual content from the line
  let content = line;
  let actualRole = role;

  if (line.startsWith("> ")) {
    content = line.slice(2);
    actualRole = "user";
  } else if (line.startsWith("error: ")) {
    content = line.slice(7);
    actualRole = "error";
  }

  // Persist to database
  try {
    const msg = await prisma.message.create({
      data: {
        agentId,
        role: actualRole,
        content,
        ...(extra?.commitShaBefore ? { commitShaBefore: extra.commitShaBefore } : {}),
      },
    });
    return msg.id;
  } catch (err: any) {
    // Silently ignore FK constraint errors — happens when a subagent record is
    // deleted before its final events fire (expected for transient subagents).
    if (err?.code !== "P2003") {
      console.error(`[chat-buffer] Failed to persist message for agent ${agentId}:`, err);
    }
    return null;
  }
}

/**
 * Update the commitSha on a user message after a commit occurs during its turn.
 */
export async function setMessageCommitSha(
  messageId: string,
  commitSha: string
): Promise<void> {
  try {
    await prisma.message.update({
      where: { id: messageId },
      data: { commitSha },
    });
  } catch (err) {
    console.error(`[chat-buffer] Failed to update commitSha for message ${messageId}:`, err);
  }
}

export function updateBuffer(
  agentId: string,
  update: Partial<ChatBuffer>
): void {
  const buf = getBufferSync(agentId);
  Object.assign(buf, update);
}

/**
 * Reset turn-specific state for a new message, but keep outputLines
 * so conversation history is preserved across turns.
 */
export function resetBufferForNewTurn(agentId: string): void {
  const buf = getBufferSync(agentId);
  buf.message = null;
  buf.toolCalls = [];
  buf.fileChanges = [];
  buf.done = false;
  buf.currentModel = null;
}

/**
 * Fully clear the buffer and delete all persisted messages (e.g. when deleting an agent).
 */
export async function clearBuffer(agentId: string): Promise<void> {
  messageBuffers.delete(agentId);
  
  // Delete persisted messages
  try {
    await prisma.message.deleteMany({
      where: { agentId },
    });
  } catch (err) {
    console.error(`[chat-buffer] Failed to clear messages for agent ${agentId}:`, err);
  }
}

/**
 * Clear conversation history but keep the buffer structure.
 */
export async function clearConversation(agentId: string): Promise<void> {
  const buf = getBufferSync(agentId);
  buf.outputLines = [];
  buf.message = null;
  buf.toolCalls = [];
  buf.fileChanges = [];
  buf.done = false;
  
  // Delete persisted messages
  try {
    await prisma.message.deleteMany({
      where: { agentId },
    });
  } catch (err) {
    console.error(`[chat-buffer] Failed to clear conversation for agent ${agentId}:`, err);
  }
}
