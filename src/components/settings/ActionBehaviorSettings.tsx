"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import {
  ACTION_DEFS,
  type ActionId,
  type ActionModelsMap,
  type ActionPromptsMap,
} from "@/lib/action-models";

function shortName(modelId: string) {
  // Strip provider prefix and date suffix
  const id = modelId.includes("::") ? modelId.split("::").pop()! : modelId;
  return id.replace(/-\d{8}$/, "");
}

interface ActionBehaviorSettingsProps {
  actionModels: ActionModelsMap;
  onChange: (actionModels: ActionModelsMap) => void;
  actionPrompts: ActionPromptsMap;
  onPromptsChange: (prompts: ActionPromptsMap) => void;
  availableModels: string[];
  defaultModel: string;
}

export function ActionBehaviorSettings({
  actionModels,
  onChange,
  actionPrompts,
  onPromptsChange,
  availableModels,
  defaultModel,
}: ActionBehaviorSettingsProps) {
  const [expanded, setExpanded] = useState<Set<ActionId>>(new Set());

  function handleModelChange(actionId: ActionId, value: string) {
    const next = { ...actionModels };
    if (value === "") {
      delete next[actionId];
    } else {
      next[actionId] = value;
    }
    onChange(next);
  }

  function handlePromptChange(actionId: ActionId, value: string) {
    const next = { ...actionPrompts };
    if (value === "") {
      delete next[actionId];
    } else {
      next[actionId] = value;
    }
    onPromptsChange(next);
  }

  function toggleExpand(actionId: ActionId) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(actionId)) {
        next.delete(actionId);
      } else {
        next.add(actionId);
      }
      return next;
    });
  }

  return (
    <div className="rounded-lg border border-border overflow-hidden text-sm">
      <div className="divide-y divide-border">
        {ACTION_DEFS.map((def) => {
          const isExpanded = expanded.has(def.id);
          const hasCustomPrompt = !!actionPrompts[def.id];

          return (
            <div key={def.id}>
              {/* Main row content */}
              <div
                className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-accent/30 transition-colors"
                onClick={() => toggleExpand(def.id)}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{def.label}</span>
                    {hasCustomPrompt && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/10 text-primary font-medium shrink-0">
                        Custom
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {def.tip}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={actionModels[def.id] ?? ""}
                    onChange={(e) =>
                      handleModelChange(def.id, e.target.value)
                    }
                    onClick={(e) => e.stopPropagation()}
                    className="w-[180px] rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="">Default</option>
                    {availableModels.map((m) => (
                      <option key={m} value={m}>
                        {shortName(m)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
                    title="Customize prompt"
                    onClick={(e) => { e.stopPropagation(); toggleExpand(def.id); }}
                    aria-expanded={isExpanded}
                  >
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Expanded prompt editor */}
              {isExpanded && (
                <div className="px-4 pb-3 border-t border-border/50 bg-muted/20">
                  <div className="pt-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-muted-foreground">
                        Custom prompt
                      </label>
                      {hasCustomPrompt && (
                        <button
                          onClick={() => handlePromptChange(def.id, "")}
                          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset to default
                        </button>
                      )}
                    </div>
                    <textarea
                      value={actionPrompts[def.id] ?? ""}
                      onChange={(e) =>
                        handlePromptChange(def.id, e.target.value)
                      }
                      placeholder={def.defaultPrompt}
                      rows={6}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring resize-y font-mono"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Leave empty to use the default prompt. The model
                      receives this as the system prompt along with relevant
                      context.
                    </p>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
