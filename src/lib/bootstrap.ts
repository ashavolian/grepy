import { prisma } from "./db";
import { setSetting, getSetting } from "./settings";
import { fetchInitData, isManagedInstance } from "./control-plane";
import { createVerificationToken } from "./github-device";

let bootstrapPromise: Promise<string | null> | null = null;

/**
 * One-time bootstrap for managed instances (provisioned via grepy.ai).
 * Fetches user info + GitHub token from the control plane and seeds the local DB.
 * No-op for self-hosted instances or if already bootstrapped.
 *
 * Returns a verification token for auto-signin if a user was created, or null.
 */
export function ensureBootstrapped(): Promise<string | null> {
  if (!bootstrapPromise) {
    bootstrapPromise = doBootstrap().catch((err) => {
      bootstrapPromise = null; // allow retry on failure
      throw err;
    });
  }
  return bootstrapPromise;
}

async function doBootstrap(): Promise<string | null> {
  if (!isManagedInstance()) return null;

  // Already bootstrapped in a previous boot
  const userCount = await prisma.user.count();
  const githubToken = await getSetting("github.token");
  if (userCount > 0 && githubToken) return null;

  const data = await fetchInitData();
  if (!data) return null;

  // Create or find the user
  let user = await prisma.user.findFirst({
    where: { OR: [{ githubId: data.githubId }, { email: data.email }] },
  });

  if (!user) {
    user = await prisma.user.create({
      data: {
        email: data.email,
        githubId: data.githubId,
        name: data.name,
        image: data.image,
        role: "admin",
      },
    });
  } else {
    await prisma.user.update({
      where: { id: user.id },
      data: {
        githubId: data.githubId,
        name: data.name || user.name,
        image: data.image || user.image,
      },
    });
  }

  // Store GitHub token and metadata
  await setSetting("github.token", data.githubToken, true);
  if (data.username) {
    await setSetting("github.username", data.username);
  }
  await setSetting("auth.method", "github");

  // Return a verification token so the frontend can auto-signin
  return createVerificationToken(user.id);
}
