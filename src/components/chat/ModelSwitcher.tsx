"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search, Check, Star, Brain, X } from "lucide-react";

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

interface ModelSwitcherProps {
  selectedModel: string;
  onModelChange: (model: string) => void;
  disabled?: boolean;
}

/** Known models that support extended thinking (Anthropic only) */
function isThinkingModel(id: string) {
  // Only Anthropic models support extended thinking
  if (!id.startsWith("Anthropic::") && id.includes("::")) return false;
  const rawId = id.includes("::") ? id.slice(id.indexOf("::") + 2) : id;
  return (
    rawId.includes("opus") ||
    rawId.includes("sonnet-4") ||
    rawId.includes("haiku-4")
  );
}

/** Display name: strip date suffix and normalize compound IDs */
function shortName(modelId: string) {
  // "Anthropic::claude-sonnet-4-20250514" → "claude-sonnet-4"
  // "OpenRouter::anthropic/claude-sonnet-4-5" → "OR / claude-sonnet-4-5"
  const idx = modelId.indexOf("::");
  if (idx > 0) {
    const providerName = modelId.slice(0, idx);
    const rawId = modelId.slice(idx + 2).replace(/-\d{8}$/, "");
    if (providerName === "Anthropic") return rawId;
    const shortProvider = providerName.slice(0, 2).toUpperCase();
    return `${shortProvider} / ${rawId}`;
  }
  return modelId.replace(/-\d{8}$/, "");
}

export function ModelSwitcher({
  selectedModel,
  onModelChange,
  disabled = false,
}: ModelSwitcherProps) {
  const [models, setModels] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState("");
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();

  useEffect(() => {
    async function fetchModels() {
      try {
        const res = await fetch("/api/models");
        if (res.ok) {
          const data = await res.json();
          setModels(data.models || []);
          setDefaultModel(data.defaultModel || "");
          if (!selectedModel && data.defaultModel) {
            onModelChange(data.defaultModel);
          }
        }
      } catch {
        // silently fail
      }
    }
    fetchModels();
  }, []);

  // Animate open/close
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => setVisible(true));
    } else {
      setVisible(false);
    }
  }, [open]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        if (isMobile) {
          close();
        } else {
          setOpen(false);
          setSearch("");
        }
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClick);
      return () => document.removeEventListener("mousedown", handleClick);
    }
  }, [open, isMobile]);

  useEffect(() => {
    if (open && searchRef.current && !isMobile) {
      searchRef.current.focus();
    }
  }, [open, isMobile]);

  const close = useCallback(() => {
    setVisible(false);
    setTimeout(() => {
      setOpen(false);
      setSearch("");
    }, 200);
  }, []);

  const filteredModels = useMemo(() => {
    if (!search.trim()) return models;
    const q = search.toLowerCase();
    return models.filter((m) => m.toLowerCase().includes(q));
  }, [models, search]);

  if (models.length === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#0c0c0f] px-2 py-1 text-xs text-zinc-600 max-w-44 shadow-lg">
        <span className="truncate">Model</span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-40" />
      </span>
    );
  }

  if (models.length === 1) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#0c0c0f] px-2 py-1 text-xs text-zinc-500 max-w-44">
        <span className="truncate">{shortName(models[0])}</span>
        {isThinkingModel(models[0]) && (
          <Brain
            className="h-3 w-3 shrink-0 text-zinc-400"
            strokeWidth={1.5}
          />
        )}
      </span>
    );
  }

  function selectModel(model: string) {
    onModelChange(model);
    if (isMobile) {
      close();
    } else {
      setOpen(false);
      setSearch("");
    }
  }

  const modelListContent = (
    <>
      {/* Search */}
      <div className="p-2 border-b border-border">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search models..."
            className="w-full rounded-md border border-input bg-background pl-8 pr-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                if (isMobile) {
                  close();
                } else {
                  setOpen(false);
                  setSearch("");
                }
              }
              if (e.key === "Enter" && filteredModels.length > 0) {
                selectModel(filteredModels[0]);
              }
            }}
          />
        </div>
      </div>

      {/* Model list */}
      <div className="max-h-[60vh] sm:max-h-56 overflow-y-auto">
        {filteredModels.length === 0 && (
          <div className="px-3 py-4 text-center text-xs text-muted-foreground">
            No models match &quot;{search}&quot;
          </div>
        )}
        {filteredModels.map((model) => {
          const isSelected = model === selectedModel;
          const isDefault = model === defaultModel;

          return (
            <button
              key={model}
              type="button"
              onClick={() => selectModel(model)}
              className={`w-full flex items-center gap-2 px-3 py-2.5 sm:py-2 text-left text-sm sm:text-xs transition-colors hover:bg-accent active:bg-accent ${
                isSelected
                  ? "bg-primary/8 text-primary"
                  : "text-foreground"
              }`}
            >
              <span className="w-4 shrink-0">
                {isSelected && (
                  <Check className="h-3.5 w-3.5 text-primary" />
                )}
              </span>

              <span className="flex-1 truncate font-mono flex items-center gap-1.5">
                {shortName(model)}
                {isThinkingModel(model) && (
                  <Brain
                    className="h-3 w-3 shrink-0 text-zinc-400"
                    strokeWidth={1.5}
                  />
                )}
              </span>

              {isDefault && (
                <span className="shrink-0 flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  <Star className="h-2.5 w-2.5" />
                  default
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger button */}
      <button
        type="button"
        onClick={() => {
          if (!disabled) {
            if (open) {
              if (isMobile) {
                close();
              } else {
                setOpen(false);
                setSearch("");
              }
            } else {
              setOpen(true);
            }
          }
        }}
        disabled={disabled}
        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#0c0c0f] px-2 py-1 text-xs text-zinc-500 hover:text-zinc-300 hover:border-zinc-700 disabled:opacity-50 transition-colors max-w-44 group shadow-lg"
        title={selectedModel ? shortName(selectedModel) : "Select model"}
      >
        <span className="truncate">
          {selectedModel ? shortName(selectedModel) : "Model"}
        </span>
        {selectedModel && isThinkingModel(selectedModel) && (
          <Brain
            className="h-3 w-3 shrink-0 text-zinc-400"
            strokeWidth={1.5}
          />
        )}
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
              className={`absolute bottom-0 left-0 right-0 min-h-[40vh] rounded-t-2xl border-t border-border bg-popover shadow-2xl transition-transform duration-200 ease-out ${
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
                  <p className="text-sm font-medium text-foreground">Model</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Select a model for this conversation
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
              {modelListContent}
              {/* Safe area padding for iOS */}
              <div className="pb-[env(safe-area-inset-bottom)]" />
            </div>
          </div>,
          document.body
        )
      }

      {/* Desktop: popover dropdown */}
      {open && !isMobile && (
        <div className="absolute bottom-full right-0 mb-1 w-72 rounded-xl border border-border bg-popover shadow-xl z-50 overflow-hidden">
          {modelListContent}
        </div>
      )}
    </div>
  );
}
