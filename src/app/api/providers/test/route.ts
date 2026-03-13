import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getSetting } from "@/lib/settings";

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { type, apiKey, baseUrl, useSaved } = await req.json();

  // Validate provider type
  const ALLOWED_TYPES = ["anthropic", "openai", "openai-compat"];
  if (!ALLOWED_TYPES.includes(type)) {
    return NextResponse.json({ ok: false, error: "Invalid provider type" });
  }

  // If no key provided but useSaved is true, look up the stored key
  let resolvedKey = apiKey;
  if (!resolvedKey && useSaved) {
    const settingKey = type === "anthropic"
      ? "ai.provider.Anthropic.apiKey"
      : `ai.provider.${type}.apiKey`;
    resolvedKey = await getSetting(settingKey);
  }

  if (!resolvedKey && type !== "openai-compat") {
    return NextResponse.json({ ok: false, error: "No API key provided" });
  }

  try {
    if (type === "anthropic") {
      // Actually call Anthropic to validate the key
      const res = await fetch("https://api.anthropic.com/v1/models", {
        headers: {
          "x-api-key": resolvedKey,
          "anthropic-version": "2023-06-01",
        },
        signal: AbortSignal.timeout(10000),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return NextResponse.json({
          ok: false,
          error: data.error?.message || `Anthropic returned ${res.status}`,
        });
      }

      return NextResponse.json({ ok: true });
    }

    // openai-compat
    if (!baseUrl) {
      return NextResponse.json({ ok: false, error: "No base URL configured" });
    }

    // Validate baseUrl to prevent SSRF
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return NextResponse.json({ ok: false, error: "Base URL must use HTTP(S)" });
    }

    // Block private/loopback IPs to prevent SSRF
    const hostname = parsed.hostname.toLowerCase();
    const isPrivate =
      hostname === "localhost" ||
      hostname === "[::1]" ||
      /^127\./.test(hostname) ||
      /^10\./.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^169\.254\./.test(hostname);
    if (isPrivate) {
      return NextResponse.json({ ok: false, error: "Base URL must not point to a private/loopback address" });
    }

    const res = await fetch(`${baseUrl}/models`, {
      headers: resolvedKey ? { Authorization: `Bearer ${resolvedKey}` } : {},
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      return NextResponse.json({
        ok: false,
        error: `Provider returned ${res.status}`,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({
      ok: false,
      error: err.name === "TimeoutError" ? "Connection timed out" : (err.message || "Connection failed"),
    });
  }
}
