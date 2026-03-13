import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ensureBootstrapped } from "@/lib/bootstrap";

// Verifies the current session is backed by a real user in the DB
// and checks which setup steps have already been completed.
export async function GET() {
  try {
    // For managed instances: bootstrap user + GitHub token from control plane
    const bootstrapToken = await ensureBootstrapped();

    const session = await auth();
    if (!session?.user?.id) {
      // If bootstrap just created a user, return a token so the client can auto-signin
      if (bootstrapToken) {
        return NextResponse.json({
          valid: false,
          authenticated: false,
          bootstrapToken,
        });
      }
      return NextResponse.json({ valid: false, authenticated: false });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
    });

    if (!user) {
      return NextResponse.json({ valid: false, authenticated: false });
    }

    // Fetch all settings in one query to check step completion
    const settings = await prisma.setting.findMany({
      where: {
        key: {
          in: [
            "github.token",
            "repo.path",
            "ai.providers",
            "ai.provider.Anthropic.apiKey",
            "models",
            "defaultModel",
            "public.mode",
          ],
        },
      },
    });

    const settingMap = new Map(settings.map((s) => [s.key, s.value]));

    // Engine is configured if any provider has an API key saved.
    // Check by looking at all settings matching "ai.provider.%.apiKey" pattern.
    const anyProviderKey = settings.some((s) =>
      s.key.startsWith("ai.provider.") && s.key.endsWith(".apiKey") && !!s.value
    );

    return NextResponse.json({
      valid: true,
      authenticated: true,
      githubConnected: settingMap.has("github.token"),
      repoConfigured: settingMap.has("repo.path"),
      engineConfigured: anyProviderKey,
      modelsConfigured: settingMap.has("defaultModel"),
      urlConfigured: settingMap.has("public.mode"),
    });
  } catch {
    return NextResponse.json({ valid: false, authenticated: false });
  }
}
