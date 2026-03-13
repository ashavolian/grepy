import { NextResponse } from "next/server";
import { handleOAuthCallback } from "@/lib/mcp-oauth";

/**
 * GET /api/settings/mcp/auth/callback?code=...&state=...
 * OAuth 2.1 callback — exchanges authorization code for tokens.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (error) {
    const desc = url.searchParams.get("error_description") || error;
    return new NextResponse(renderHTML("Authorization Failed", desc, false), {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
  }

  if (!code || !state) {
    return new NextResponse(
      renderHTML("Invalid Callback", "Missing code or state parameter.", false),
      { status: 400, headers: { "Content-Type": "text/html" } }
    );
  }

  const result = await handleOAuthCallback(code, state);

  if (result.success) {
    return new NextResponse(
      renderHTML(
        "Connected!",
        `MCP server "${result.serverName}" is now authorized. You can close this tab.`,
        true
      ),
      { status: 200, headers: { "Content-Type": "text/html" } }
    );
  }

  return new NextResponse(
    renderHTML(
      "Authorization Failed",
      result.error || "Unknown error during token exchange.",
      false
    ),
    { status: 200, headers: { "Content-Type": "text/html" } }
  );
}

function renderHTML(title: string, message: string, success: boolean): string {
  const color = success ? "#22c55e" : "#ef4444";
  const icon = success ? "✓" : "✕";
  return `<!DOCTYPE html>
<html>
<head><title>${title}</title>
<style>
  body { font-family: system-ui, sans-serif; display: flex; align-items: center;
         justify-content: center; min-height: 100vh; margin: 0;
         background: #0a0a0a; color: #fafafa; }
  .card { text-align: center; padding: 2rem; border-radius: 12px;
          border: 1px solid #333; max-width: 400px; }
  .icon { font-size: 3rem; color: ${color}; margin-bottom: 1rem; }
  h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
  p { color: #999; font-size: 0.875rem; margin: 0; }
</style>
</head>
<body>
  <div class="card">
    <div class="icon">${icon}</div>
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
  <script>setTimeout(() => window.close(), ${success ? 3000 : 10000})</script>
</body>
</html>`;
}
