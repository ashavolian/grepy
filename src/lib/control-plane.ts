import { setSetting, getSetting } from "./settings";

interface InitData {
  githubToken: string;
  email: string;
  username: string;
  name: string;
  image: string;
  githubId: string;
}

/**
 * Fetch user init data (GitHub token + profile) from the grepy.ai control plane.
 * Returns null in self-hosted mode or on failure.
 */
export async function fetchInitData(): Promise<InitData | null> {
  const controlPlaneUrl = process.env.CONTROL_PLANE_URL;
  const instanceSecret = process.env.INSTANCE_SECRET;
  if (!controlPlaneUrl || !instanceSecret) return null;

  try {
    const res = await fetch(`${controlPlaneUrl}/api/instance/init`, {
      headers: { Authorization: `Bearer ${instanceSecret}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error("[control-plane] Failed to fetch init data:", err);
    return null;
  }
}

/**
 * Re-fetch GitHub token from control plane and update local settings.
 * Useful when the local token has been revoked and the user re-authed on grepy.ai.
 */
export async function refreshGithubToken(): Promise<boolean> {
  const data = await fetchInitData();
  if (!data?.githubToken) return false;

  await setSetting("github.token", data.githubToken, true);
  if (data.username) {
    await setSetting("github.username", data.username);
  }
  return true;
}

/** Returns true if this instance is managed by a control plane (not self-hosted). */
export function isManagedInstance(): boolean {
  return !!(process.env.CONTROL_PLANE_URL && process.env.INSTANCE_SECRET);
}
