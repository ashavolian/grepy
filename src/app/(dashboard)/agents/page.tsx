"use client";

import { Menu } from "lucide-react";
import { useSidebar } from "@/components/DashboardShell";

export default function AgentsPage() {
  const { toggle } = useSidebar();

  return (
    <div className="flex h-full flex-col">
      {/* Mobile header */}
      <div className="flex md:hidden items-center gap-3 border-b border-border px-3 py-2.5 bg-card shrink-0">
        <button
          onClick={toggle}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
          aria-label="Toggle sidebar"
        >
          <Menu className="h-5 w-5" />
        </button>
        <img src="/grepy-logo.png" alt="Grepy" className="h-6" />
      </div>

      <div className="flex flex-1 items-center justify-center px-4">
        <div className="text-center">
          <h2 className="text-xl sm:text-2xl font-semibold text-muted-foreground">
            Select an agent or create a new one
          </h2>
          <p className="text-sm text-muted-foreground/60 mt-2">
            Each agent works in its own git branch with isolated files.
          </p>
        </div>
      </div>
    </div>
  );
}
