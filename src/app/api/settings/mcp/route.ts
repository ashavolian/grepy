import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getSetting, setSetting } from "@/lib/settings";

export interface MCPServerEntry {
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  oauth?: { clientId?: string; clientSecret?: string; scope?: string } | false;
  disabled?: boolean;
}

const SETTINGS_KEY = "mcp.servers";
const DEFAULTS_KEY = "mcp.defaults";

async function getServers(): Promise<Record<string, MCPServerEntry>> {
  const raw = await getSetting(SETTINGS_KEY);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function getDefaults(): Promise<string[]> {
  const raw = await getSetting(DEFAULTS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const servers = await getServers();
  const defaults = await getDefaults();
  return NextResponse.json({ mcpServers: servers, defaults });
}

export async function PUT(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();

    // Update default MCPs
    if (body.defaults !== undefined) {
      await setSetting(DEFAULTS_KEY, JSON.stringify(body.defaults));
      return NextResponse.json({ success: true });
    }

    // Full replace of all servers
    if (body.mcpServers !== undefined) {
      await setSetting(SETTINGS_KEY, JSON.stringify(body.mcpServers));
      return NextResponse.json({ success: true });
    }

    // Single server upsert
    if (body.name && body.server) {
      const servers = await getServers();
      servers[body.name] = body.server;
      await setSetting(SETTINGS_KEY, JSON.stringify(servers));
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to save" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { name } = await req.json();
    if (!name) {
      return NextResponse.json({ error: "Missing server name" }, { status: 400 });
    }

    const servers = await getServers();
    delete servers[name];
    await setSetting(SETTINGS_KEY, JSON.stringify(servers));

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to delete" },
      { status: 500 }
    );
  }
}
