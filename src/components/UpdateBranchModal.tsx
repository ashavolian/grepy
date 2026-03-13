"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { X, GitBranch } from "lucide-react";

interface UpdateBranchModalProps {
  agentId?: string;
  behindCount: number;
  hasPR: boolean;
  onClose: () => void;
  onUpdate?: (push: boolean) => void;
  onSuccess?: () => void;
}

export function UpdateBranchModal({
  behindCount,
  hasPR,
  onClose,
  onUpdate,
  onSuccess,
}: UpdateBranchModalProps) {
  const [mounted, setMounted] = useState(false);
  const [push, setPush] = useState(hasPR);

  useEffect(() => {
    setMounted(true);
  }, []);

  function handleConfirm() {
    onUpdate?.(push);
    onSuccess?.();
    onClose();
  }

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-[#0c0c0f] border border-zinc-800 shadow-2xl animate-in slide-in-from-bottom-4 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-blue-400" />
            <h2 className="text-base font-semibold">Update Branch</h2>
            <span className="text-xs bg-yellow-500/15 text-yellow-400 px-2 py-0.5 rounded-full font-medium">
              {behindCount} behind
            </span>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-4">
          <p className="text-sm text-zinc-400">
            This branch is {behindCount} commit{behindCount !== 1 ? "s" : ""} behind the base branch.
            Merging will bring it up to date.
          </p>

          <div className="space-y-2">
            <label className="flex items-start gap-3 p-3 rounded-lg border border-zinc-800 hover:border-zinc-700 cursor-pointer transition-colors">
              <input
                type="radio"
                name="updateMode"
                checked={!push}
                onChange={() => setPush(false)}
                className="mt-0.5 accent-blue-500"
              />
              <div>
                <p className="text-sm font-medium">Update worktree only</p>
                <p className="text-xs text-zinc-500">
                  Merges base into the local worktree. No push to remote.
                </p>
              </div>
            </label>

            <label className={`flex items-start gap-3 p-3 rounded-lg border border-zinc-800 transition-colors ${hasPR ? "hover:border-zinc-700 cursor-pointer" : "opacity-40 cursor-not-allowed"}`}>
              <input
                type="radio"
                name="updateMode"
                checked={push}
                onChange={() => setPush(true)}
                disabled={!hasPR}
                className="mt-0.5 accent-blue-500"
              />
              <div>
                <p className="text-sm font-medium">Update worktree and push to PR</p>
                <p className="text-xs text-zinc-500">
                  {hasPR
                    ? "Merges base + pushes the updated branch to the PR."
                    : "Only available when a PR exists."}
                </p>
              </div>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-zinc-800">
          <button
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors"
          >
            Update
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
