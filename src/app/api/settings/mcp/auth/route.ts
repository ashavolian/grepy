import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getOAuthStatus,
  startOAuthFlow,
  disconnectOAuth,
} from "@/lib/mcp-oauth";
import { getSetting } from "@/lib/settings";

/**
 * GET /api/settings/mcp/auth?name=ServerName
 * Check OAuth connection status for an MCP server.
 */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const name = url.searchParams.get("name");
  if (!name) {
    return NextResponse.json({ error: "Missing server name" }, { status: 400 });
  }

  const status = await getOAuthStatus(name);
  return NextResponse.json(status);
}

/**
 * POST /api/settings/mcp/auth
 * Start OAuth flow or disconnect.
 * Body: { name, server, action?: "connect" | "disconnect" }
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { name, server, action } = body;
  if (!name) {
    return NextResponse.json({ error: "Missing server name" }, { status: 400 });
  }

  // Handle disconnect
  if (action === "disconnect") {
    await disconnectOAuth(name);
    return NextResponse.json({ ok: true, message: "Disconnected" });
  }

  // Start OAuth flow
  if (!server?.url) {
    return NextResponse.json(
      { error: "Server URL is required for OAuth" },
      { status: 400 }
    );
  }

  try {
    // Determine the callback URL
    const appUrl = await getAppBaseUrl(req);
    const callbackUrl = `${appUrl}/api/settings/mcp/auth/callback`;

    const oauthConfig = server.oauth || {};

    const { authUrl } = await startOAuthFlow(
      name,
      server.url,
      callbackUrl,
      oauthConfig.clientId,
      oauthConfig.clientSecret,
      oauthConfig.scope
    );

    return NextResponse.json({
      ok: true,
      authUrl,
      message: "Redirecting to OAuth provider...",
    });
  } catch (err: any) {
    console.error(`[mcp-oauth] Error starting flow for "${name}":`, err.message);
    return NextResponse.json({
      ok: false,
      error: err.message || "Failed to start OAuth flow",
    });
  }
}

/**
 * Determine the base URL of this app for OAuth callbacks.
 */
async function getAppBaseUrl(req: Request): Promise<string> {
  // Check for explicit setting
  const configured = await getSetting("app.baseUrl");
  if (configured) return configured.replace(/\/$/, "");

  // Derive from request headers
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  return `${proto}://${host}`;
}
