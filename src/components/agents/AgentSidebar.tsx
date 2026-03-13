"use client";

import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useRouter, useParams, usePathname } from "next/navigation";
import Link from "next/link";
import {
  Plus,
  Bot,
  LogOut,
  Settings,
  X,
  GitMerge,
  ChevronDown,
  Pencil,
  Check,
  Trash2,
  GripVertical,
} from "lucide-react";
import { signOut } from "next-auth/react";
import { CreateAgentDialog } from "./CreateAgentDialog";
import { useSidebar } from "@/components/DashboardShell";

const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 480;
const SIDEBAR_DEFAULT = 256;
const STORAGE_KEY = "grepy-sidebar-width";
const ORDER_STORAGE_KEY = "grepy-agent-order";

interface AgentRepo {
  id: string;
  name: string;
  fullName: string;
}

interface Agent {
  id: string;
  name: string;
  engine: string;
  status: string;
  prMerged: boolean;
  autoName?: boolean;
  repo?: AgentRepo | null;
}

export function AgentSidebar() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [sortBy, setSortBy] = useState<string>("created");
  const [showCreate, setShowCreate] = useState(false);
  const [width, setWidth] = useState(SIDEBAR_DEFAULT);
  const [repoFilter, setRepoFilter] = useState<string | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [repoDropdownOpen, setRepoDropdownOpen] = useState(false);
  const [agentOrder, setAgentOrder] = useState<string[]>([]);
  const repoDropdownRef = useRef<HTMLDivElement>(null);
  const isResizingRef = useRef(false);
  const router = useRouter();
  const params = useParams();
  const pathname = usePathname();
  const routeId = params.id as string | undefined;
  const [optimisticId, setOptimisticId] = useState<string | null>(null);
  const selectedId = optimisticId ?? routeId;
  const { isOpen, close } = useSidebar();

  // Clear optimistic selection once the route catches up
  useEffect(() => {
    setOptimisticId(null);
  }, [pathname]);

  const isManualSort = sortBy === "manual";

  // ── Drag state (works for both mouse and touch) ──
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const touchDragRef = useRef<{
    id: string;
    startY: number;
    clone: HTMLElement | null;
    scrollInterval: ReturnType<typeof setInterval> | null;
  } | null>(null);

  // Load persisted width
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const n = parseInt(stored, 10);
        if (!isNaN(n) && n >= SIDEBAR_MIN && n <= SIDEBAR_MAX) setWidth(n);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isResizingRef.current = true;
    const onMove = (ev: MouseEvent) => {
      const x = ev.clientX;
      const next = Math.min(Math.max(x, SIDEBAR_MIN), SIDEBAR_MAX);
      setWidth(next);
      try {
        localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        /* ignore */
      }
    };
    const onUp = () => {
      isResizingRef.current = false;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }, []);

  const fetchAgents = useCallback(() => {
    fetch("/api/agents")
      .then((r) => r.json())
      .then((data) => {
        const next: Agent[] = data.agents || [];
        if (data.sortBy) setSortBy(data.sortBy);
        setAgents((prev) => {
          const prevJson = JSON.stringify(prev);
          const nextJson = JSON.stringify(next);
          return prevJson === nextJson ? prev : next;
        });
      })
      .catch(() => {});
  }, []);

  // Poll agents, but pause when the tab is hidden
  useEffect(() => {
    fetchAgents();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchAgents();
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [fetchAgents]);

  // Listen for background rename from CreateAgentDialog
  useEffect(() => {
    function onRenamed(e: Event) {
      const { agentId, name } = (e as CustomEvent).detail;
      setAgents((prev) =>
        prev.map((a) => a.id === agentId ? { ...a, name, autoName: false } : a)
      );
    }
    window.addEventListener("agent-renamed", onRenamed);
    return () => window.removeEventListener("agent-renamed", onRenamed);
  }, []);

  // Sync manual order from localStorage when agents load (only for manual sort)
  useEffect(() => {
    if (!isManualSort) return;
    try {
      const stored = localStorage.getItem(ORDER_STORAGE_KEY);
      let order: string[] = stored ? JSON.parse(stored) : [];
      const ids = new Set(agents.map((a) => a.id));
      order = order.filter((id) => ids.has(id));
      for (const a of agents) {
        if (!order.includes(a.id)) order.push(a.id);
      }
      setAgentOrder(order);
    } catch {
      setAgentOrder(agents.map((a) => a.id));
    }
  }, [agents, isManualSort]);

  // Click outside to close repo dropdown
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (
        repoDropdownOpen &&
        repoDropdownRef.current &&
        !repoDropdownRef.current.contains(e.target as Node)
      ) {
        setRepoDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [repoDropdownOpen]);

  // Unique repos for filter
  const repos = useMemo(() => Array.from(
    new Map(
      agents
        .filter((a) => a.repo?.fullName)
        .map((a) => [a.repo!.fullName, a.repo!])
    ).values()
  ), [agents]);

  // Filter by repo
  const filteredAgents = useMemo(() =>
    repoFilter
      ? agents.filter((a) => a.repo?.fullName === repoFilter)
      : agents,
    [agents, repoFilter]
  );

  // Apply manual order or use API order
  const displayAgents = useMemo(() => {
    if (!isManualSort) return filteredAgents;
    const byId = new Map(filteredAgents.map((a) => [a.id, a]));
    return agentOrder
      .map((id) => byId.get(id))
      .filter((a): a is Agent => !!a);
  }, [filteredAgents, agentOrder, isManualSort]);

  // ── Order persistence ──
  const saveOrder = useCallback((order: string[]) => {
    try {
      localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(order));
    } catch {
      /* ignore */
    }
  }, []);

  const applyReorder = useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId) return;
      const next = [...agentOrder];
      const fromIdx = next.indexOf(fromId);
      const toIdx = next.indexOf(toId);
      if (fromIdx < 0 || toIdx < 0) return;
      next.splice(fromIdx, 1);
      next.splice(toIdx, 0, fromId);
      setAgentOrder(next);
      saveOrder(next);
    },
    [agentOrder, saveOrder]
  );

  // ── Desktop drag (HTML5 Drag & Drop) ──
  const handleDragStart = useCallback((e: React.DragEvent, id: string) => {
    setDragId(id);
    e.dataTransfer.effectAllowed = "move";
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, id: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverId(id);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent, targetId: string) => {
      e.preventDefault();
      setDragOverId(null);
      if (dragId) applyReorder(dragId, targetId);
      setDragId(null);
    },
    [dragId, applyReorder]
  );

  const handleDragEnd = useCallback(() => {
    setDragId(null);
    setDragOverId(null);
  }, []);

  // ── Mobile drag (touch events) ──
  const handleTouchStart = useCallback((e: React.TouchEvent, id: string) => {
    // Only activate from the grip handle (data-grip attribute)
    const target = e.target as HTMLElement;
    if (!target.closest("[data-grip]")) return;

    const touch = e.touches[0];
    setDragId(id);

    // Create a floating clone for visual feedback
    const row = target.closest("[data-agent-id]") as HTMLElement | null;
    let clone: HTMLElement | null = null;
    if (row) {
      clone = row.cloneNode(true) as HTMLElement;
      clone.style.position = "fixed";
      clone.style.left = `${row.getBoundingClientRect().left}px`;
      clone.style.top = `${touch.clientY - 20}px`;
      clone.style.width = `${row.offsetWidth}px`;
      clone.style.opacity = "0.85";
      clone.style.zIndex = "9999";
      clone.style.pointerEvents = "none";
      clone.style.boxShadow = "0 4px 12px rgba(0,0,0,0.3)";
      clone.style.borderRadius = "8px";
      document.body.appendChild(clone);
    }

    touchDragRef.current = { id, startY: touch.clientY, clone, scrollInterval: null };
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    const ref = touchDragRef.current;
    if (!ref) return;
    e.preventDefault(); // prevent scroll while dragging

    const touch = e.touches[0];

    // Move clone
    if (ref.clone) {
      ref.clone.style.top = `${touch.clientY - 20}px`;
    }

    // Auto-scroll the list when near edges
    const list = listRef.current;
    if (list) {
      const rect = list.getBoundingClientRect();
      const edgeZone = 40;
      if (ref.scrollInterval) {
        clearInterval(ref.scrollInterval);
        ref.scrollInterval = null;
      }
      if (touch.clientY < rect.top + edgeZone) {
        ref.scrollInterval = setInterval(() => list.scrollBy(0, -8), 16);
      } else if (touch.clientY > rect.bottom - edgeZone) {
        ref.scrollInterval = setInterval(() => list.scrollBy(0, 8), 16);
      }
    }

    // Find which agent row the finger is over
    // Temporarily hide the clone so elementFromPoint hits the real list
    if (ref.clone) ref.clone.style.display = "none";
    const el = document.elementFromPoint(touch.clientX, touch.clientY);
    if (ref.clone) ref.clone.style.display = "";

    const row = el?.closest("[data-agent-id]");
    const overId = row?.getAttribute("data-agent-id") || null;
    setDragOverId(overId);
  }, []);

  const handleTouchEnd = useCallback(() => {
    const ref = touchDragRef.current;
    if (ref) {
      if (ref.clone) ref.clone.remove();
      if (ref.scrollInterval) clearInterval(ref.scrollInterval);
      if (dragId && dragOverId) applyReorder(dragId, dragOverId);
    }
    touchDragRef.current = null;
    setDragId(null);
    setDragOverId(null);
  }, [dragId, dragOverId, applyReorder]);

  // Clean up clone on unmount
  useEffect(() => {
    return () => {
      if (touchDragRef.current?.clone) {
        touchDragRef.current.clone.remove();
      }
      if (touchDragRef.current?.scrollInterval) {
        clearInterval(touchDragRef.current.scrollInterval);
      }
    };
  }, []);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const bulkDelete = useCallback(async () => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    for (const id of ids) {
      try {
        await fetch(`/api/agents/${id}`, { method: "DELETE" });
      } catch {
        /* ignore */
      }
    }
    setSelectedIds(new Set());
    setIsEditMode(false);
    fetchAgents();
    if (selectedId && ids.includes(selectedId)) {
      router.push("/agents");
    }
  }, [selectedIds, selectedId, router]);

  const exitEditMode = useCallback(() => {
    setIsEditMode(false);
    setSelectedIds(new Set());
  }, []);

  const canDrag = isEditMode && isManualSort;

  return (
    <>
      {/* Mobile backdrop overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          onClick={close}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`
          fixed inset-y-0 left-0 z-50 shadow-[2px_0_8px_-2px_rgba(0,0,0,0.3)] flex flex-col bg-card shrink-0
          transform transition-transform duration-200 ease-in-out
          md:static md:relative md:translate-x-0
          ${isOpen ? "translate-x-0" : "-translate-x-full"}
        `}
        style={{
          width: `${width}px`,
          minWidth: `${SIDEBAR_MIN}px`,
        }}
      >
        {/* Header */}
        <div className="px-3 h-16 flex items-center justify-between gap-2 shrink-0 shadow-[0_2px_8px_-2px_rgba(0,0,0,0.2)] z-10">
          <img src="/grepy-logo.png" alt="Grepy" className="h-8 shrink-0" />
          <div className="flex items-center gap-1 min-w-0">
            {/* Repo filter */}
            <div ref={repoDropdownRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setRepoDropdownOpen((o) => !o)}
                className="flex items-center gap-0.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors max-w-24"
                title="Filter by repo"
              >
                <span className="truncate">
                  {repoFilter ? repos.find((r) => r.fullName === repoFilter)?.fullName ?? repoFilter : "All"}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </button>
              {repoDropdownOpen && (
                <div className="absolute top-full left-0 mt-1 w-48 rounded-lg border border-border bg-popover shadow-lg z-50 py-1 max-h-48 overflow-y-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setRepoFilter(null);
                      setRepoDropdownOpen(false);
                    }}
                    className={`w-full px-3 py-1.5 text-left text-xs transition-colors hover:bg-accent ${!repoFilter ? "text-primary font-medium" : "text-foreground"}`}
                  >
                    All repos
                  </button>
                  {repos.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setRepoFilter(r.fullName);
                        setRepoDropdownOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 text-left text-xs transition-colors hover:bg-accent truncate ${repoFilter === r.fullName ? "text-primary font-medium" : "text-foreground"}`}
                      title={r.fullName}
                    >
                      {r.fullName}
                    </button>
                  ))}
                  {repos.length === 0 && (
                    <p className="px-3 py-1.5 text-[10px] text-muted-foreground">No repos</p>
                  )}
                </div>
              )}
            </div>
            {/* Edit mode toggle */}
            <button
              onClick={() => (isEditMode ? exitEditMode() : setIsEditMode(true))}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                isEditMode
                  ? "bg-primary/20 text-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
              aria-label={isEditMode ? "Exit edit mode" : "Edit agents"}
              title={isEditMode ? "Done" : (isManualSort ? "Reorder & delete" : "Select & delete")}
            >
              {isEditMode ? <Check className="h-4 w-4" /> : <Pencil className="h-3.5 w-3.5" />}
            </button>
            {/* Close — mobile only */}
            <button
              onClick={close}
              className="flex md:hidden h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors shrink-0"
              aria-label="Close sidebar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Edit mode: bulk delete bar */}
        {isEditMode && selectedIds.size > 0 && (
          <div className="px-3 py-2 shadow-[0_2px_8px_-2px_rgba(0,0,0,0.2)] flex items-center justify-between gap-2 bg-destructive/10 rounded-b-lg z-10">
            <span className="text-xs text-foreground">
              {selectedIds.size} selected
            </span>
            <button
              onClick={bulkDelete}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-destructive hover:bg-destructive/20 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>
        )}

        {/* New agent button */}
        <div className="p-3 animate-sidebar-item">
          <button
            onClick={() => setShowCreate(true)}
            className="w-full flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/20 transition-colors"
          >
            <Plus className="h-4 w-4" />
            New agent
          </button>
        </div>

        {/* Agent list */}
        <div
          ref={listRef}
          className="flex-1 overflow-y-auto px-3 space-y-1"
          onTouchMove={canDrag ? handleTouchMove : undefined}
          onTouchEnd={canDrag ? handleTouchEnd : undefined}
          onTouchCancel={canDrag ? handleTouchEnd : undefined}
        >
          {displayAgents.map((agent, index) => (
            <div
              key={agent.id}
              data-agent-id={agent.id}
              draggable={canDrag}
              onDragStart={canDrag ? (e) => handleDragStart(e, agent.id) : undefined}
              onDragOver={canDrag ? (e) => handleDragOver(e, agent.id) : undefined}
              onDrop={canDrag ? (e) => handleDrop(e, agent.id) : undefined}
              onDragEnd={canDrag ? handleDragEnd : undefined}
              onTouchStart={canDrag ? (e) => handleTouchStart(e, agent.id) : undefined}
              style={{ animationDelay: `${60 + index * 50}ms` }}
              className={`animate-sidebar-item w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors ${
                selectedId === agent.id && !isEditMode
                  ? "bg-accent text-foreground"
                  : selectedIds.has(agent.id)
                    ? "bg-primary/20 text-foreground shadow-[inset_0_0_0_1px_var(--primary)]"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              } ${canDrag ? "pr-1" : ""} ${dragId === agent.id ? "opacity-40" : ""} ${dragOverId === agent.id && dragId !== agent.id ? "border-t-2 border-primary" : ""}`}
            >
              {isEditMode ? (
                <>
                  <button
                    type="button"
                    onClick={() => toggleSelect(agent.id)}
                    className="flex-1 min-w-0 text-left truncate block"
                  >
                    <span className={`truncate block ${agent.autoName ? "animate-shimmer italic" : ""}`}>{agent.name}</span>
                    {agent.repo && (
                      <span className="text-[10px] text-muted-foreground/70 font-mono truncate block leading-tight">
                        {agent.repo.fullName || agent.repo.name}
                      </span>
                    )}
                  </button>
                  {isManualSort && (
                    <div
                      data-grip
                      className="shrink-0 cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground p-1 touch-none"
                      aria-label="Drag to reorder"
                    >
                      <GripVertical className="h-4 w-4" />
                    </div>
                  )}
                </>
              ) : (
                <Link
                  href={`/agents/${agent.id}`}
                  prefetch={true}
                  className="w-full flex items-center gap-2 text-left"
                  onClick={() => {
                    setOptimisticId(agent.id);
                    close();
                  }}
                >
                  <Bot className="h-4 w-4 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <span className={`truncate block ${agent.autoName ? "animate-shimmer italic" : ""}`}>{agent.name}</span>
                    {agent.repo && (
                      <span className="text-[10px] text-muted-foreground/70 font-mono truncate block leading-tight">
                        {agent.repo.fullName || agent.repo.name}
                      </span>
                    )}
                  </div>
                  {agent.prMerged && (
                    <GitMerge className="h-3.5 w-3.5 shrink-0 text-purple-500" />
                  )}
                </Link>
              )}
            </div>
          ))}

          {displayAgents.length === 0 && (
            <p className="text-xs text-muted-foreground/60 text-center py-8">
              {repoFilter
                ? "No agents in this repo."
                : "No agents yet. Create one to get started."}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-3 py-2 shadow-[0_-2px_8px_-2px_rgba(0,0,0,0.2)] z-10 flex items-center gap-1">
          <Link
            href="/settings"
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
          >
            <Settings className="h-3.5 w-3.5" />
            Settings
          </Link>
          <button
            onClick={() => signOut()}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors ml-auto"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>

        {/* Resize handle — desktop only: thin visible bar, wider hit area */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          onMouseDown={handleResizeStart}
          className="group absolute top-0 right-0 w-2 h-full cursor-col-resize md:flex hidden items-center justify-end"
          style={{ touchAction: "none" }}
        >
          <div
            className="w-px h-full bg-transparent group-hover:bg-primary/30 group-active:bg-primary/40 transition-colors"
            aria-hidden
          />
        </div>

        {showCreate && (
          <CreateAgentDialog
            onClose={() => setShowCreate(false)}
            onCreate={() => {
              setShowCreate(false);
              fetchAgents();
            }}
          />
        )}
      </aside>
    </>
  );
}
