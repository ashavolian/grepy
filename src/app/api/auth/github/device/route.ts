import { NextResponse } from "next/server";
import { storeFlowSession } from "@/lib/github-device";

export async function POST() {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json(
      { error: "GitHub OAuth is not configured (GITHUB_CLIENT_ID missing)" },
      { status: 500 }
    );
  }

  const res = await fetch("https://github.com/login/device/code", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      scope: "read:user user:email repo",
    }),
  });

  const data = await res.json();

  if (data.error) {
    return NextResponse.json(
      { error: data.error_description || data.error },
      { status: 400 }
    );
  }

  // Keep the device_code server-side; give the client a reference id
  const flowId = crypto.randomUUID();
  storeFlowSession(flowId, data.device_code, data.expires_in, data.interval);

  return NextResponse.json({
    flowId,
    userCode: data.user_code,
    verificationUri: data.verification_uri,
    expiresIn: data.expires_in,
    interval: data.interval,
  });
}
