"use client";

import { GitHubDeviceFlow } from "@/components/auth/GitHubDeviceFlow";

export function AccountStep({ onComplete }: { onComplete: () => void }) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">Welcome to Grepy</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Sign in to set up your coding platform.
        </p>
      </div>

      <GitHubDeviceFlow
        onSuccess={onComplete}
        buttonLabel="Sign in with GitHub"
      />

      <p className="text-center text-xs text-muted-foreground">
        Signs you in and connects GitHub for repo access + PR management
      </p>
    </div>
  );
}
