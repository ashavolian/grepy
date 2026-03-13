import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { pushAgentBranch, getAgentRepoContext } from "@/lib/agent-manager";
import {
  createPullRequest,
  getPullRequest,
  getPullRequestComments,
  getPullRequestReviews,
  getPullRequestReviewComments,
  getPullRequestChecks,
  getPullRequestFiles,
  getPullRequestCommits,
  markPRReady,
  mergePullRequest,
} from "@/lib/github";
import type { RepoContext } from "@/lib/github";
import { getActionModel, getActionPrompt } from "@/lib/action-models";
import {
  getBranchDiff,
  getCommitLog,
  getBranchBehindCount,
  updateBranch,
  resolveConflicts,
} from "@/lib/worktree-manager";
import { callModel } from "@/lib/llm";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const agent = await prisma.agent.findUnique({ where: { id } });

  if (!agent || agent.userId !== session.user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!agent.prNumber) {
    return NextResponse.json({ pr: null });
  }

  try {
    const repoCtx = await getAgentRepoContext(id);

    // Fetch all PR data in parallel
    const [pr, comments, reviews, reviewComments, checksData, files, commits] = await Promise.all([
      getPullRequest(agent.prNumber, repoCtx),
      getPullRequestComments(agent.prNumber, repoCtx).catch(() => []),
      getPullRequestReviews(agent.prNumber, repoCtx).catch(() => []),
      getPullRequestReviewComments(agent.prNumber, repoCtx).catch(() => []),
      getPullRequestChecks(agent.prNumber, repoCtx).catch(() => ({
        check_runs: [],
        total_count: 0,
      })),
      getPullRequestFiles(agent.prNumber, repoCtx).catch(() => []),
      getPullRequestCommits(agent.prNumber, repoCtx).catch(() => []),
    ]);

    // Sync merged status to database if it changed
    if (pr.merged !== agent.prMerged) {
      await prisma.agent.update({
        where: { id },
        data: { prMerged: pr.merged },
      });
    }

    // Check how far behind the base branch we are
    let behindCount = 0;
    try {
      behindCount = await getBranchBehindCount(agent.worktreePath);
    } catch {
      // best-effort
    }

    return NextResponse.json({
      pr,
      comments,
      reviews,
      reviewComments,
      checks: checksData.check_runs || [],
      files,
      commits,
      behindCount,
    });
  } catch (err: unknown) {
    console.error("[pr] GET failed:", err);
    return NextResponse.json(
      { pr: null, error: "Failed to fetch PR data" },
      { status: 500 }
    );
  }
}

/**
 * Use the configured AI model to generate a PR title and description
 * from the git diff, commit log, and conversation context.
 */
async function generatePR(
  messages: Array<{ role: string; content: string }>,
  agentName: string,
  branchName: string,
  worktreePath: string
): Promise<{ title: string; body: string }> {
  const prModel = await getActionModel("createPR");

  // Gather context
  let diff = "";
  try {
    diff = await getBranchDiff(worktreePath);
  } catch {
    diff = "(unable to retrieve diff)";
  }

  let commitLog = "";
  try {
    commitLog = await getCommitLog(worktreePath);
  } catch {
    commitLog = "";
  }

  // Truncate diff to ~20k chars to stay within token limits
  const truncatedDiff = diff.length > 20000
    ? diff.slice(0, 20000) + "\n\n... (diff truncated)"
    : diff;

  // Conversation summary: first 5 user messages
  const userMessages = messages
    .filter((m) => m.role === "user")
    .slice(0, 5)
    .map((m) => m.content.slice(0, 500))
    .join("\n\n---\n\n");

  // Load custom prompt or use default
  const systemPrompt = await getActionPrompt("createPR");

  const userContent = [
    "## Git Diff\n```\n" + truncatedDiff + "\n```",
    commitLog ? "## Commit Log\n```\n" + commitLog + "\n```" : "",
    userMessages ? "## Conversation Context\n" + userMessages : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const response = await callModel({
      model: prModel,
      system: systemPrompt,
      messages: [{ role: "user", content: userContent }],
      maxTokens: 1024,
    });

    // Parse: first line = title, rest = body
    const lines = response.trim().split("\n");
    const title = lines[0].replace(/^#+\s*/, "").trim().slice(0, 72);
    const bodyLines = lines.slice(1);
    // Skip leading blank lines to find the body
    const bodyStart = bodyLines.findIndex((l) => l.trim() !== "");
    const aiBody = bodyStart >= 0 ? bodyLines.slice(bodyStart).join("\n").trim() : "";

    // Append metadata footer
    const footer = [
      "---",
      "",
      `**Agent:** ${agentName}`,
      `**Branch:** \`${branchName}\``,
      "",
      "_Created by [Grepy](https://github.com/grepy) — AI coding agent_",
    ].join("\n");

    return {
      title: title || agentName,
      body: (aiBody ? aiBody + "\n\n" : "") + footer,
    };
  } catch (err) {
    // Fallback to simple generation if AI call fails
    console.error("[pr] AI generation failed, using fallback:", err);
    const firstUserMsg = messages.find((m) => m.role === "user");
    const fallbackTitle = firstUserMsg
      ? firstUserMsg.content.split(/[\n.!?]/)[0].trim().slice(0, 72) || agentName
      : agentName;

    return {
      title: fallbackTitle,
      body: `## Summary\n\n_AI-generated description unavailable._\n\n---\n\n**Agent:** ${agentName}\n**Branch:** \`${branchName}\`\n\n_Created by [Grepy](https://github.com/grepy) — AI coding agent_`,
    };
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const agent = await prisma.agent.findUnique({ where: { id } });

  if (!agent || agent.userId !== session.user.id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let action: string;
  let pushAfter = false;
  try {
    const body = await req.json();
    action = body.action;
    pushAfter = !!body.push;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 }
    );
  }

  if (!action || typeof action !== "string") {
    return NextResponse.json(
      { error: "Missing required field: action" },
      { status: 400 }
    );
  }

  try {
    const repoCtx = await getAgentRepoContext(id);

    if (action === "publish" || action === "create") {
      // Push branch first
      await pushAgentBranch(id);

      // Load conversation messages from database
      const dbMessages = await prisma.message.findMany({
        where: { agentId: id },
        orderBy: { createdAt: "asc" },
      });

      const messages = dbMessages.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      // AI-powered PR title and description
      const { title, body } = await generatePR(
        messages,
        agent.name,
        agent.branchName,
        agent.worktreePath
      );

      const pr = await createPullRequest(
        {
          title,
          body,
          head: agent.branchName,
          draft: false,
        },
        repoCtx
      );

      await prisma.agent.update({
        where: { id },
        data: { prNumber: pr.number, prUrl: pr.html_url },
      });

      return NextResponse.json({ pr });
    }

    if (action === "ready" && agent.prNumber) {
      await markPRReady(agent.prNumber, repoCtx);
      return NextResponse.json({ success: true });
    }

    if (action === "merge" && agent.prNumber) {
      await mergePullRequest(agent.prNumber, "squash", repoCtx);
      await prisma.agent.update({
        where: { id },
        data: { prMerged: true },
      });
      return NextResponse.json({ success: true });
    }

    if (action === "update") {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (data: Record<string, unknown>) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
          };

          try {
            send({ phase: "merging" });
            const result = await updateBranch(agent.worktreePath);
            let conflictsResolved = 0;

            if (result.conflicts) {
              send({ phase: "resolving", files: result.files });
              conflictsResolved = await resolveConflicts(agent.worktreePath);
            }

            if (pushAfter) {
              send({ phase: "pushing" });
              await pushAgentBranch(id);
            }

            send({ phase: "done", success: true, conflictsResolved });
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "Update failed";
            send({ phase: "done", success: false, error: message });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        },
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "PR operation failed";
    const stderr = err && typeof err === "object" && "stderr" in err
      ? String((err as { stderr: unknown }).stderr).trim()
      : undefined;
    const details = stderr || message;
    const noCommitsError =
      /No commits between/i.test(details) ||
      /Validation Failed/i.test(details);

    console.error("[pr]", action, "failed:", message, stderr ? `\nstderr: ${stderr}` : "");

    const errorMessage = noCommitsError
      ? `No new commits found on branch "${agent.branchName}". Make and commit at least one change before publishing.`
      : "PR operation failed";

    return NextResponse.json(
      { error: errorMessage },
      { status: noCommitsError ? 409 : 500 }
    );
  }
}
