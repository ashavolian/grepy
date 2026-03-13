/**
 * MCP OAuth 2.1 implementation.
 *
 * Implements the MCP authorization spec:
 * - RFC 8414 OAuth Server Metadata discovery
 * - OAuth 2.1 Authorization Code + PKCE
 * - Dynamic Client Registration (RFC 7591)
 * - Token storage and refresh
 */

import { randomBytes, createHash } from "crypto";
import { getSetting, setSetting, deleteSetting } from "./settings";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface OAuthServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  scopes_supported?: string[];
  response_types_supported?: string[];
  grant_types_supported?: string[];
  code_challenge_methods_supported?: string[];
}

interface OAuthClientRegistration {
  client_id: string;
  client_secret?: string;
  client_id_issued_at?: number;
  client_secret_expires_at?: number;
  redirect_uris: string[];
}

interface OAuthTokens {
  access_token: string;
  token_type: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  /** Absolute timestamp (ms) when the access token expires */
  expires_at?: number;
}

// In-memory pending auth flows (state → flow context)
const pendingFlows = new Map<
  string,
  {
    serverName: string;
    codeVerifier: string;
    redirectUri: string;
    createdAt: number;
  }
>();

// Clean up stale flows every 10 minutes
setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [state, flow] of pendingFlows) {
    if (flow.createdAt < cutoff) pendingFlows.delete(state);
  }
}, 10 * 60 * 1000);

// ---------------------------------------------------------------------------
// Settings key helpers
// ---------------------------------------------------------------------------

function tokenKey(serverName: string): string {
  return `mcp.oauth.${serverName}.tokens`;
}

function clientKey(serverName: string): string {
  return `mcp.oauth.${serverName}.client`;
}

function metadataKey(serverName: string): string {
  return `mcp.oauth.${serverName}.metadata`;
}

// ---------------------------------------------------------------------------
// PKCE helpers
// ---------------------------------------------------------------------------

function generateCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

function generateCodeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

/**
 * Discover the OAuth 2.1 server metadata for an MCP server URL.
 * Tries /.well-known/oauth-authorization-server first, then
 * falls back to /.well-known/openid-configuration.
 */
export async function discoverOAuthMetadata(
  serverUrl: string
): Promise<OAuthServerMetadata> {
  const base = new URL(serverUrl);
  // Strip trailing path for well-known discovery
  const origin = base.origin;

  const wellKnownPaths = [
    `${origin}/.well-known/oauth-authorization-server`,
    `${origin}/.well-known/openid-configuration`,
  ];

  for (const url of wellKnownPaths) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const metadata = (await res.json()) as OAuthServerMetadata;
        if (metadata.authorization_endpoint && metadata.token_endpoint) {
          return metadata;
        }
      }
    } catch {
      // Try next
    }
  }

  throw new Error(
    `Could not discover OAuth metadata for ${serverUrl}. ` +
      `No .well-known/oauth-authorization-server or .well-known/openid-configuration found.`
  );
}

// ---------------------------------------------------------------------------
// Dynamic Client Registration
// ---------------------------------------------------------------------------

async function registerClient(
  metadata: OAuthServerMetadata,
  serverName: string,
  redirectUri: string
): Promise<OAuthClientRegistration> {
  // Check if we already have a registered client
  const existingRaw = await getSetting(clientKey(serverName));
  if (existingRaw) {
    try {
      const existing = JSON.parse(existingRaw) as OAuthClientRegistration;
      if (existing.client_id && existing.redirect_uris?.includes(redirectUri)) return existing;
    } catch {
      // Re-register
    }
  }

  if (!metadata.registration_endpoint) {
    throw new Error(
      `MCP server "${serverName}" does not support dynamic client registration. ` +
        `Provide client_id and client_secret manually in the MCP server settings.`
    );
  }

  const res = await fetch(metadata.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Grepy",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none", // Public client (PKCE)
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Dynamic client registration failed (${res.status}): ${text}`
    );
  }

  const registration = (await res.json()) as OAuthClientRegistration;
  registration.redirect_uris = [redirectUri];

  // Persist client registration
  await setSetting(clientKey(serverName), JSON.stringify(registration), true);

  return registration;
}

// ---------------------------------------------------------------------------
// Authorization URL
// ---------------------------------------------------------------------------

/**
 * Build the OAuth authorization URL and store the pending flow state.
 * Returns the URL to redirect the user to.
 */
export async function startOAuthFlow(
  serverName: string,
  serverUrl: string,
  callbackUrl: string,
  manualClientId?: string,
  manualClientSecret?: string,
  scope?: string
): Promise<{ authUrl: string }> {
  // 1. Discover metadata
  const metadata = await discoverOAuthMetadata(serverUrl);

  // Cache metadata
  await setSetting(metadataKey(serverName), JSON.stringify(metadata));

  // 2. Register client (or use manual credentials)
  let clientId: string;

  if (manualClientId) {
    // Manual client credentials provided
    clientId = manualClientId;
    await setSetting(
      clientKey(serverName),
      JSON.stringify({
        client_id: manualClientId,
        client_secret: manualClientSecret || undefined,
        redirect_uris: [callbackUrl],
      }),
      true
    );
  } else {
    // Dynamic client registration
    const registration = await registerClient(
      metadata,
      serverName,
      callbackUrl
    );
    clientId = registration.client_id;
  }

  // 3. Generate PKCE
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);

  // 4. Generate state
  const state = randomBytes(16).toString("hex");

  // Store pending flow
  pendingFlows.set(state, {
    serverName,
    codeVerifier,
    redirectUri: callbackUrl,
    createdAt: Date.now(),
  });

  // 5. Build authorization URL
  const authUrl = new URL(metadata.authorization_endpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", callbackUrl);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  // Scope: use provided scope, or metadata defaults
  const effectiveScope =
    scope ||
    metadata.scopes_supported?.join(" ") ||
    "";
  if (effectiveScope) {
    authUrl.searchParams.set("scope", effectiveScope);
  }

  return { authUrl: authUrl.toString() };
}

// ---------------------------------------------------------------------------
// Token Exchange (callback)
// ---------------------------------------------------------------------------

/**
 * Exchange the authorization code for tokens.
 * Called from the OAuth callback route.
 */
export async function handleOAuthCallback(
  code: string,
  state: string
): Promise<{ serverName: string; success: boolean; error?: string }> {
  const flow = pendingFlows.get(state);
  if (!flow) {
    return { serverName: "unknown", success: false, error: "Invalid or expired state parameter" };
  }

  pendingFlows.delete(state);
  const { serverName, codeVerifier, redirectUri } = flow;

  try {
    // Load metadata
    const metadataRaw = await getSetting(metadataKey(serverName));
    if (!metadataRaw) {
      return { serverName, success: false, error: "OAuth metadata not found" };
    }
    const metadata = JSON.parse(metadataRaw) as OAuthServerMetadata;

    // Load client registration
    const clientRaw = await getSetting(clientKey(serverName));
    if (!clientRaw) {
      return { serverName, success: false, error: "Client registration not found" };
    }
    const client = JSON.parse(clientRaw) as OAuthClientRegistration;

    // Exchange code for tokens
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: client.client_id,
      code_verifier: codeVerifier,
    });

    if (client.client_secret) {
      body.set("client_secret", client.client_secret);
    }

    const res = await fetch(metadata.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { serverName, success: false, error: `Token exchange failed (${res.status}): ${text}` };
    }

    const tokens = (await res.json()) as OAuthTokens;

    // Calculate absolute expiry
    if (tokens.expires_in) {
      tokens.expires_at = Date.now() + tokens.expires_in * 1000;
    }

    // Store tokens encrypted
    await setSetting(tokenKey(serverName), JSON.stringify(tokens), true);

    return { serverName, success: true };
  } catch (err: any) {
    return { serverName, success: false, error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Token Refresh
// ---------------------------------------------------------------------------

async function refreshTokens(serverName: string): Promise<OAuthTokens | null> {
  const tokensRaw = await getSetting(tokenKey(serverName));
  if (!tokensRaw) return null;

  const tokens = JSON.parse(tokensRaw) as OAuthTokens;
  if (!tokens.refresh_token) return null;

  const metadataRaw = await getSetting(metadataKey(serverName));
  if (!metadataRaw) return null;
  const metadata = JSON.parse(metadataRaw) as OAuthServerMetadata;

  const clientRaw = await getSetting(clientKey(serverName));
  if (!clientRaw) return null;
  const client = JSON.parse(clientRaw) as OAuthClientRegistration;

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
    client_id: client.client_id,
  });

  if (client.client_secret) {
    body.set("client_secret", client.client_secret);
  }

  try {
    const res = await fetch(metadata.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return null;

    const newTokens = (await res.json()) as OAuthTokens;
    // Keep refresh token if the new response doesn't include one
    if (!newTokens.refresh_token && tokens.refresh_token) {
      newTokens.refresh_token = tokens.refresh_token;
    }
    if (newTokens.expires_in) {
      newTokens.expires_at = Date.now() + newTokens.expires_in * 1000;
    }

    await setSetting(tokenKey(serverName), JSON.stringify(newTokens), true);
    return newTokens;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Get a valid access token for an MCP server.
 * Automatically refreshes if expired.
 * Returns null if not connected.
 */
export async function getAccessToken(
  serverName: string
): Promise<string | null> {
  const tokensRaw = await getSetting(tokenKey(serverName));
  if (!tokensRaw) return null;

  let tokens: OAuthTokens;
  try {
    tokens = JSON.parse(tokensRaw);
  } catch {
    return null;
  }

  // Check if expired (with 60-second buffer)
  if (tokens.expires_at && tokens.expires_at < Date.now() + 60_000) {
    const refreshed = await refreshTokens(serverName);
    if (refreshed) return refreshed.access_token;
    // Refresh failed — token is expired
    return null;
  }

  return tokens.access_token;
}

/**
 * Check if an MCP server has a valid OAuth connection.
 */
export async function getOAuthStatus(
  serverName: string
): Promise<{ connected: boolean; expiresAt?: string }> {
  const tokensRaw = await getSetting(tokenKey(serverName));
  if (!tokensRaw) return { connected: false };

  try {
    const tokens = JSON.parse(tokensRaw) as OAuthTokens;
    if (!tokens.access_token) return { connected: false };

    // Check expiry
    if (tokens.expires_at && tokens.expires_at < Date.now()) {
      // Try to refresh
      const refreshed = await refreshTokens(serverName);
      if (!refreshed) return { connected: false };
      return {
        connected: true,
        expiresAt: refreshed.expires_at
          ? new Date(refreshed.expires_at).toISOString()
          : undefined,
      };
    }

    return {
      connected: true,
      expiresAt: tokens.expires_at
        ? new Date(tokens.expires_at).toISOString()
        : undefined,
    };
  } catch {
    return { connected: false };
  }
}

/**
 * Disconnect an MCP server by removing its OAuth tokens and registration.
 */
export async function disconnectOAuth(serverName: string): Promise<void> {
  await deleteSetting(tokenKey(serverName));
  await deleteSetting(clientKey(serverName));
  await deleteSetting(metadataKey(serverName));
}
