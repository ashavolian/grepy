"use client";

import { GitHubDeviceFlow } from "@/components/auth/GitHubDeviceFlow";

export default function LoginPage() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-md space-y-8 px-6">
        <div className="text-center">
          <h1 className="text-3xl font-bold tracking-tight text-primary">
            Grepy.*
          </h1>
          <p className="mt-2 text-muted-foreground">
            Sign in to your account
          </p>
        </div>

        <GitHubDeviceFlow callbackUrl="/agents" />
      </div>
    </div>
  );
}
