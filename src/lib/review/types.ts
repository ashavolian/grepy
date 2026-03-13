export type FindingStatus = "pending" | "approved" | "denied" | "fixing" | "fixed" | "error";
export type Severity = "critical" | "warning" | "suggestion";
export type ReviewSessionStatus = "idle" | "selecting-prompts" | "reviewing" | "done" | "error";

export interface ReviewFinding {
  id: string;
  promptSlug: string;
  promptTitle: string;
  title: string;
  description: string;
  severity: Severity;
  file: string;
  lineRange?: [number, number];
  status: FindingStatus;
  fixError?: string;
  fixDiff?: string;
}

export type ReviewerStatus = "queued" | "running" | "done" | "error";

export interface ReviewerProgress {
  slug: string;
  title: string;
  status: ReviewerStatus;
  findingCount: number;
}

export interface ReviewSession {
  agentId: string;
  status: ReviewSessionStatus;
  findings: ReviewFinding[];
  promptsSelected: string[];
  reviewers: ReviewerProgress[];
  progress: { completed: number; total: number };
  error?: string;
}
