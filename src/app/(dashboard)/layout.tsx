import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AgentSidebar } from "@/components/agents/AgentSidebar";
import { DashboardShell } from "@/components/DashboardShell";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
  });
  if (!user) redirect("/login");

  return (
    <DashboardShell>
      <AgentSidebar />
      <main className="flex-1 overflow-hidden flex flex-col min-w-0">{children}</main>
    </DashboardShell>
  );
}
