import { getSetting } from "./settings";
import { isManagedInstance, refreshGithubToken } from "./control-plane";

/** Optional override for per-repo GitHub operations */
export interface RepoContext {
  owner: string;
  repoName: string;
  baseBranch?: string;
}

async function githubFetch(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const token = await getSetting("github.token");
  if (!token) throw new Error("GitHub token not configured");

  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.v3+json",
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  // Lazy token refresh: if 401 and managed instance, re-fetch from control plane
  // Only retry safe (idempotent, no-body) requests to avoid replaying consumed streams
  if (res.status === 401 && isManagedInstance() && (!options.method || options.method === "GET" || options.method === "HEAD")) {
    const refreshed = await refreshGithubToken();
    if (refreshed) {
      const newToken = await getSetting("github.token");
      const retryRes = await fetch(`https://api.github.com${path}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${newToken}`,
          Accept: "application/vnd.github.v3+json",
          "Content-Type": "application/json",
          ...options.headers,
        },
      });
      if (!retryRes.ok) {
        const body = await retryRes.text();
        throw new Error(`GitHub API error ${retryRes.status}: ${body}`);
      }
      return retryRes;
    }
  }

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API error ${res.status}: ${body}`);
  }

  return res;
}

async function resolveRepo(ctx?: RepoContext): Promise<{ owner: string; repo: string }> {
  const owner = ctx?.owner ?? (await getSetting("github.owner"));
  const repo = ctx?.repoName ?? (await getSetting("github.repo"));
  if (!owner || !repo) throw new Error("GitHub owner/repo not configured");
  return { owner, repo };
}

export async function createPullRequest(
  params: {
    title: string;
    body: string;
    head: string;
    base?: string;
    draft?: boolean;
  },
  repoCtx?: RepoContext
): Promise<{ number: number; url: string; html_url: string }> {
  const { owner, repo } = await resolveRepo(repoCtx);
  const baseBranch =
    params.base || repoCtx?.baseBranch || (await getSetting("repo.baseBranch")) || "main";

  const res = await githubFetch(`/repos/${owner}/${repo}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: params.title,
      body: params.body,
      head: params.head,
      base: baseBranch,
      draft: params.draft ?? true,
    }),
  });

  return res.json();
}

export async function getPullRequest(prNumber: number, repoCtx?: RepoContext): Promise<any> {
  const { owner, repo } = await resolveRepo(repoCtx);
  const res = await githubFetch(`/repos/${owner}/${repo}/pulls/${prNumber}`);
  return res.json();
}

export async function markPRReady(prNumber: number, repoCtx?: RepoContext): Promise<void> {
  const { owner, repo } = await resolveRepo(repoCtx);
  await githubFetch(`/repos/${owner}/${repo}/pulls/${prNumber}`, {
    method: "PATCH",
    body: JSON.stringify({ draft: false }),
  });
}

export async function mergePullRequest(
  prNumber: number,
  method: "merge" | "squash" | "rebase" = "squash",
  repoCtx?: RepoContext
): Promise<void> {
  const { owner, repo } = await resolveRepo(repoCtx);
  await githubFetch(`/repos/${owner}/${repo}/pulls/${prNumber}/merge`, {
    method: "PUT",
    body: JSON.stringify({ merge_method: method }),
  });
}

export async function getPullRequestComments(
  prNumber: number,
  repoCtx?: RepoContext
): Promise<any[]> {
  const { owner, repo } = await resolveRepo(repoCtx);
  const res = await githubFetch(
    `/repos/${owner}/${repo}/issues/${prNumber}/comments?per_page=100`
  );
  return res.json();
}

export async function getPullRequestReviews(
  prNumber: number,
  repoCtx?: RepoContext
): Promise<any[]> {
  const { owner, repo } = await resolveRepo(repoCtx);
  const res = await githubFetch(
    `/repos/${owner}/${repo}/pulls/${prNumber}/reviews`
  );
  return res.json();
}

export async function getPullRequestChecks(
  prNumber: number,
  repoCtx?: RepoContext
): Promise<{ check_runs: any[]; total_count: number }> {
  const { owner, repo } = await resolveRepo(repoCtx);

  // Get PR head SHA first
  const pr = await getPullRequest(prNumber, repoCtx);
  const sha = pr.head?.sha;
  if (!sha) return { check_runs: [], total_count: 0 };

  const res = await githubFetch(
    `/repos/${owner}/${repo}/commits/${sha}/check-runs`
  );
  return res.json();
}

export async function getPullRequestReviewComments(
  prNumber: number,
  repoCtx?: RepoContext
): Promise<any[]> {
  const { owner, repo } = await resolveRepo(repoCtx);
  const res = await githubFetch(
    `/repos/${owner}/${repo}/pulls/${prNumber}/comments?per_page=100`
  );
  return res.json();
}

export async function getPullRequestFiles(
  prNumber: number,
  repoCtx?: RepoContext
): Promise<any[]> {
  const { owner, repo } = await resolveRepo(repoCtx);
  const res = await githubFetch(
    `/repos/${owner}/${repo}/pulls/${prNumber}/files?per_page=100`
  );
  return res.json();
}

export async function getPullRequestCommits(
  prNumber: number,
  repoCtx?: RepoContext
): Promise<any[]> {
  const { owner, repo } = await resolveRepo(repoCtx);
  const res = await githubFetch(
    `/repos/${owner}/${repo}/pulls/${prNumber}/commits?per_page=100`
  );
  return res.json();
}

export async function testGitHubConnection(): Promise<{
  success: boolean;
  user?: string;
  error?: string;
}> {
  try {
    const res = await githubFetch("/user");
    const data = await res.json();
    return { success: true, user: data.login };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
