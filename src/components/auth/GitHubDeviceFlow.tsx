"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { signIn } from "next-auth/react";

type FlowState = "idle" | "loading" | "polling" | "signing-in" | "error";

interface Props {
  /**
   * "auth" — sign-in flow: polls /api/auth/github/device/poll, then calls signIn()
   * "connect" — connect-only flow: polls /api/auth/github/device/connect, skips signIn()
   */
  mode?: "auth" | "connect";
  /** Where to redirect after a successful sign-in (ignored when onSuccess is set) */
  callbackUrl?: string;
  /** Called after the flow completes — use instead of redirect */
  onSuccess?: () => void;
  /** Forwarded errors */
  onError?: (msg: string) => void;
  /** Override the button label */
  buttonLabel?: string;
  /** Extra classes on the outer wrapper */
  className?: string;
}

export function GitHubDeviceFlow({
  mode = "auth",
  callbackUrl = "/agents",
  onSuccess,
  onError,
  buttonLabel = "Sign in with GitHub",
  className,
}: Props) {
  const [state, setState] = useState<FlowState>("idle");
  const [userCode, setUserCode] = useState("");
  const [verificationUri, setVerificationUri] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPolling = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Clean up on unmount
  useEffect(() => stopPolling, [stopPolling]);

  /* ------------------------------------------------------------------ */

  async function startFlow() {
    setState("loading");
    setError("");
    setCopied(false);
    stopPolling();

    try {
      const res = await fetch("/api/auth/github/device", { method: "POST" });
      const data = await res.json();

      if (!res.ok || data.error) {
        fail(data.error || "Failed to start GitHub sign-in");
        return;
      }

      const flowId: string = data.flowId;
      let interval = (data.interval || 5) * 1000;

      setUserCode(data.userCode);
      setVerificationUri(data.verificationUri);
      setState("polling");

      // Pick the right poll endpoint based on mode
      const pollUrl =
        mode === "connect"
          ? "/api/auth/github/device/connect"
          : "/api/auth/github/device/poll";

      // ---------- recursive poller ----------
      async function poll() {
        try {
          const r = await fetch(pollUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ flowId }),
          });
          const d = await r.json();

          if (d.status === "pending") {
            if (d.interval) interval = d.interval * 1000;
            timerRef.current = setTimeout(poll, interval);
            return;
          }

          // Auth mode: "authorized" + verification token → signIn
          if (d.status === "authorized") {
            setState("signing-in");

            const result = await signIn("credentials", {
              deviceFlowToken: d.verificationToken,
              redirect: false,
            });

            if (result?.error) {
              fail("GitHub authorized but session creation failed");
              return;
            }

            if (onSuccess) {
              onSuccess();
            } else {
              window.location.href = callbackUrl;
            }
            return;
          }

          // Connect mode: "connected" → just call onSuccess
          if (d.status === "connected") {
            setState("signing-in"); // reuse state for "finishing up" message
            onSuccess?.();
            return;
          }

          if (d.status === "expired") {
            fail("Code expired — please try again");
            return;
          }

          fail(d.error || "Authentication failed");
        } catch {
          // Network hiccup — keep polling
          timerRef.current = setTimeout(poll, interval);
        }
      }

      poll();
    } catch {
      fail("Failed to start GitHub sign-in");
    }
  }

  function fail(msg: string) {
    stopPolling();
    setError(msg);
    setState("error");
    onError?.(msg);
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(userCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard may not be available */
    }
  }

  /* ------------------------------------------------------------------ */

  if (state === "idle" || state === "error") {
    return (
      <div className={className}>
        {error && (
          <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive mb-3">
            {error}
          </div>
        )}
        <button
          type="button"
          onClick={startFlow}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-medium text-foreground hover:bg-accent transition-colors"
        >
          <GithubIcon />
          {buttonLabel}
        </button>
      </div>
    );
  }

  if (state === "loading") {
    return (
      <div className={className}>
        <div className="text-center py-4 text-sm text-muted-foreground">
          Connecting to GitHub...
        </div>
      </div>
    );
  }

  if (state === "signing-in") {
    return (
      <div className={className}>
        <div className="text-center py-4 text-sm text-muted-foreground">
          Authorized! Signing you in...
        </div>
      </div>
    );
  }

  // ---- Polling: show the code ----
  return (
    <div className={`space-y-4 text-center ${className ?? ""}`}>
      <p className="text-sm text-muted-foreground">
        Enter this code on GitHub:
      </p>

      <button
        type="button"
        onClick={copyCode}
        className="inline-block font-mono text-2xl font-bold tracking-[.25em] select-none rounded-lg border border-border bg-muted/50 px-6 py-3 hover:bg-muted transition-colors cursor-pointer"
        title="Click to copy"
      >
        {userCode}
      </button>

      <p className="text-xs text-muted-foreground">
        {copied ? "Copied!" : "Click the code to copy"}
      </p>

      <a
        href={verificationUri}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg bg-[#24292f] px-4 py-2 text-sm font-medium text-white hover:bg-[#32383f] transition-colors"
      >
        <GithubIcon />
        Open github.com/login/device
      </a>

      <p className="text-xs text-muted-foreground animate-pulse">
        Waiting for you to authorize...
      </p>
    </div>
  );
}

function GithubIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}
