import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { isSetupComplete } from "@/lib/settings";

export default async function Home() {
  // Force dynamic rendering to always check fresh DB state
  await headers();

  // Check if initial setup has been completed
  const setupComplete = await isSetupComplete();
  if (!setupComplete) {
    redirect("/setup");
  }

  // Check if user is logged in
  const session = await auth();
  if (!session) {
    redirect("/login");
  }

  redirect("/agents");
}
