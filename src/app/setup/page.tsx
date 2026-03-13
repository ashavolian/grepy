"use client";

import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession, signIn } from "next-auth/react";
import { AccountStep } from "./steps/AccountStep";
import { GitHubStep } from "./steps/GitHubStep";
import { RepoStep } from "./steps/RepoStep";
import { EngineStep } from "./steps/EngineStep";
import { ModelStep } from "./steps/ModelStep";
import { Suspense } from "react";

const STEPS = [
  { id: "account", label: "Sign In" },
  { id: "github", label: "GitHub" },
  { id: "repo", label: "Repository" },
  { id: "engine", label: "API Key" },
  { id: "models", label: "Models" },
];

function SetupContent() {
  const [step, setStep] = useState(0);
  const [ready, setReady] = useState(false);
  const [githubConnected, setGithubConnected] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status } = useSession();

  // On mount: verify session against the DB (not just the JWT cookie)
  // This handles the case where the DB was reset but the cookie still exists.
  useEffect(() => {
    if (status === "loading") return;

    async function checkSession() {
      // Check for bootstrap token (managed instance auto-signin)
      const res = await fetch("/api/setup/session-check");
      const data = await res.json();

      if (!data.authenticated && data.bootstrapToken) {
        // Auto-signin with the bootstrap token from control plane
        const signInResult = await signIn("credentials", {
          deviceFlowToken: data.bootstrapToken,
          redirect: false,
        });
        if (signInResult?.error) {
          console.error("[setup] Bootstrap auto-signin failed:", signInResult.error);
        }
        // Re-check after signin
        const res2 = await fetch("/api/setup/session-check");
        const data2 = await res2.json();
        if (data2.valid) {
          setGithubConnected(data2.githubConnected);
          const firstIncomplete = [
            true,
            data2.githubConnected,
            data2.repoConfigured,
            data2.engineConfigured,
            data2.modelsConfigured,
          ].indexOf(false);
          setStep(firstIncomplete === -1 ? STEPS.length - 1 : firstIncomplete);
        }
        setReady(true);
        return;
      }

      if (status === "authenticated") {
        if (data.valid) {
          setGithubConnected(data.githubConnected);
          const stepParam = searchParams.get("step");
          if (stepParam) {
            // Came back from OAuth — go to the requested step
            const target = parseInt(stepParam, 10);
            if (!isNaN(target) && target >= 0 && target < STEPS.length) {
              setStep(target);
            }
          } else {
            // Skip to first incomplete step
            const completed = [
              true,                    // 0: account (authenticated if we're here)
              data.githubConnected,    // 1: github (skippable)
              data.repoConfigured,     // 2: repo
              data.engineConfigured,   // 3: engine / API key
              data.modelsConfigured,   // 4: models
            ];
            // Find the first step that isn't completed
            const firstIncomplete = completed.indexOf(false);
            setStep(firstIncomplete === -1 ? STEPS.length - 1 : firstIncomplete);
          }
        }
        // If not valid, stay on step 0 (stale cookie, user doesn't exist)
      }

      setReady(true);
    }

    checkSession();
  }, [status]);

  const next = async () => {
    let nextStep = step + 1;

    // Skip GitHub step if already connected via OAuth sign-in
    if (nextStep === 1 && githubConnected) {
      nextStep = 2;
    }

    if (nextStep >= STEPS.length) {
      await fetch("/api/setup/complete", { method: "POST" });
      window.location.href = "/agents";
    } else {
      setStep(nextStep);
    }
  };

  const skip = () => next();

  // Don't render until we've determined the correct starting step
  if (!ready || status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-lg px-6">
        {/* Progress bar */}
        <div className="mb-8">
          <div className="flex justify-between mb-2">
            {STEPS.map((s, i) => (
              <div
                key={s.id}
                className={`text-xs font-medium ${
                  i <= step ? "text-primary" : "text-muted-foreground"
                }`}
              >
                {i + 1}
              </div>
            ))}
          </div>
          <div className="h-1 w-full bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-300 rounded-full"
              style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
            />
          </div>
          <p className="text-sm text-muted-foreground mt-2">
            Step {step + 1} of {STEPS.length}: {STEPS[step].label}
          </p>
        </div>

        {/* Step content */}
        <div className="bg-card border border-border rounded-xl p-6">
          {step === 0 && <AccountStep onComplete={next} />}
          {step === 1 && <GitHubStep onComplete={next} onSkip={skip} />}
          {step === 2 && <RepoStep onComplete={next} onSkip={skip} />}
          {step === 3 && <EngineStep onComplete={next} onSkip={skip} />}
          {step === 4 && <ModelStep onComplete={next} onSkip={skip} />}
        </div>
      </div>
    </div>
  );
}

export default function SetupPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <p className="text-muted-foreground">Loading...</p>
        </div>
      }
    >
      <SetupContent />
    </Suspense>
  );
}
