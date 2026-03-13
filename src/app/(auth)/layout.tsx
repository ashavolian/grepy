import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { isSetupComplete } from "@/lib/settings";

export default async function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Force dynamic rendering to always check fresh DB state
  await headers();

  // Check if initial setup has been completed
  const setupComplete = await isSetupComplete();
  if (!setupComplete) {
    redirect("/setup");
  }

  // If user is already authenticated, send them straight to the dashboard
  const session = await auth();
  if (session?.user) {
    redirect("/agents");
  }

  return <>{children}</>;
}
