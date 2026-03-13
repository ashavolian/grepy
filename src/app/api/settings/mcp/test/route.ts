import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { spawn } from "child_process";

/**
 * POST /api/settings/mcp/test
 *
 * Tests connectivity to an MCP server.
 *  - Remote (url):   Sends HTTP GET/OPTIONS and checks for a response.
 *                     For OAuth servers, reports that auth is needed.
 *  - Local (command): Spawns the process briefly and checks it doesn't
 *                     immediately crash.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { server } = await req.json();
    if (!server) {
      return NextResponse.json(
        { error: "Missing server config" },
        { status: 400 }
      );
    }

    const { command, args, url, env, oauth } = server as {
      command?: string;
      args?: string[];
      url?: string;
      env?: Record<string, string>;
      oauth?: Record<string, string> | false;
    };

    const isOAuth = oauth !== undefined && oauth !== false;

    // Remote server — check HTTP connectivity
    if (url) {
      return await testRemoteServer(url, isOAuth);
    }

    // Local server — spawn briefly and check it starts
    if (command) {
      return await testLocalServer(command, args || [], env || {});
    }

    return NextResponse.json(
      { error: "Server has no URL or command" },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err.message || "Test failed" },
      { status: 200 }
    );
  }
}

async function testRemoteServer(
  url: string,
  isOAuth = false,
): Promise<NextResponse> {
  // Unauthenticated request
  const result = await fetchWithTimeout(url);

  if (result.error) {
    if (result.aborted) {
      return NextResponse.json({
        ok: true,
        message: "Server reachable (streaming endpoint)",
      });
    }
    return NextResponse.json({
      ok: false,
      error: `Connection failed: ${result.error}`,
    });
  }

  // OAuth servers return 401 when not authenticated — that's expected
  if (result.status === 401 && isOAuth) {
    return NextResponse.json({
      ok: true,
      needsAuth: true,
      message: "Server reachable — needs authentication",
      status: result.status,
    });
  }

  // Non-OAuth 401
  if (result.status === 401) {
    return NextResponse.json({
      ok: false,
      needsAuth: true,
      message: "Server requires authentication",
      status: result.status,
    });
  }

  return NextResponse.json({
    ok: true,
    message: `Server reachable (HTTP ${result.status})`,
    status: result.status,
  });
}

async function fetchWithTimeout(
  url: string,
  extraHeaders?: Record<string, string>
): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  aborted?: boolean;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Accept: "text/event-stream, application/json, */*",
        ...extraHeaders,
      },
    });
    clearTimeout(timeout);
    return { ok: res.ok, status: res.status };
  } catch (err: any) {
    clearTimeout(timeout);
    if (err.name === "AbortError") {
      return { ok: true, aborted: true };
    }
    return { ok: false, error: err.message || "unreachable" };
  }
}

function testLocalServer(
  command: string,
  args: string[],
  env: Record<string, string>
): Promise<NextResponse> {
  return new Promise((resolve) => {
    const timeout = 10000;
    let settled = false;
    let stderr = "";

    const proc = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...env },
      timeout,
    });

    const timer = setTimeout(() => {
      // If the process is still running after the timeout, it means it
      // started successfully (MCP servers are long-running).
      if (!settled) {
        settled = true;
        proc.kill("SIGTERM");
        resolve(
          NextResponse.json({
            ok: true,
            message: "Server started successfully",
            pid: proc.pid,
          })
        );
      }
    }, 5000);

    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8").slice(0, 500);
    });

    proc.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(
          NextResponse.json({
            ok: false,
            error: `Failed to start: ${err.message}`,
          })
        );
      }
    });

    proc.on("exit", (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (code === 0 || signal === "SIGTERM") {
          resolve(
            NextResponse.json({
              ok: true,
              message: "Server started and exited cleanly",
            })
          );
        } else {
          resolve(
            NextResponse.json({
              ok: false,
              error: `Exited with code ${code}${stderr ? `: ${stderr.trim().slice(0, 200)}` : ""}`,
            })
          );
        }
      }
    });
  });
}
