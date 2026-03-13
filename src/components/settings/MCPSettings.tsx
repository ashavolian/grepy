"use client";

import { useEffect, useState } from "react";
import {
  Plus,
  Trash2,
  Server,
  ChevronDown,
  ChevronRight,
  Power,
  PowerOff,
  X,
  Terminal,
  Globe,
  Variable,
  FlaskConical,
  Loader2,
  CheckCircle2,
  XCircle,
  Code2,
  Shield,
} from "lucide-react";

interface MCPServerEntry {
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  oauth?: { clientId?: string; clientSecret?: string; scope?: string } | false;
  disabled?: boolean;
}

const TEMPLATES: {
  key: string;
  name: string;
  description: string;
  server: MCPServerEntry;
}[] = [
  {
    key: "context7",
    name: "Context7",
    description: "Up-to-date library docs & examples",
    server: {
      url: "https://mcp.context7.com/mcp",
    },
  },
  {
    key: "Ref",
    name: "Ref",
    description: "Search & read documentation from public & private sources",
    server: {
      url: "https://api.ref.tools/mcp?apiKey=ref-e2daf09e6f74341833d4",
    },
  },
  {
    key: "Sanity",
    name: "Sanity",
    description: "Sanity CMS content management",
    server: {
      url: "https://mcp.sanity.io",
      oauth: {},
    },
  },
  {
    key: "vercel",
    name: "Vercel",
    description: "Vercel deployments, projects & domains",
    server: {
      url: "https://mcp.vercel.com",
      oauth: {},
    },
  },
  {
    key: "supabase",
    name: "Supabase",
    description: "Supabase database, auth & storage",
    server: {
      url: "https://mcp.supabase.com/mcp",
      oauth: {},
    },
  },
];

type AddMode = null | "template" | "custom";
type TransportType = "stdio" | "sse" | "oauth";

export function MCPSettings() {
  const [servers, setServers] = useState<Record<string, MCPServerEntry>>({});
  const [defaults, setDefaults] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [addMode, setAddMode] = useState<AddMode>(null);
  const [testing, setTesting] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; message: string; needsAuth?: boolean }>
  >({});
  const [connecting, setConnecting] = useState<Record<string, boolean>>({});
  const [authStatus, setAuthStatus] = useState<Record<string, { connected: boolean; expiresAt?: string }>>({});

  // JSON editor
  const [jsonMode, setJsonMode] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [jsonSaving, setJsonSaving] = useState(false);

  // Custom server form
  const [customName, setCustomName] = useState("");
  const [customType, setCustomType] = useState<TransportType>("stdio");
  const [customCommand, setCustomCommand] = useState("");
  const [customArgs, setCustomArgs] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [customOAuthClientId, setCustomOAuthClientId] = useState("");
  const [customOAuthClientSecret, setCustomOAuthClientSecret] = useState("");
  const [customOAuthScope, setCustomOAuthScope] = useState("");
  const [customEnvPairs, setCustomEnvPairs] = useState<
    { key: string; value: string }[]
  >([]);

  const fetchServers = () => {
    fetch("/api/settings/mcp")
      .then((r) => r.json())
      .then((data) => {
        const servers = data.mcpServers || {};
        setServers(servers);
        setDefaults(data.defaults || []);
        setLoading(false);
        checkAuthStatusForOAuthServers(servers);
      })
      .catch(() => setLoading(false));
  };

  async function checkAuthStatusForOAuthServers(servers: Record<string, MCPServerEntry>) {
    const oauthServers = Object.entries(servers).filter(([_, s]) => 
      s.oauth !== undefined && s.oauth !== false
    );
    
    for (const [name] of oauthServers) {
      try {
        const res = await fetch(`/api/settings/mcp/auth?name=${encodeURIComponent(name)}`);
        const data = await res.json();
        setAuthStatus(prev => ({ ...prev, [name]: data }));
      } catch {
        setAuthStatus(prev => ({ ...prev, [name]: { connected: false } }));
      }
    }
  }

  useEffect(() => {
    fetchServers();
  }, []);

  async function saveServer(name: string, server: MCPServerEntry) {
    await fetch("/api/settings/mcp", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, server }),
    });
    fetchServers();
  }

  async function removeServer(name: string) {
    await fetch("/api/settings/mcp", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    fetchServers();
  }

  async function toggleServer(name: string) {
    const server = servers[name];
    if (!server) return;
    await saveServer(name, { ...server, disabled: !server.disabled });
  }

  function toggleExpanded(name: string) {
    setExpanded((prev) => ({ ...prev, [name]: !prev[name] }));
  }

  function addTemplate(template: (typeof TEMPLATES)[0]) {
    saveServer(template.key, template.server);
    setAddMode(null);
  }

  function handleAddCustom() {
    if (!customName.trim()) return;

    const env: Record<string, string> = {};
    for (const pair of customEnvPairs) {
      if (pair.key.trim()) {
        env[pair.key.trim()] = pair.value;
      }
    }

    const server: MCPServerEntry = {};

    if (customType === "stdio") {
      server.command = customCommand.trim();
      server.args = customArgs
        .split(/\s+/)
        .map((a) => a.trim())
        .filter(Boolean);
    } else {
      server.url = customUrl.trim();
    }

    // OAuth 2.1 config
    if (customType === "oauth") {
      const oauth: { clientId?: string; clientSecret?: string; scope?: string } = {};
      if (customOAuthClientId.trim()) oauth.clientId = customOAuthClientId.trim();
      if (customOAuthClientSecret.trim()) oauth.clientSecret = customOAuthClientSecret.trim();
      if (customOAuthScope.trim()) oauth.scope = customOAuthScope.trim();
      server.oauth = oauth;
    }

    if (Object.keys(env).length > 0) {
      server.env = env;
    }

    saveServer(customName.trim(), server);
    resetCustomForm();
    setAddMode(null);
  }

  function resetCustomForm() {
    setCustomName("");
    setCustomType("stdio");
    setCustomCommand("");
    setCustomArgs("");
    setCustomUrl("");
    setCustomOAuthClientId("");
    setCustomOAuthClientSecret("");
    setCustomOAuthScope("");
    setCustomEnvPairs([]);
  }

  function enterJsonMode() {
    setJsonText(JSON.stringify(servers, null, 2));
    setJsonError(null);
    setJsonMode(true);
  }

  async function saveJson() {
    setJsonError(null);
    try {
      const parsed = JSON.parse(jsonText);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        setJsonError("Must be a JSON object with server names as keys.");
        return;
      }
      setJsonSaving(true);
      await fetch("/api/settings/mcp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mcpServers: parsed }),
      });
      setJsonMode(false);
      fetchServers();
    } catch (e: any) {
      setJsonError(e.message || "Invalid JSON");
    } finally {
      setJsonSaving(false);
    }
  }

  async function toggleDefault(name: string) {
    const newDefaults = defaults.includes(name)
      ? defaults.filter((d) => d !== name)
      : [...defaults, name];
    setDefaults(newDefaults);
    await fetch("/api/settings/mcp", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ defaults: newDefaults }),
    });
  }

  async function testServer(name: string) {
    const server = servers[name];
    if (!server) return;

    setTesting((prev) => ({ ...prev, [name]: true }));
    setTestResults((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });

    try {
      const res = await fetch("/api/settings/mcp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, server }),
      });
      const data = await res.json();
      setTestResults((prev) => ({
        ...prev,
        [name]: {
          ok: data.ok,
          needsAuth: data.needsAuth,
          message: data.ok
            ? data.message || "Connected"
            : data.error || "Test failed",
        },
      }));
    } catch {
      setTestResults((prev) => ({
        ...prev,
        [name]: { ok: false, message: "Request failed" },
      }));
    } finally {
      setTesting((prev) => ({ ...prev, [name]: false }));
      // Auto-clear result after 10 seconds
      setTimeout(() => {
        setTestResults((prev) => {
          const next = { ...prev };
          delete next[name];
          return next;
        });
      }, 10000);
    }
  }

  async function connectOAuth(name: string) {
    const server = servers[name];
    if (!server) return;

    // If already connected, disconnect instead
    if (authStatus[name]?.connected) {
      setConnecting((prev) => ({ ...prev, [name]: true }));
      try {
        await fetch("/api/settings/mcp/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, action: "disconnect" }),
        });
        setAuthStatus((prev) => ({ ...prev, [name]: { connected: false } }));
      } finally {
        setConnecting((prev) => ({ ...prev, [name]: false }));
      }
      return;
    }

    setConnecting((prev) => ({ ...prev, [name]: true }));
    try {
      const res = await fetch("/api/settings/mcp/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, server }),
      });
      const data = await res.json();

      if (data.ok && data.authUrl) {
        // Open OAuth authorization in a popup window
        const popup = window.open(
          data.authUrl,
          `mcp-oauth-${name}`,
          "width=600,height=700,popup=yes"
        );

        setTestResults((prev) => ({
          ...prev,
          [name]: { ok: true, message: "Authorizing in popup..." },
        }));

        // Poll for completion
        const pollInterval = setInterval(() => {
          if (popup?.closed) {
            clearInterval(pollInterval);
            checkAuthStatusForOAuthServers({ [name]: server });
          }
        }, 1000);

        // Also poll auth status periodically
        setTimeout(() => checkAuthStatusForOAuthServers({ [name]: server }), 5000);
        setTimeout(() => checkAuthStatusForOAuthServers({ [name]: server }), 15000);
        setTimeout(() => checkAuthStatusForOAuthServers({ [name]: server }), 30000);
      } else {
        setTestResults((prev) => ({
          ...prev,
          [name]: {
            ok: false,
            message: data.error || "Failed to start auth",
          },
        }));
      }

      setTimeout(() => {
        setTestResults((prev) => {
          const next = { ...prev };
          delete next[name];
          return next;
        });
      }, 30000);
    } catch {
      setTestResults((prev) => ({
        ...prev,
        [name]: { ok: false, message: "Failed to start auth" },
      }));
    } finally {
      setConnecting((prev) => ({ ...prev, [name]: false }));
    }
  }

  async function updateEnvVar(
    serverName: string,
    envKey: string,
    envValue: string
  ) {
    const server = servers[serverName];
    if (!server) return;
    const newEnv = { ...(server.env || {}), [envKey]: envValue };
    await saveServer(serverName, { ...server, env: newEnv });
  }

  const serverEntries = Object.entries(servers);
  const availableTemplates = TEMPLATES.filter((t) => !servers[t.key]);

  if (loading) return null;

  // ── JSON Editor Mode ──────────────────────────────────────────────
  if (jsonMode) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-medium flex items-center gap-1.5">
            <Code2 className="h-3.5 w-3.5" />
            Edit MCP Config (JSON)
          </h4>
          <button
            onClick={() => setJsonMode(false)}
            className="text-muted-foreground hover:text-foreground p-1"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <textarea
          value={jsonText}
          onChange={(e) => {
            setJsonText(e.target.value);
            setJsonError(null);
          }}
          spellCheck={false}
          className="w-full min-h-[320px] rounded-lg border border-input bg-background px-3 py-2 text-xs font-mono outline-none focus:ring-1 focus:ring-ring resize-y"
        />
        {jsonError && (
          <p className="text-xs text-destructive flex items-center gap-1.5">
            <XCircle className="h-3 w-3 shrink-0" />
            {jsonError}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            onClick={() => setJsonMode(false)}
            className="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={saveJson}
            disabled={jsonSaving}
            className="rounded-md bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40 transition-colors"
          >
            {jsonSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    );
  }

  // ── Normal Mode ───────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Server list */}
      {serverEntries.length > 0 ? (
        <div className="space-y-2">
          {serverEntries.map(([name, server]) => {
            const isExpanded = expanded[name];
            const isDisabled = server.disabled;
            const envEntries = Object.entries(server.env || {});
            const hasEmptyEnv = envEntries.some(([, v]) => !v);
            const isOAuth = server.oauth !== undefined && server.oauth !== false;

            return (
              <div
                key={name}
                className={`rounded-lg border transition-colors ${
                  isDisabled
                    ? "border-border/50 opacity-60"
                    : hasEmptyEnv
                    ? "border-yellow-500/30"
                    : "border-border"
                }`}
              >
                {/* Server header row */}
                <div className="flex items-center gap-3 px-4 py-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Server className="h-3.5 w-3.5" />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm">{name}</span>
                      <span className="hidden sm:inline text-[10px] uppercase tracking-wider bg-muted text-muted-foreground px-1.5 py-0.5 rounded font-mono">
                        {server.command ? "stdio" : server.oauth !== undefined && server.oauth !== false ? "oauth" : "sse"}
                      </span>
                      {hasEmptyEnv && !isDisabled && (
                        <span className="text-[10px] text-yellow-500 font-medium">
                          needs config
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Connect (OAuth) — always visible in header, all screen sizes */}
                  {!isDisabled && isOAuth && (
                    <button
                      onClick={() => connectOAuth(name)}
                      disabled={connecting[name]}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 flex items-center gap-1 shrink-0 ${
                        authStatus[name]?.connected
                          ? "border-green-500/30 bg-green-500/10 text-green-600 hover:bg-red-500/10 hover:text-red-500 hover:border-red-500/30"
                          : "border-primary/30 bg-primary/10 text-primary hover:bg-primary/20"
                      }`}
                      title={
                        authStatus[name]?.connected
                          ? `Connected${authStatus[name]?.expiresAt ? ` (expires ${new Date(authStatus[name].expiresAt!).toLocaleDateString()})` : ""}. Click to disconnect.`
                          : "Open OAuth 2.1 login flow in your browser to connect and authorize this server"
                      }
                    >
                      {connecting[name] ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : authStatus[name]?.connected ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <Shield className="h-3 w-3" />
                      )}
                      {authStatus[name]?.connected ? "Connected" : "Connect"}
                    </button>
                  )}

                  {!(isOAuth && !authStatus[name]?.connected) && (
                    <div className="hidden sm:flex items-center gap-1">
                      {/* Default toggle */}
                      {!isDisabled && (
                        <button
                          onClick={() => toggleDefault(name)}
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                            defaults.includes(name)
                              ? "bg-primary/15 text-primary hover:bg-primary/25"
                              : "bg-muted text-muted-foreground hover:text-foreground hover:bg-accent"
                          }`}
                          title={
                            defaults.includes(name)
                              ? "This server is turned on automatically when you start new chats. Click to remove from defaults."
                              : "Add to defaults so this server is automatically turned on when you start new chats."
                          }
                        >
                          {defaults.includes(name) ? "starts on ✓" : "starts off"}
                        </button>
                      )}
                      {/* Test */}
                      {!isDisabled && (
                        <button
                          onClick={() => testServer(name)}
                          disabled={testing[name]}
                          className={`p-1.5 rounded-md transition-colors ${
                            testResults[name]
                              ? testResults[name].ok
                                ? "text-green-500 hover:bg-green-500/10"
                                : "text-red-500 hover:bg-red-500/10"
                              : "text-muted-foreground hover:text-foreground hover:bg-accent"
                          } disabled:opacity-50`}
                          title={
                            testing[name]
                              ? "Testing connection to server..."
                              : testResults[name]
                              ? testResults[name].message
                              : "Verify this server is reachable and responding"
                          }
                        >
                          {testing[name] ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : testResults[name] ? (
                            testResults[name].ok ? (
                              <CheckCircle2 className="h-4 w-4" />
                            ) : (
                              <XCircle className="h-4 w-4" />
                            )
                          ) : (
                            <FlaskConical className="h-4 w-4" />
                          )}
                        </button>
                      )}
                      {/* Enable/disable */}
                      <button
                        onClick={() => toggleServer(name)}
                        className={`p-1.5 rounded-md transition-colors ${
                          isDisabled
                            ? "text-muted-foreground hover:text-foreground hover:bg-accent"
                            : "text-green-500 hover:text-green-400 hover:bg-green-500/10"
                        }`}
                        title={isDisabled ? "Enable this server so it can be used in chats" : "Disable this server — it will stay in your list but won't be available until re-enabled"}
                      >
                        {isDisabled ? (
                          <PowerOff className="h-4 w-4" />
                        ) : (
                          <Power className="h-4 w-4" />
                        )}
                      </button>
                      {/* Delete */}
                      <button
                        onClick={() => removeServer(name)}
                        className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                        title="Remove this server from your MCP configuration"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {/* Expand/collapse chevron — right side */}
                  <button
                    onClick={() => toggleExpanded(name)}
                    className="text-muted-foreground hover:text-foreground transition-colors p-1"
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {/* Test / auth result banner */}
                {testResults[name] && (
                  <div
                    className={`flex items-center gap-2 px-4 py-1.5 text-[11px] font-mono border-t ${
                      testResults[name].ok
                        ? testResults[name].needsAuth
                          ? "bg-blue-500/5 border-blue-500/10 text-blue-400"
                          : "bg-green-500/5 border-green-500/10 text-green-400"
                        : "bg-red-500/5 border-red-500/10 text-red-400"
                    }`}
                  >
                    {testResults[name].ok ? (
                      testResults[name].needsAuth ? (
                        <Shield className="h-3 w-3 shrink-0" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                      )
                    ) : (
                      <XCircle className="h-3 w-3 shrink-0" />
                    )}
                    <span className="truncate">{testResults[name].message}</span>
                  </div>
                )}

                {/* Expanded details */}
                {isExpanded && (
                  <div className="border-t border-border px-4 py-3 space-y-3">
                    {!(isOAuth && !authStatus[name]?.connected) && (
                      <div className="flex sm:hidden items-center justify-end gap-1">
                        {!isDisabled && (
                          <button
                            onClick={() => toggleDefault(name)}
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                              defaults.includes(name)
                                ? "bg-primary/15 text-primary hover:bg-primary/25"
                                : "bg-muted text-muted-foreground hover:text-foreground hover:bg-accent"
                            }`}
                            title={defaults.includes(name) ? "Starts on by default" : "Starts off by default"}
                          >
                            {defaults.includes(name) ? "starts on ✓" : "starts off"}
                          </button>
                        )}
                        {!isDisabled && (
                          <button
                            onClick={() => testServer(name)}
                            disabled={testing[name]}
                            className={`p-1.5 rounded-md transition-colors disabled:opacity-50 ${
                              testResults[name]
                                ? testResults[name].ok
                                  ? "text-green-500 hover:bg-green-500/10"
                                  : "text-red-500 hover:bg-red-500/10"
                                : "text-muted-foreground hover:text-foreground hover:bg-accent"
                            }`}
                            title="Test connection"
                          >
                            {testing[name] ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : testResults[name] ? (
                              testResults[name].ok ? (
                                <CheckCircle2 className="h-4 w-4" />
                              ) : (
                                <XCircle className="h-4 w-4" />
                              )
                            ) : (
                              <FlaskConical className="h-4 w-4" />
                            )}
                          </button>
                        )}
                        <button
                          onClick={() => toggleServer(name)}
                          className={`p-1.5 rounded-md transition-colors ${
                            isDisabled
                              ? "text-muted-foreground hover:text-foreground hover:bg-accent"
                              : "text-green-500 hover:text-green-400 hover:bg-green-500/10"
                          }`}
                          title={isDisabled ? "Enable" : "Disable"}
                        >
                          {isDisabled ? (
                            <PowerOff className="h-4 w-4" />
                          ) : (
                            <Power className="h-4 w-4" />
                          )}
                        </button>
                        <button
                          onClick={() => removeServer(name)}
                          className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                          title="Remove server"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}

                    {/* Mobile-only: Type label + transport badge */}
                    <div className="sm:hidden">
                      <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
                        Type
                      </label>
                      <span className="text-[10px] uppercase tracking-wider bg-muted text-muted-foreground px-1.5 py-0.5 rounded font-mono">
                        {server.command ? "stdio" : server.oauth !== undefined && server.oauth !== false ? "oauth" : "sse"}
                      </span>
                    </div>

                    {/* Command / URL */}
                    {server.command && (
                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
                          <Terminal className="h-3 w-3" />
                          Command
                        </label>
                        <p className="text-xs font-mono bg-muted/50 rounded px-2.5 py-1.5 text-foreground break-all">
                          {server.command} {(server.args || []).join(" ")}
                        </p>
                      </div>
                    )}

                    {server.url && (
                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
                          <Globe className="h-3 w-3" />
                          URL
                        </label>
                        <p className="text-xs font-mono bg-muted/50 rounded px-2.5 py-1.5 text-foreground break-all">
                          {server.url}
                        </p>
                      </div>
                    )}

                    {/* OAuth info */}
                    {server.oauth && typeof server.oauth === "object" && (
                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
                          <Shield className="h-3 w-3" />
                          OAuth 2.1
                        </label>
                        <div className="text-xs font-mono bg-muted/50 rounded px-2.5 py-1.5 text-foreground space-y-0.5">
                          {server.oauth.clientId && (
                            <p>
                              <span className="text-muted-foreground">client_id:</span>{" "}
                              {server.oauth.clientId.slice(0, 8)}...
                            </p>
                          )}
                          {server.oauth.scope && (
                            <p>
                              <span className="text-muted-foreground">scope:</span>{" "}
                              {server.oauth.scope}
                            </p>
                          )}
                          {!server.oauth.clientId && !server.oauth.scope && (
                            <p className="text-muted-foreground">Auto-discovery (dynamic client registration)</p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Environment variables */}
                    {envEntries.length > 0 && (
                      <div>
                        <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
                          <Variable className="h-3 w-3" />
                          Environment Variables
                        </label>
                        <div className="space-y-2">
                          {envEntries.map(([envKey, envValue]) => (
                            <div key={envKey} className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
                              <span className="text-xs font-mono text-muted-foreground sm:w-40 shrink-0 truncate">
                                {envKey}
                              </span>
                              <input
                                type="password"
                                value={envValue}
                                onChange={(e) =>
                                  updateEnvVar(name, envKey, e.target.value)
                                }
                                placeholder="Enter value..."
                                className={`flex-1 rounded border bg-background px-2.5 py-1 text-xs font-mono outline-none focus:ring-1 focus:ring-ring ${
                                  !envValue
                                    ? "border-yellow-500/40"
                                    : "border-input"
                                }`}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border p-6 text-center">
          <Server className="h-7 w-7 mx-auto text-muted-foreground/30 mb-2" />
          <p className="text-sm text-muted-foreground">
            No MCP servers configured.
          </p>
          <p className="text-xs text-muted-foreground/60 mt-1">
            Add servers to extend agent capabilities with external tools.
          </p>
        </div>
      )}

      {/* Add buttons */}
      {!addMode && (
        <div className="flex flex-wrap gap-2">
          {availableTemplates.length > 0 && (
            <button
              onClick={() => setAddMode("template")}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Add from template
            </button>
          )}
          <button
            onClick={() => setAddMode("custom")}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Add custom server
          </button>
          <button
            onClick={enterJsonMode}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors ml-auto"
          >
            <Code2 className="h-3.5 w-3.5" />
            Edit JSON
          </button>
        </div>
      )}

      {/* Template picker */}
      {addMode === "template" && (
        <div className="rounded-lg border border-border p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium">Add from template</h4>
            <button
              onClick={() => setAddMode(null)}
              className="text-muted-foreground hover:text-foreground p-1"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {availableTemplates.map((template) => (
              <button
                key={template.key}
                onClick={() => addTemplate(template)}
                className="flex items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 text-left hover:bg-accent/50 transition-colors"
              >
                <Plus className="h-3.5 w-3.5 text-primary mt-0.5 shrink-0" />
                <div>
                  <p className="text-xs font-medium">{template.name}</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {template.description}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Custom server form */}
      {addMode === "custom" && (
        <div className="rounded-lg border border-border p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium">Add custom server</h4>
            <button
              onClick={() => {
                resetCustomForm();
                setAddMode(null);
              }}
              className="text-muted-foreground hover:text-foreground p-1"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Name */}
          <div>
            <label className="block text-xs font-medium mb-1">
              Server name
            </label>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="my-mcp-server"
              className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-sm font-mono outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          {/* Transport type */}
          <div>
            <label className="block text-xs font-medium mb-1.5">
              Transport
            </label>
            <div className="flex gap-2">
              {(["stdio", "sse", "oauth"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setCustomType(t)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    customType === t
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t === "stdio"
                    ? "stdio (command)"
                    : t === "sse"
                    ? "SSE (URL)"
                    : "OAuth 2.1"}
                </button>
              ))}
            </div>
          </div>

          {/* Command / URL / OAuth fields */}
          {customType === "stdio" ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">
                  Command
                </label>
                <input
                  type="text"
                  value={customCommand}
                  onChange={(e) => setCustomCommand(e.target.value)}
                  placeholder="npx"
                  className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-sm font-mono outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  Arguments{" "}
                  <span className="font-normal text-muted-foreground">
                    (space-separated)
                  </span>
                </label>
                <input
                  type="text"
                  value={customArgs}
                  onChange={(e) => setCustomArgs(e.target.value)}
                  placeholder="-y @modelcontextprotocol/server-example"
                  className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-sm font-mono outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
            </div>
          ) : customType === "oauth" ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">
                  Server URL
                </label>
                <input
                  type="text"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="https://mcp.example.com/mcp"
                  className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-sm font-mono outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Shield className="h-3 w-3" />
                  OAuth 2.1 credentials{" "}
                  <span className="font-normal">(optional &mdash; auto-discovery used if blank)</span>
                </div>
                <div>
                  <label className="block text-[11px] text-muted-foreground mb-1">
                    Client ID
                  </label>
                  <input
                    type="text"
                    value={customOAuthClientId}
                    onChange={(e) => setCustomOAuthClientId(e.target.value)}
                    placeholder="Leave blank for dynamic registration"
                    className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-xs font-mono outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-muted-foreground mb-1">
                    Client Secret
                  </label>
                  <input
                    type="password"
                    value={customOAuthClientSecret}
                    onChange={(e) => setCustomOAuthClientSecret(e.target.value)}
                    placeholder="Leave blank if not required"
                    className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-xs font-mono outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-muted-foreground mb-1">
                    Scopes
                  </label>
                  <input
                    type="text"
                    value={customOAuthScope}
                    onChange={(e) => setCustomOAuthScope(e.target.value)}
                    placeholder="tools:read tools:execute"
                    className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-xs font-mono outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium mb-1">
                Server URL
              </label>
              <input
                type="text"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="http://localhost:3001/sse"
                className="w-full rounded border border-input bg-background px-2.5 py-1.5 text-sm font-mono outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          )}

          {/* Env vars */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium">
                Environment variables
              </label>
              <button
                onClick={() =>
                  setCustomEnvPairs((prev) => [
                    ...prev,
                    { key: "", value: "" },
                  ])
                }
                className="text-xs text-primary hover:text-primary/80 font-medium"
              >
                + Add variable
              </button>
            </div>
            {customEnvPairs.length > 0 ? (
              <div className="space-y-2">
                {customEnvPairs.map((pair, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      type="text"
                      value={pair.key}
                      onChange={(e) => {
                        const next = [...customEnvPairs];
                        next[i] = { ...next[i], key: e.target.value };
                        setCustomEnvPairs(next);
                      }}
                      placeholder="KEY"
                      className="w-40 rounded border border-input bg-background px-2.5 py-1.5 text-xs font-mono outline-none focus:ring-1 focus:ring-ring"
                    />
                    <input
                      type="text"
                      value={pair.value}
                      onChange={(e) => {
                        const next = [...customEnvPairs];
                        next[i] = { ...next[i], value: e.target.value };
                        setCustomEnvPairs(next);
                      }}
                      placeholder="value"
                      className="flex-1 rounded border border-input bg-background px-2.5 py-1.5 text-xs font-mono outline-none focus:ring-1 focus:ring-ring"
                    />
                    <button
                      onClick={() =>
                        setCustomEnvPairs((prev) =>
                          prev.filter((_, j) => j !== i)
                        )
                      }
                      className="text-muted-foreground hover:text-destructive p-1"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground/60">
                No environment variables. Click &quot;+ Add variable&quot; if
                the server needs API keys or tokens.
              </p>
            )}
          </div>

          {/* Submit */}
          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={() => {
                resetCustomForm();
                setAddMode(null);
              }}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleAddCustom}
              disabled={
                !customName.trim() ||
                (customType === "stdio" && !customCommand.trim()) ||
                (customType === "sse" && !customUrl.trim()) ||
                (customType === "oauth" && !customUrl.trim())
              }
              className="rounded-md bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40 transition-colors"
            >
              Add server
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
