import { NextResponse } from "next/server";
import {
  getFlowSession,
  deleteFlowSession,
  createVerificationToken,
} from "@/lib/github-device";
import { prisma } from "@/lib/db";
import { setSetting } from "@/lib/settings";

export async function POST(req: Request) {
  const { flowId } = await req.json();

  const session = getFlowSession(flowId);
  if (!session) {
    return NextResponse.json(
      { status: "error", error: "Invalid or expired flow" },
      { status: 400 }
    );
  }

  const clientId = process.env.GITHUB_CLIENT_ID!;

  // Ask GitHub whether the user has authorized yet
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      device_code: session.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });

  const data = await res.json();

  /* ---------- Still waiting ---------- */
  if (data.error === "authorization_pending") {
    return NextResponse.json({ status: "pending" });
  }

  if (data.error === "slow_down") {
    return NextResponse.json({
      status: "pending",
      interval: (session.interval || 5) + 5,
    });
  }

  /* ---------- Expired / other error ---------- */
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

  /* ---------- Success — we have an access_token ---------- */
  const accessToken: string = data.access_token;
  deleteFlowSession(flowId);

  // Fetch GitHub profile
  const profileRes = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const profile = await profileRes.json();

  // Fetch primary email if not public
  let email: string | undefined = profile.email;
  if (!email) {
    const emailsRes = await fetch("https://api.github.com/user/emails", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const emails: { email: string; primary: boolean }[] =
      await emailsRes.json();
    email = (emails.find((e) => e.primary) ?? emails[0])?.email;
  }

  if (!email) {
    return NextResponse.json({
      status: "error",
      error: "Could not retrieve an email from your GitHub account",
    });
  }

  const githubId = String(profile.id);
  const name: string = profile.name || profile.login;
  const image: string | undefined = profile.avatar_url;

  // Find existing user by GitHub id or email
  let dbUser = await prisma.user.findFirst({
    where: { OR: [{ githubId }, { email }] },
  });

  if (!dbUser) {
    // Only allow user creation during initial setup (zero users in DB)
    const userCount = await prisma.user.count();
    if (userCount > 0) {
      return NextResponse.json({
        status: "error",
        error: "Sign-in not allowed. Only the owner can log in.",
      });
    }

    // First-time setup — create owner account
    dbUser = await prisma.user.create({
      data: { email, githubId, name, image, role: "admin" },
    });

    await setSetting("auth.method", "github");
  } else {
    // Update / link GitHub info
    await prisma.user.update({
      where: { id: dbUser.id },
      data: {
        githubId,
        name: name || dbUser.name,
        image: image || dbUser.image,
      },
    });
  }

  // Persist token + username for GitHub API calls elsewhere in the app
  await setSetting("github.token", accessToken, true);
  if (profile.login) {
    await setSetting("github.username", profile.login);
  }

  // Issue a single-use verification token the client can trade for a session
  const verificationToken = createVerificationToken(dbUser.id);

  return NextResponse.json({ status: "authorized", verificationToken });
}
