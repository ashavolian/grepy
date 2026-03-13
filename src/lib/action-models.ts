import { getSetting } from "@/lib/settings";

export const ACTION_IDS = [
  "nameBranch",
  "createPR",
  "commitPush",
  "resolveConflicts",
  "addressReview",
] as const;

export type ActionId = (typeof ACTION_IDS)[number];

export type Complexity = "simple" | "complex";

export interface ActionDef {
  id: ActionId;
  label: string;
  complexity: Complexity;
  tip: string;
  defaultPrompt: string;
}

export const ACTION_DEFS: ActionDef[] = [
  {
    id: "nameBranch",
    label: "Name branch",
    complexity: "simple",
    tip: "Generates a branch name from the initial message",
    defaultPrompt: `You name git branches based on a user's message to a coding agent.

RULES:
- Use kebab-case (e.g. add-oauth-login, explore-codebase)
- Keep it short: 2-5 words
- Be specific and descriptive about the actual intent
- For questions or exploration tasks, describe what they're exploring (e.g. explore-repo-structure, investigate-auth-flow)
- For code changes, describe the change (e.g. add-dark-mode, fix-login-bug)
- Do NOT use conventional prefixes like feat/, fix/, refactor/ — just the descriptive name
- No issue numbers or ticket references unless mentioned

Respond with ONLY the branch name, nothing else.`,
  },
  {
    id: "createPR",
    label: "Create PR",
    complexity: "simple",
    tip: "A mid-sized model works well",
    defaultPrompt: `You are writing a GitHub pull request title and description based on the code changes.

TITLE (output on the very first line):
- Imperative mood ("Add feature" not "Added feature")
- Max 72 characters, no period at the end
- Specific about what changed

DESCRIPTION (output after a blank line):
- Start with ## Summary with 2-4 concise bullet points
- Each bullet: WHAT changed and WHY
- Add ## Breaking Changes section only if applicable
- Keep it concise but informative
- Do NOT include agent name, branch name, or credits — those are added automatically

Respond with ONLY the title and description, nothing else.`,
  },
  {
    id: "commitPush",
    label: "Commit & push",
    complexity: "simple",
    tip: "A mid-sized model works well",
    defaultPrompt: `You are deciding what to commit and writing a git commit message.

You will be given a list of changed files and a diff. Respond in this exact format:

FILES:
path/to/file1
path/to/file2

MESSAGE:
Your commit message here

RULES for selecting files:
- Include all files that are part of a coherent, logical change
- If all changes are related, include all files
- Exclude files that look like they were changed accidentally or are unrelated

RULES for the commit message:
- First line: imperative mood, max 72 characters, no period
- If the change is non-trivial, add a blank line then a brief body (2-3 lines max)
- Focus on WHAT changed and WHY, not HOW
- Do not repeat the file list in the message

Respond with ONLY the FILES and MESSAGE sections, nothing else.`,
  },
  {
    id: "resolveConflicts",
    label: "Resolve conflicts",
    complexity: "complex",
    tip: "Consider a large model for best results",
    defaultPrompt: `You are resolving git merge conflicts. For each conflicted file:
- Understand the intent of both sides of the conflict
- Produce a resolution that preserves both changes where possible
- If changes are contradictory, prefer the incoming (feature branch) version but preserve any important logic from the base
- Ensure the resolved code compiles and is logically consistent

Explain your resolution strategy briefly, then provide the resolved file contents.`,
  },
  {
    id: "addressReview",
    label: "Address review",
    complexity: "complex",
    tip: "Consider a large model for best results",
    defaultPrompt: `You are addressing code review feedback on a pull request.

For each review comment:
1. Evaluate whether the concern is valid and the suggested change improves the code
2. If valid, make the requested code change
3. If the concern is based on a misunderstanding or would make the code worse, skip it

Rules:
- Only make changes that genuinely improve the code
- Make minimal, targeted fixes — don't refactor unrelated code
- If a comment is ambiguous, interpret it in the way that best improves code quality
- Do not post replies on the PR — just fix the code`,
  },
];

export type ActionModelsMap = Partial<Record<ActionId, string>>;

export type ActionPromptsMap = Partial<Record<ActionId, string>>;

export function resolveActionModel(
  action: ActionId,
  map: ActionModelsMap,
  defaultModel: string
): string {
  return map[action] || defaultModel;
}

export async function getActionModel(action: ActionId): Promise<string> {
  const defaultModel =
    (await getSetting("ai.defaultModel")) ||
    "Anthropic::claude-sonnet-4-20250514";

  const raw = await getSetting("actions.models");
  const map: ActionModelsMap = raw ? JSON.parse(raw) : {};

  return resolveActionModel(action, map, defaultModel);
}

export async function getActionPrompt(action: ActionId): Promise<string> {
  const def = ACTION_DEFS.find((d) => d.id === action);
  if (!def) throw new Error(`Unknown action: ${action}`);

  const custom = await getSetting(`actions.${action}.prompt`);
  return custom || def.defaultPrompt;
}
