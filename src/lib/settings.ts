import { prisma } from "./db";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto";

const ALGORITHM = "aes-256-gcm";

function getEncryptionKey(): Buffer {
  const secret = process.env.NEXTAUTH_SECRET || "default-secret-change-me";
  return scryptSync(secret, "grepy-salt", 32);
}

function encrypt(text: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(16);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");
  return `${iv.toString("hex")}:${authTag}:${encrypted}`;
}

function decrypt(encryptedText: string): string {
  const key = getEncryptionKey();
  const [ivHex, authTagHex, encrypted] = encryptedText.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

export class EncryptionKeyMismatchError extends Error {
  constructor(key: string) {
    super(
      `Failed to decrypt "${key}". The encryption key has changed — please re-save your API key in Settings.`
    );
    this.name = "EncryptionKeyMismatchError";
  }
}

export async function getSetting(key: string): Promise<string | null> {
  const setting = await prisma.setting.findUnique({ where: { key } });
  if (!setting) return null;
  if (setting.encrypted) {
    try {
      return decrypt(setting.value);
    } catch (err: any) {
      // Only delete on authentication/integrity failures (key mismatch)
      if (err?.message?.includes("Unsupported state or unable to authenticate data")) {
        console.warn(`[settings] Clearing undecryptable key "${key}" (key mismatch) — re-save it in Settings.`);
        await prisma.setting.delete({ where: { key } });
      } else {
        console.error(`[settings] Failed to decrypt "${key}":`, err?.message);
      }
      return null;
    }
  }
  return setting.value;
}

export async function setSetting(
  key: string,
  value: string,
  isEncrypted = false
): Promise<void> {
  const storedValue = isEncrypted ? encrypt(value) : value;
  await prisma.setting.upsert({
    where: { key },
    update: { value: storedValue, encrypted: isEncrypted },
    create: { key, value: storedValue, encrypted: isEncrypted },
  });
}

export async function deleteSetting(key: string): Promise<void> {
  await prisma.setting.deleteMany({ where: { key } });
}

export async function getAllSettings(): Promise<Record<string, string>> {
  const settings = await prisma.setting.findMany();
  const result: Record<string, string> = {};
  for (const s of settings) {
    if (s.encrypted) {
      try {
        result[s.key] = decrypt(s.value);
      } catch {
        // Mark as empty so the UI can detect stale keys
        result[s.key] = "";
      }
    } else {
      result[s.key] = s.value;
    }
  }
  return result;
}

/**
 * Check whether all encrypted settings can be decrypted with the current key.
 * Returns the keys that failed decryption (empty array = all healthy).
 */
export async function checkEncryptionHealth(): Promise<string[]> {
  const settings = await prisma.setting.findMany({ where: { encrypted: true } });
  const broken: string[] = [];
  for (const s of settings) {
    try {
      decrypt(s.value);
    } catch {
      broken.push(s.key);
    }
  }
  return broken;
}

export async function isSetupComplete(): Promise<boolean> {
  const val = await getSetting("setup.completed");
  return val === "true";
}

// Sensitive keys that should be encrypted
const SENSITIVE_KEYS = [
  "github.token",
  "ai.apiKey",
];

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.some((sk) => key === sk || key.endsWith(".apiKey") || key.endsWith(".token"));
}
