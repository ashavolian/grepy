import { resolve } from "path";
import { prisma } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { callModel, callModelStreamWithThinking } from "@/lib/llm";
import { getBranchDiff } from "@/lib/worktree-manager";
import { getCatalog, getPrompts } from "./prompt-store";
import type { ReviewSession, ReviewFinding, ReviewerProgress, Severity } from "./types";

function safeJsonParse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/** Validate that a file path stays within the worktree */
function safePath(worktreePath: string, file: string): string | null {
  const resolved = resolve(worktreePath, file);
  if (!resolved.startsWith(worktreePath + "/") && resolved !== worktreePath) return null;
  return resolved;
}

/** Extract the outermost JSON array from a string, handling nested brackets */
function extractJsonArray(text: string): string | null {
  const start = text.indexOf("[");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escape) { escape = false; continue; }
    if (ch === "\\") { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Strip markdown code fences that LLMs sometimes wrap responses in */
function stripCodeFences(text: string): string {
  return text.replace(/^```[\w]*\n?/, "").replace(/\n?```\s*$/, "");
}

// Track running reviews so we don't double-start
const runningReviews = new Set<string>();
const abortControllers = new Map<string, AbortController>();

function dbToSession(
  row: {
    id: string;
    agentId: string;
    status: string;
    promptsSelected: string;
    reviewers: string;
    completed: number;
    total: number;
    error: string | null;
    findings: Array<{
      id: string;
      promptSlug: string;
      promptTitle: string;
      title: string;
      description: string;
      severity: string;
      file: string;
      lineStart: number | null;
      lineEnd: number | null;
      status: string;
      fixError: string | null;
      fixDiff: string | null;
    }>;
  }
): ReviewSession {
  return {
    agentId: row.agentId,
    status: row.status as ReviewSession["status"],
    findings: row.findings.map((f) => ({
      id: f.id,
      promptSlug: f.promptSlug,
      promptTitle: f.promptTitle,
      title: f.title,
      description: f.description,
      severity: f.severity as Severity,
      file: f.file,
      lineRange: f.lineStart != null && f.lineEnd != null ? [f.lineStart, f.lineEnd] : undefined,
      status: f.status as ReviewFinding["status"],
      fixError: f.fixError ?? undefined,
      fixDiff: f.fixDiff ?? undefined,
    })),
    promptsSelected: safeJsonParse(row.promptsSelected, []),
    reviewers: safeJsonParse(row.reviewers, []) as ReviewerProgress[],
    progress: { completed: row.completed, total: row.total },
    error: row.error ?? undefined,
  };
}

export async function getSession(agentId: string): Promise<ReviewSession | null> {
  const row = await prisma.reviewSession.findUnique({
    where: { agentId },
    include: { findings: { orderBy: { createdAt: "asc" } } },
  });
  if (!row) return null;
  return dbToSession(row);
}

async function getReviewModel(key: "review.orchestratorModel" | "review.subagentModel"): Promise<string> {
  const model = await getSetting(key);
  if (model) return model;
  return (await getSetting("ai.defaultModel")) || "Anthropic::claude-sonnet-4-20250514";
}

async function getMaxSubagents(): Promise<number> {
  const val = await getSetting("review.maxSubagents");
  return val ? parseInt(val, 10) || 5 : 5;
}

// ── Reviewer selection (search → select) ─────────────────────────────

let catalogLines: string[] | null = null;

async function loadCatalogLines(): Promise<string[]> {
  if (!catalogLines) {
    const catalog = await getCatalog();
    catalogLines = catalog.split("\n").filter(Boolean);
  }
  return catalogLines;
}

/**
 * Step 1: LLM analyzes the diff and produces search terms.
 */
async function generateSearchTerms(
  model: string,
  diff: string
): Promise<string[]> {
  const truncatedDiff = diff.length > 10000
    ? diff.slice(0, 10000) + "\n\n[... diff truncated ...]"
    : diff;

  const response = await callModel({
    model,
    system: "You analyze code diffs and produce search terms. Return only a JSON array of strings, nothing else. Do not explain your reasoning.",
    messages: [{
      role: "user",
      content: `Analyze this diff and produce search terms to find relevant code review prompts. Include:
- Languages and frameworks used (e.g. "TypeScript", "React", "Node.js", "Express")
- Patterns and concerns visible in the code (e.g. "error handling", "async await", "security", "SQL injection", "authentication")
- Types of code being changed (e.g. "API routes", "database queries", "UI components", "configuration")

Return 5-15 diverse search terms as a JSON array.

\`\`\`diff
${truncatedDiff}
\`\`\``,
    }],
    maxTokens: 1024,
    reasoningEffort: "none",
  });

  const jsonStr = extractJsonArray(response);
  if (!jsonStr) {
    console.warn("[review] Failed to extract search terms from LLM response");
    return [];
  }

  try {
    const terms = (JSON.parse(jsonStr) as unknown[]).filter((s): s is string => typeof s === "string");
    return terms.map((t) => t.toLowerCase());
  } catch {
    console.warn("[review] Failed to parse search terms");
    return [];
  }
}

/**
 * Step 2: Search catalog entries using the LLM-generated terms.
 * Each entry is scored by how many search terms match its slug, title, label, or language.
 */
function searchCatalog(
  lines: string[],
  terms: string[],
  maxResults = 50
): string[] {
  if (terms.length === 0) return [];

  const scored = lines.map((line) => {
    const lower = line.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (lower.includes(term)) score++;
    }
    return { line, score };
  });

  return scored
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults)
    .map((r) => r.line);
}

/**
 * Step 3: LLM picks the final reviewers from the search results.
 */
async function selectFromCandidates(
  model: string,
  diff: string,
  candidates: string[],
  maxSubagents: number
): Promise<string[]> {
  const truncatedDiff = diff.length > 15000
    ? diff.slice(0, 15000) + "\n\n[... diff truncated ...]"
    : diff;

  const response = await callModel({
    model,
    system: "You select code reviewers. Return only a JSON array of slugs, nothing else. Do not explain your reasoning.",
    messages: [{
      role: "user",
      content: `You are a code review orchestrator. Select the best reviewer prompts for this diff.

## Candidate reviewers (format: slug|title|label|language)
${candidates.join("\n")}

## Code diff
\`\`\`diff
${truncatedDiff}
\`\`\`

Select at most ${maxSubagents} reviewer prompts that will catch the most important issues.
- Pick prompts that match the languages, frameworks, and patterns in the diff
- Cover different aspects (don't pick multiple prompts about the same thing)
- Prioritize security, error handling, and correctness when relevant

Return ONLY a JSON array of slug strings. Example: ["slug-one", "slug-two"]`,
    }],
    maxTokens: 2048,
    reasoningEffort: "none",
  });

  const jsonStr2 = extractJsonArray(response);
  if (!jsonStr2) return [];

  try {
    return (JSON.parse(jsonStr2) as unknown[]).filter((s): s is string => typeof s === "string");
  } catch {
    return [];
  }
}

async function selectReviewers(
  model: string,
  diff: string,
  maxSubagents: number
): Promise<string[]> {
  const lines = await loadCatalogLines();

  // Step 1: LLM generates search terms from the diff
  console.log(`[review] Step 1: Generating search terms from diff...`);
  const terms = await generateSearchTerms(model, diff);
  console.log(`[review] Search terms: ${terms.join(", ")}`);

  if (terms.length === 0) {
    console.warn("[review] No search terms generated");
    return [];
  }

  // Step 2: Search catalog with those terms
  const candidates = searchCatalog(lines, terms);
  console.log(`[review] Step 2: Found ${candidates.length} candidates from ${lines.length} catalog entries`);

  if (candidates.length === 0) {
    console.warn("[review] No catalog matches for search terms");
    return [];
  }

  // Step 3: LLM picks final reviewers from candidates
  console.log(`[review] Step 3: LLM selecting from ${candidates.length} candidates...`);
  const slugs = await selectFromCandidates(model, diff, candidates, maxSubagents);
  console.log(`[review] Selected ${slugs.length} prompts: ${slugs.join(", ")}`);

  return slugs;
}

// ── DB helpers ───────────────────────────────────────────────────────────

async function upsertSession(agentId: string, data: {
  status: string;
  promptsSelected?: string[];
  reviewers?: ReviewerProgress[];
  completed?: number;
  total?: number;
  error?: string | null;
}) {
  await prisma.reviewSession.upsert({
    where: { agentId },
    create: {
      agentId,
      status: data.status,
      promptsSelected: JSON.stringify(data.promptsSelected ?? []),
      reviewers: JSON.stringify(data.reviewers ?? []),
      completed: data.completed ?? 0,
      total: data.total ?? 0,
      error: data.error ?? null,
    },
    update: {
      status: data.status,
      ...(data.promptsSelected !== undefined && { promptsSelected: JSON.stringify(data.promptsSelected) }),
      ...(data.reviewers !== undefined && { reviewers: JSON.stringify(data.reviewers) }),
      ...(data.completed !== undefined && { completed: data.completed }),
      ...(data.total !== undefined && { total: data.total }),
      ...(data.error !== undefined && { error: data.error }),
    },
  });
}

async function updateReviewers(agentId: string, reviewers: ReviewerProgress[], completed: number) {
  await prisma.reviewSession.update({
    where: { agentId },
    data: {
      reviewers: JSON.stringify(reviewers),
      completed,
    },
  });
}

// ── Main review flow ────────────────────────────────────────────────────

export async function cancelReview(agentId: string): Promise<void> {
  const controller = abortControllers.get(agentId);
  if (controller) {
    controller.abort();
    abortControllers.delete(agentId);
  }
  runningReviews.delete(agentId);
  await upsertSession(agentId, { status: "idle", error: null });
}

export async function startReview(agentId: string, worktreePath: string): Promise<ReviewSession> {
  if (runningReviews.has(agentId)) {
    const existing = await getSession(agentId);
    if (existing) return existing;
  }

  // Delete old findings, reset session
  const existingSession = await prisma.reviewSession.findUnique({ where: { agentId } });
  if (existingSession) {
    await prisma.reviewFinding.deleteMany({ where: { sessionId: existingSession.id } });
  }

  await upsertSession(agentId, { status: "selecting-prompts", promptsSelected: [], reviewers: [], completed: 0, total: 0, error: null });

  runningReviews.add(agentId);

  // Set up abort controller for cancellation
  const existingController = abortControllers.get(agentId);
  if (existingController) existingController.abort();
  const controller = new AbortController();
  abortControllers.set(agentId, controller);

  runReview(agentId, worktreePath, controller.signal).catch(async (err) => {
    if (err.name === "AbortError" || controller.signal.aborted) {
      console.log("[review] Review cancelled");
      return;
    }
    console.error("[review] runReview top-level catch:", err);
    await upsertSession(agentId, { status: "error", error: err.message || "Review failed" });
  }).finally(() => {
    runningReviews.delete(agentId);
    abortControllers.delete(agentId);
  });

  return (await getSession(agentId))!;
}

async function runReview(agentId: string, worktreePath: string, signal: AbortSignal) {
  console.log(`[review] Starting review for worktree: ${worktreePath}`);

  // 1. Get diff
  let diff: string;
  try {
    diff = await getBranchDiff(worktreePath);
  } catch (err: any) {
    console.error("[review] getBranchDiff failed:", err.message);
    await upsertSession(agentId, { status: "error", error: `Failed to get diff: ${err.message}` });
    return;
  }

  if (!diff || diff.trim().length === 0) {
    await upsertSession(agentId, { status: "error", error: "No changes to review" });
    return;
  }

  console.log(`[review] Diff length: ${diff.length} chars`);

  if (signal.aborted) return;

  // 2. Select prompts via single LLM call
  const orchestratorModel = await getReviewModel("review.orchestratorModel");
  const maxSubagents = await getMaxSubagents();

  console.log(`[review] Orchestrator model: ${orchestratorModel}, max subagents: ${maxSubagents}`);

  let selectedSlugs: string[];
  try {
    selectedSlugs = await selectReviewers(orchestratorModel, diff, maxSubagents);
  } catch (err: any) {
    console.error("[review] Orchestrator failed:", err.message || err);
    await upsertSession(agentId, { status: "error", error: `Orchestrator failed: ${err.message || "Unknown error"}` });
    return;
  }

  if (selectedSlugs.length === 0) {
    await upsertSession(agentId, { status: "done" });
    return;
  }

  if (signal.aborted) return;

  selectedSlugs = selectedSlugs.slice(0, maxSubagents);
  console.log(`[review] Selected prompts: ${selectedSlugs.join(", ")}`);

  // 3. Fetch full prompts
  const prompts = await getPrompts(selectedSlugs);
  const reviewers: ReviewerProgress[] = prompts.map((p) => ({
    slug: p.slug,
    title: p.title,
    status: "queued" as const,
    findingCount: 0,
  }));

  await upsertSession(agentId, {
    status: "reviewing",
    promptsSelected: selectedSlugs,
    reviewers,
    completed: 0,
    total: prompts.length,
  });

  // 4. Get the session row ID for findings
  const sessionRow = await prisma.reviewSession.findUnique({ where: { agentId } });
  if (!sessionRow) return;

  // 5. Run sub-agents concurrently
  const subagentModel = await getReviewModel("review.subagentModel");
  const truncatedDiff = diff.length > 30000
    ? diff.slice(0, 30000) + "\n\n[... diff truncated ...]"
    : diff;

  const getCompletedCount = () => reviewers.filter(r => r.status === "done" || r.status === "error").length;

  // Mark all reviewers as running before dispatching LLM calls
  for (const r of reviewers) r.status = "running";
  await updateReviewers(agentId, reviewers, getCompletedCount());

  const reviewPromises = prompts.map(async (prompt, idx) => {
    if (signal.aborted) return;

    try {
      if (signal.aborted) return;
      console.log(`[review] Running sub-agent: ${prompt.slug}`);
      const response = await callModel({
        model: subagentModel,
        system: `You are a code reviewer. Your review focus is:

**${prompt.title}**
${prompt.body}

Review the given code diff and find issues related to your focus area. For each issue found, provide:
- title: A short title for the issue
- description: Markdown explanation of the problem and how to fix it
- severity: "critical", "warning", or "suggestion"
- file: The file path where the issue occurs
- lineRange: [startLine, endLine] if applicable, or null

Return ONLY a JSON array of findings. If no issues are found for your focus area, return an empty array [].

Example: [{"title": "Missing error handling", "description": "The catch block...", "severity": "warning", "file": "src/api/route.ts", "lineRange": [15, 20]}]`,
        messages: [
          {
            role: "user",
            content: `Review this diff:\n\n\`\`\`diff\n${truncatedDiff}\n\`\`\``,
          },
        ],
        maxTokens: 4096,
        reasoningEffort: "none",
      });

      const jsonStr = extractJsonArray(response);
      if (!jsonStr) {
        reviewers[idx].status = "done";
        await updateReviewers(agentId, reviewers, getCompletedCount());
        return;
      }

      let raw: Array<{
        title: string;
        description: string;
        severity: string;
        file: string;
        lineRange?: [number, number] | null;
      }>;
      try {
        raw = JSON.parse(jsonStr);
      } catch {
        console.warn(`[review] Sub-agent ${prompt.slug} returned malformed JSON:`, jsonStr.slice(0, 200));
        reviewers[idx].status = "done";
        await updateReviewers(agentId, reviewers, getCompletedCount());
        return;
      }

      if (!Array.isArray(raw)) {
        console.warn(`[review] Sub-agent ${prompt.slug} returned non-array JSON`);
        reviewers[idx].status = "done";
        await updateReviewers(agentId, reviewers, getCompletedCount());
        return;
      }

      // Insert findings into DB immediately
      for (const f of raw) {
        await prisma.reviewFinding.create({
          data: {
            sessionId: sessionRow.id,
            promptSlug: prompt.slug,
            promptTitle: prompt.title,
            title: f.title || "Untitled finding",
            description: f.description || "",
            severity: ["critical", "warning", "suggestion"].includes(f.severity) ? f.severity : "suggestion",
            file: f.file || "unknown",
            lineStart: Array.isArray(f.lineRange) ? f.lineRange[0] : null,
            lineEnd: Array.isArray(f.lineRange) ? f.lineRange[1] : null,
            status: "pending",
          },
        });
      }

      reviewers[idx].findingCount = raw.length;
      reviewers[idx].status = "done";
      await updateReviewers(agentId, reviewers, getCompletedCount());
    } catch (err: any) {
      console.error(`[review] Sub-agent ${prompt.slug} failed:`, err.message);
      reviewers[idx].status = "error";
      await updateReviewers(agentId, reviewers, getCompletedCount());
    }
  });

  await Promise.all(reviewPromises);

  await upsertSession(agentId, { status: "done", reviewers, completed: getCompletedCount() });
  console.log(`[review] Done!`);
}

// ── Fix & status helpers ────────────────────────────────────────────────

export async function applyFix(
  _agentId: string,
  findingId: string,
  worktreePath: string
): Promise<ReviewFinding | null> {
  const finding = await prisma.reviewFinding.findUnique({ where: { id: findingId } });
  if (!finding) return null;

  await prisma.reviewFinding.update({ where: { id: findingId }, data: { status: "fixing" } });

  try {
    const { readFile, writeFile } = await import("fs/promises");

    const filePath = safePath(worktreePath, finding.file);
    if (!filePath) {
      await prisma.reviewFinding.update({
        where: { id: findingId },
        data: { status: "error", fixError: `Invalid file path: ${finding.file}` },
      });
      const updated = await prisma.reviewFinding.findUnique({ where: { id: findingId } });
      return updated ? dbFindingToType(updated) : null;
    }

    let fileContent: string;
    try {
      fileContent = await readFile(filePath, "utf-8");
    } catch {
      await prisma.reviewFinding.update({
        where: { id: findingId },
        data: { status: "error", fixError: `Could not read file: ${finding.file}` },
      });
      const updated = await prisma.reviewFinding.findUnique({ where: { id: findingId } });
      return updated ? dbFindingToType(updated) : null;
    }

    const subagentModel = await getReviewModel("review.subagentModel");

    const response = await callModel({
      model: subagentModel,
      system: FIX_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `File: ${finding.file}\n\nFinding: ${finding.title}\n${finding.description}\n\nCurrent file content:\n${fileContent}`,
        },
      ],
      maxTokens: 8192,
    });

    await writeFile(filePath, stripCodeFences(response));
    await prisma.reviewFinding.update({ where: { id: findingId }, data: { status: "fixed" } });
  } catch (err: any) {
    await prisma.reviewFinding.update({
      where: { id: findingId },
      data: { status: "error", fixError: err.message || "Fix failed" },
    });
  }

  const updated = await prisma.reviewFinding.findUnique({ where: { id: findingId } });
  return updated ? dbFindingToType(updated) : null;
}

const FIX_SYSTEM_PROMPT = `You are a code fixer. Given a file and a review finding, output the complete fixed file content.

IMPORTANT: Return ONLY the file content, nothing else. No markdown code fences, no explanations. Just the raw file content that should replace the current file.`;

/**
 * Stream-based fix: yields text chunks as the LLM generates the fix.
 * Writes the file and updates DB status on completion.
 */
/** Resolve which model will be used for a fix (for UI display). */
export async function resolveFixModel(): Promise<string> {
  return getReviewModel("review.subagentModel");
}

export type FixStreamEvent =
  | { type: "thinking"; text: string }
  | { type: "text"; text: string }
  | { type: "diff"; diff: string };

/** Create a simple unified diff between two strings */
function createUnifiedDiff(oldContent: string, newContent: string, fileName: string): string {
  const oldLines = oldContent.split("\n");
  const newLines = newContent.split("\n");
  const result: string[] = [`--- a/${fileName}`, `+++ b/${fileName}`];

  // Simple line-by-line diff: find changed regions
  const maxLen = Math.max(oldLines.length, newLines.length);
  let lineDelta = 0; // cumulative line count difference (new - old) from prior hunks
  let i = 0;
  while (i < maxLen) {
    if (i >= oldLines.length || i >= newLines.length || oldLines[i] !== newLines[i]) {
      // Found a difference — collect the hunk
      const hunkStart = Math.max(0, i - 3);
      let hunkEndOld = i;
      let hunkEndNew = i;

      // Extend to find end of changed region
      while (hunkEndOld < oldLines.length || hunkEndNew < newLines.length) {
        if (hunkEndOld < oldLines.length && hunkEndNew < newLines.length && oldLines[hunkEndOld] === newLines[hunkEndNew]) {
          // Check if we have 3 consecutive matching lines (end of hunk)
          let matchCount = 0;
          while (
            hunkEndOld + matchCount < oldLines.length &&
            hunkEndNew + matchCount < newLines.length &&
            oldLines[hunkEndOld + matchCount] === newLines[hunkEndNew + matchCount] &&
            matchCount < 3
          ) matchCount++;
          if (matchCount >= 3) {
            hunkEndOld += 3;
            hunkEndNew += 3;
            break;
          }
        }
        if (hunkEndOld < oldLines.length) hunkEndOld++;
        if (hunkEndNew < newLines.length) hunkEndNew++;
      }

      // Output hunk header
      const oldCount = hunkEndOld - hunkStart;
      const newCount = hunkEndNew - hunkStart;
      const oldFileStart = hunkStart + 1 - lineDelta;
      const newFileStart = hunkStart + 1;
      result.push(`@@ -${oldFileStart},${oldCount} +${newFileStart},${newCount} @@`);

      // Context before
      for (let c = hunkStart; c < i; c++) {
        result.push(` ${oldLines[c] ?? ""}`);
      }

      // Changed lines
      let oi = i, ni = i;
      while (oi < hunkEndOld - 3 || ni < hunkEndNew - 3) {
        if (oi < oldLines.length && (ni >= newLines.length || oldLines[oi] !== newLines[ni])) {
          result.push(`-${oldLines[oi]}`);
          oi++;
        } else if (ni < newLines.length && (oi >= oldLines.length || oldLines[oi] !== newLines[ni])) {
          result.push(`+${newLines[ni]}`);
          ni++;
        } else {
          result.push(` ${oldLines[oi] ?? ""}`);
          oi++;
          ni++;
        }
      }

      // Context after
      const contextEnd = Math.min(hunkEndOld, hunkEndNew);
      for (let c = Math.max(oi, ni); c < contextEnd; c++) {
        if (c < oldLines.length) result.push(` ${oldLines[c]}`);
      }

      lineDelta += newCount - oldCount;
      i = Math.max(hunkEndOld, hunkEndNew);
    } else {
      i++;
    }
  }

  return result.length > 2 ? result.join("\n") : "";
}

export async function* streamFix(
  findingId: string,
  worktreePath: string,
): AsyncGenerator<FixStreamEvent> {
  const { readFile, writeFile } = await import("fs/promises");

  const finding = await prisma.reviewFinding.findUnique({ where: { id: findingId } });
  if (!finding) throw new Error("Finding not found");

  const [, subagentModel] = await Promise.all([
    prisma.reviewFinding.update({ where: { id: findingId }, data: { status: "fixing" } }),
    getReviewModel("review.subagentModel"),
  ]);

  console.log(`[fix] streamFix: finding=${findingId}, file=${finding.file}, model=${subagentModel}, worktree=${worktreePath}`);

  const filePath = safePath(worktreePath, finding.file);
  if (!filePath) {
    await prisma.reviewFinding.update({
      where: { id: findingId },
      data: { status: "error", fixError: `Invalid file path: ${finding.file}` },
    });
    throw new Error(`Invalid file path: ${finding.file}`);
  }

  let fileContent: string;
  try {
    fileContent = await readFile(filePath, "utf-8");
  } catch {
    await prisma.reviewFinding.update({
      where: { id: findingId },
      data: { status: "error", fixError: `Could not read file: ${finding.file}` },
    });
    throw new Error(`Could not read file: ${finding.file}`);
  }

  let fullResponse = "";
  try {
    const stream = callModelStreamWithThinking({
      model: subagentModel,
      system: FIX_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `File: ${finding.file}\n\nFinding: ${finding.title}\n${finding.description}\n\nCurrent file content:\n${fileContent}`,
        },
      ],
      maxTokens: 8192,
      thinkingBudget: 4096,
    });

    for await (const event of stream) {
      if (event.type === "thinking") {
        yield { type: "thinking", text: event.text };
      } else {
        fullResponse += event.text;
        yield { type: "text", text: event.text };
      }
    }

    const fixedContent = stripCodeFences(fullResponse);
    await writeFile(filePath, fixedContent);

    // Compute and emit diff
    const diff = createUnifiedDiff(fileContent, fixedContent, finding.file);
    if (diff) {
      yield { type: "diff", diff };
    }

    await prisma.reviewFinding.update({ where: { id: findingId }, data: { status: "fixed", fixDiff: diff || null } });
  } catch (err: any) {
    await prisma.reviewFinding.update({
      where: { id: findingId },
      data: { status: "error", fixError: err.message || "Fix failed" },
    });
    throw err;
  }
}

function dbFindingToType(f: {
  id: string;
  promptSlug: string;
  promptTitle: string;
  title: string;
  description: string;
  severity: string;
  file: string;
  lineStart: number | null;
  lineEnd: number | null;
  status: string;
  fixError: string | null;
  fixDiff: string | null;
}): ReviewFinding {
  return {
    id: f.id,
    promptSlug: f.promptSlug,
    promptTitle: f.promptTitle,
    title: f.title,
    description: f.description,
    severity: f.severity as Severity,
    file: f.file,
    lineRange: f.lineStart != null && f.lineEnd != null ? [f.lineStart, f.lineEnd] : undefined,
    status: f.status as ReviewFinding["status"],
    fixError: f.fixError ?? undefined,
    fixDiff: f.fixDiff ?? undefined,
  };
}

export async function updateFindingStatus(
  _agentId: string,
  findingId: string,
  status: "approved" | "denied"
): Promise<ReviewFinding | null> {
  const finding = await prisma.reviewFinding.findUnique({ where: { id: findingId } });
  if (!finding) return null;

  await prisma.reviewFinding.update({ where: { id: findingId }, data: { status } });
  const updated = await prisma.reviewFinding.findUnique({ where: { id: findingId } });
  return updated ? dbFindingToType(updated) : null;
}
