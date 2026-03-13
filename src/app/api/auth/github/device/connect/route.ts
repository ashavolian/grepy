import { NextResponse } from "next/server";
import { getFlowSession, deleteFlowSession } from "@/lib/github-device";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { setSetting } from "@/lib/settings";

/**
 * Connect-mode poll: links GitHub to an already-authenticated user
 * (used by the setup GitHub step, not by the login page).
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { flowId } = await req.json();

  const flow = getFlowSession(flowId);
  if (!flow) {
    return NextResponse.json(
      { status: "error", error: "Invalid or expired flow" },
      { status: 400 }
    );
  }

  const clientId = process.env.GITHUB_CLIENT_ID!;

  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      device_code: flow.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });

  const data = await res.json();

  if (data.error === "authorization_pending") {
    return NextResponse.json({ status: "pending" });
  }
  if (data.error === "slow_down") {
    return NextResponse.json({
      status: "pending",
      interval: (flow.interval || 5) + 5,
    });
  }
  if (data.error === "expired_token") {
    deleteFlowSession(flowId);
    return NextResponse.json({ status: "expired" });
  }
  if (data.error) {
    deleteFlowSession(flowId);
    return NextResponse.json({
      status: "error",
      error: data.error_description || data.error,
    });
  }

  // Success
  const accessToken: string = data.access_token;
  deleteFlowSession(flowId);

  // Fetch profile
  const profileRes = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const profile = await profileRes.json();

  // Link GitHub to the current user
  await prisma.user.update({
    where: { id: session.user.id },
    data: {
      githubId: String(profile.id),
      name: profile.name || profile.login || undefined,
      image: profile.avatar_url || undefined,
    },
  });

  // Store token + username
  await setSetting("github.token", accessToken, true);
  if (profile.login) {
    await setSetting("github.username", profile.login);
  }

  return NextResponse.json({
    status: "connected",
    username: profile.login,
  });
}
