/**
 * GitHub Device Flow helpers.
 *
 * Uses in-memory Maps that are fine for a single-instance self-hosted app.
 * Flow sessions live until they expire (GitHub default ~15 min).
 * Verification tokens are single-use and expire after 60 seconds.
 */

interface DeviceFlowSession {
  deviceCode: string;
  expiresAt: number;
  interval: number;
}

interface VerificationEntry {
  userId: string;
  expiresAt: number;
}

const g = globalThis as unknown as {
  _ghFlowSessions?: Map<string, DeviceFlowSession>;
  _ghVerificationTokens?: Map<string, VerificationEntry>;
};
if (!g._ghFlowSessions) g._ghFlowSessions = new Map();
if (!g._ghVerificationTokens) g._ghVerificationTokens = new Map();

const flowSessions = g._ghFlowSessions;
const verificationTokens = g._ghVerificationTokens;

// Housekeeping — called on every write to keep the maps tidy
function cleanup() {
  const now = Date.now();
  for (const [k, v] of flowSessions) {
    if (v.expiresAt < now) flowSessions.delete(k);
  }
  for (const [k, v] of verificationTokens) {
    if (v.expiresAt < now) verificationTokens.delete(k);
  }
}

/* ---------- Flow sessions ---------- */

export function storeFlowSession(
  flowId: string,
  deviceCode: string,
  expiresIn: number,
  interval: number
) {
  cleanup();
  flowSessions.set(flowId, {
    deviceCode,
    expiresAt: Date.now() + expiresIn * 1000,
    interval,
  });
}

export function getFlowSession(flowId: string): DeviceFlowSession | null {
  const s = flowSessions.get(flowId);
  if (!s || s.expiresAt < Date.now()) {
    flowSessions.delete(flowId);
    return null;
  }
  return s;
}

export function deleteFlowSession(flowId: string) {
  flowSessions.delete(flowId);
}

/* ---------- Verification tokens ---------- */

export function createVerificationToken(userId: string): string {
  cleanup();
  const token = crypto.randomUUID();
  verificationTokens.set(token, {
    userId,
    expiresAt: Date.now() + 60_000, // 60 s
  });
  return token;
}

/** Consume a token (single-use). Returns the userId or null. */
export function consumeVerificationToken(token: string): string | null {
  const entry = verificationTokens.get(token);
  verificationTokens.delete(token);
  if (!entry || entry.expiresAt < Date.now()) return null;
  return entry.userId;
}
