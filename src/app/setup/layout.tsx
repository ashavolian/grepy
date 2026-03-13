import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { isSetupComplete } from "@/lib/settings";

export default async function SetupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Force dynamic rendering so this check always hits the DB
  await headers();

  // If setup is already complete, redirect to the dashboard
  const setupComplete = await isSetupComplete();
  if (setupComplete) {
    redirect("/agents");
  }

  return <>{children}</>;
}
