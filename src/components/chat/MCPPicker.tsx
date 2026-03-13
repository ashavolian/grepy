"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { Wrench, Check, ChevronDown, X } from "lucide-react";

function useIsMobile(breakpoint = 640) {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`);
    setIsMobile(mq.matches);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [breakpoint]);
  return isMobile;
}

interface MCPServer {
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  disabled?: boolean;
}

interface MCPPickerProps {
  agentId: string;
  enabledMcps: string[];
  onEnabledChange: (mcps: string[]) => void;
  disabled?: boolean;
}

export function MCPPicker({
  agentId,
  enabledMcps,
  onEnabledChange,
  disabled = false,
}: MCPPickerProps) {
  const [servers, setServers] = useState<Record<string, MCPServer>>({});
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(false);
  const [dropdownPos, setDropdownPos] = useState<{ bottom: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Load available MCP servers from global settings
  useEffect(() => {
    fetch("/api/settings/mcp")
      .then((r) => r.json())
      .then((data) => {
        setServers(data.mcpServers || {});
      })
      .catch(() => {});
  }, []);

  // Animate open/close and compute position
  useEffect(() => {
    if (open && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      setDropdownPos({ bottom: window.innerHeight - rect.top + 64 });
      requestAnimationFrame(() => setVisible(true));
    } else {
      setVisible(false);
    }
  }, [open]);

  // Close on click outside
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setVisible(false);
        setTimeout(() => setOpen(false), 150);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClick);
      return () => document.removeEventListener("mousedown", handleClick);
    }
  }, [open]);

  // Persist enabled MCPs to the agent whenever they change
  useEffect(() => {
    // Don't persist empty array on initial load before defaults are applied
    if (enabledMcps.length === 0 && Object.keys(servers).length === 0) return;

    const controller = new AbortController();
    fetch(`/api/agents/${agentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mcpConfig: JSON.stringify(enabledMcps) }),
      signal: controller.signal,
    }).catch(() => {});
    return () => controller.abort();
  }, [agentId, enabledMcps, servers]);

  function toggleMcp(name: string) {
    if (enabledMcps.includes(name)) {
      onEnabledChange(enabledMcps.filter((m) => m !== name));
    } else {
      onEnabledChange([...enabledMcps, name]);
    }
  }

  // Only show active (non-disabled) servers
  const activeServers = Object.entries(servers).filter(
    ([, s]) => !s.disabled
  );

  const enabledCount = enabledMcps.filter((m) =>
    activeServers.some(([name]) => name === m)
  ).length;

  const isMobile = useIsMobile();

  const close = useCallback(() => {
    setVisible(false);
    setTimeout(() => setOpen(false), 200);
  }, []);

  const pickerContent = (
    <>
      <div className="max-h-[60vh] sm:max-h-56 overflow-y-auto py-1">
        {activeServers.length === 0 ? (
          <div className="px-3 py-3 text-center">
            <p className="text-[11px] text-muted-foreground">
              No MCP servers configured
            </p>
            <a
              href="/settings"
              className="text-[10px] text-primary hover:underline mt-1 inline-block"
            >
              Add in Settings
            </a>
          </div>
        ) : (
          activeServers.map(([name]) => {
            const isEnabled = enabledMcps.includes(name);
            return (
              <button
                key={name}
                type="button"
                onClick={() => toggleMcp(name)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 sm:py-2 text-left text-sm sm:text-xs transition-colors hover:bg-accent active:bg-accent ${
                  isEnabled ? "text-primary" : "text-foreground"
                }`}
              >
                {/* Checkbox */}
                <span
                  className={`flex h-5 w-5 sm:h-4 sm:w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                    isEnabled
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-zinc-600 bg-transparent"
                  }`}
                >
                  {isEnabled && <Check className="h-3 w-3 sm:h-2.5 sm:w-2.5" />}
                </span>

                {/* Server name */}
                <span className="flex-1 truncate font-mono">{name}</span>
              </button>
            );
          })
        )}
      </div>

      {enabledCount > 0 && (
        <div className="px-3 py-2 border-t border-border">
          <button
            type="button"
            onClick={() => onEnabledChange([])}
            className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
          >
            Clear all
          </button>
        </div>
      )}
    </>
  );

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger button */}
      <button
        type="button"
        onClick={() => {
          if (disabled) return;
          if (open) {
            close();
          } else {
            setOpen(true);
          }
        }}
        disabled={disabled}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors max-w-44 group shadow-lg ${
          enabledCount > 0
            ? "border-primary/30 bg-primary/5 text-primary hover:border-primary/50"
            : "border-zinc-800 bg-[#0c0c0f] text-zinc-500 hover:text-zinc-300 hover:border-zinc-700"
        } disabled:opacity-50`}
        title="Select MCP tools"
      >
        <Wrench className="h-3 w-3 shrink-0" />
        <ChevronDown className="h-3 w-3 shrink-0 opacity-60 group-hover:opacity-100 transition-opacity" />
      </button>

      {/* Mobile: bottom drawer via portal */}
      {open && isMobile &&
        createPortal(
          <div className="fixed inset-0 z-50">
            {/* Backdrop */}
            <div
              className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${
                visible ? "opacity-100" : "opacity-0"
              }`}
              onClick={close}
            />
            {/* Drawer */}
            <div
              className={`absolute bottom-0 left-0 right-0 min-h-[30vh] rounded-t-2xl border-t border-border bg-popover shadow-2xl transition-transform duration-200 ease-out ${
                visible ? "translate-y-0" : "translate-y-full"
              }`}
            >
              {/* Handle */}
              <div className="flex justify-center pt-2 pb-1">
                <div className="h-1 w-8 rounded-full bg-zinc-600" />
              </div>
              {/* Header */}
              <div className="flex items-center justify-between px-4 py-2 border-b border-border">
                <div>
                  <p className="text-sm font-medium text-foreground">MCP Tools</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Enable tools for this conversation
                  </p>
                </div>
                <button
                  type="button"
                  onClick={close}
                  className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {pickerContent}
              {/* Safe area padding for iOS */}
              <div className="pb-[env(safe-area-inset-bottom)]" />
            </div>
          </div>,
          document.body
        )
      }

      {/* Desktop: popover dropdown */}
      {open && !isMobile && (
        <div
          style={dropdownPos ? { bottom: dropdownPos.bottom } : undefined}
          className={`fixed right-3 w-64 max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-popover shadow-xl z-50 overflow-hidden transition-all duration-150 origin-bottom-right ${
            visible
              ? "opacity-100 scale-100 translate-x-0"
              : "opacity-0 scale-95 translate-x-2"
          }`}
        >
          <div className="px-3 py-2 border-b border-border">
            <p className="text-xs font-medium text-foreground">MCP Tools</p>
            <p className="text-[10px] text-muted-foreground mt-0.5">
              Enable tools for this conversation
            </p>
          </div>
          {pickerContent}
        </div>
      )}
    </div>
  );
}
