import type { ToolDefinition } from "./types";

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "read_file",
    description:
      "Read the contents of a file. Returns file content with line numbers. Use offset/limit for large files.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description: "Path to the file (relative to working directory)",
        },
        offset: {
          type: "number",
          description: "Line number to start reading from (1-based)",
        },
        limit: {
          type: "number",
          description: "Maximum number of lines to read",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description:
      "Write content to a file. Creates the file if it doesn't exist, overwrites if it does.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description: "Path to the file (relative to working directory)",
        },
        content: {
          type: "string",
          description: "Content to write to the file",
        },
        create_directories: {
          type: "boolean",
          description:
            "Create parent directories if they don't exist (default: true)",
        },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description:
      "Edit a file by replacing an exact text match. The old_text must match exactly (including whitespace/indentation).",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description: "Path to the file (relative to working directory)",
        },
        old_text: {
          type: "string",
          description: "The exact text to find and replace",
        },
        new_text: {
          type: "string",
          description: "The replacement text",
        },
      },
      required: ["path", "old_text", "new_text"],
    },
  },
  {
    name: "list_directory",
    description:
      "List the contents of a directory. Returns file and directory names.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description:
            "Path to the directory (relative to working directory, default: '.')",
        },
        recursive: {
          type: "boolean",
          description: "List recursively (default: false)",
        },
        max_depth: {
          type: "number",
          description: "Maximum depth for recursive listing (default: 3)",
        },
      },
      required: [],
    },
  },
  {
    name: "search_files",
    description:
      "Search for a pattern across files using grep. Returns matching lines with file paths and line numbers.",
    input_schema: {
      type: "object" as const,
      properties: {
        pattern: {
          type: "string",
          description: "Search pattern (regex supported)",
        },
        path: {
          type: "string",
          description: "Directory to search in (default: '.')",
        },
        file_glob: {
          type: "string",
          description: "Glob pattern to filter files (e.g. '*.ts', '*.py')",
        },
        max_results: {
          type: "number",
          description: "Maximum number of results (default: 50)",
        },
      },
      required: ["pattern"],
    },
  },
  {
    name: "execute_command",
    description:
      "Execute a shell command in the working directory. Use for running tests, installing packages, git operations, etc.",
    input_schema: {
      type: "object" as const,
      properties: {
        command: {
          type: "string",
          description: "The shell command to execute",
        },
        timeout: {
          type: "number",
          description:
            "Timeout in seconds (default: 30, max: 120)",
        },
      },
      required: ["command"],
    },
  },
  {
    name: "glob_files",
    description:
      "Find files matching a glob pattern. Returns matching file paths.",
    input_schema: {
      type: "object" as const,
      properties: {
        pattern: {
          type: "string",
          description: "Glob pattern (e.g. '**/*.ts', 'src/**/*.tsx')",
        },
        path: {
          type: "string",
          description: "Base directory for the search (default: '.')",
        },
      },
      required: ["pattern"],
    },
  },
  {
    name: "github_get_pr",
    description:
      "Get details of a GitHub pull request (title, body, state, author, branches).",
    input_schema: {
      type: "object" as const,
      properties: {
        pr_number: {
          type: "number",
          description: "The pull request number",
        },
        owner: {
          type: "string",
          description: "Repository owner (optional, defaults to agent's repo)",
        },
        repo: {
          type: "string",
          description: "Repository name (optional, defaults to agent's repo)",
        },
      },
      required: ["pr_number"],
    },
  },
  {
    name: "github_get_pr_comments",
    description:
      "Get issue comments on a GitHub pull request.",
    input_schema: {
      type: "object" as const,
      properties: {
        pr_number: {
          type: "number",
          description: "The pull request number",
        },
        owner: {
          type: "string",
          description: "Repository owner (optional, defaults to agent's repo)",
        },
        repo: {
          type: "string",
          description: "Repository name (optional, defaults to agent's repo)",
        },
      },
      required: ["pr_number"],
    },
  },
  {
    name: "github_get_pr_reviews",
    description:
      "Get reviews on a GitHub pull request (approvals, change requests, and their comments).",
    input_schema: {
      type: "object" as const,
      properties: {
        pr_number: {
          type: "number",
          description: "The pull request number",
        },
        owner: {
          type: "string",
          description: "Repository owner (optional, defaults to agent's repo)",
        },
        repo: {
          type: "string",
          description: "Repository name (optional, defaults to agent's repo)",
        },
      },
      required: ["pr_number"],
    },
  },
  {
    name: "github_get_pr_review_comments",
    description:
      "Get inline code review comments on a GitHub pull request (diff-level comments).",
    input_schema: {
      type: "object" as const,
      properties: {
        pr_number: {
          type: "number",
          description: "The pull request number",
        },
        owner: {
          type: "string",
          description: "Repository owner (optional, defaults to agent's repo)",
        },
        repo: {
          type: "string",
          description: "Repository name (optional, defaults to agent's repo)",
        },
      },
      required: ["pr_number"],
    },
  },
  {
    name: "github_get_pr_files",
    description:
      "Get the list of files changed in a GitHub pull request.",
    input_schema: {
      type: "object" as const,
      properties: {
        pr_number: {
          type: "number",
          description: "The pull request number",
        },
        owner: {
          type: "string",
          description: "Repository owner (optional, defaults to agent's repo)",
        },
        repo: {
          type: "string",
          description: "Repository name (optional, defaults to agent's repo)",
        },
      },
      required: ["pr_number"],
    },
  },
  {
    name: "github_get_pr_checks",
    description:
      "Get CI check status for a GitHub pull request.",
    input_schema: {
      type: "object" as const,
      properties: {
        pr_number: {
          type: "number",
          description: "The pull request number",
        },
        owner: {
          type: "string",
          description: "Repository owner (optional, defaults to agent's repo)",
        },
        repo: {
          type: "string",
          description: "Repository name (optional, defaults to agent's repo)",
        },
      },
      required: ["pr_number"],
    },
  },
  // ── Subagent tools ──────────────────────────────────────────────────
  {
    name: "spawn_subagent",
    description:
      "Spawn a task subagent with full tool access (read, write, edit, execute). " +
      "Blocks until the subagent completes and returns its response. " +
      "It shares your working directory — assign specific files/directories to avoid conflicts. " +
      "Call multiple spawn_subagent in a single response to run them in parallel. " +
      "The subagent does NOT commit — you handle commits after collecting results.",
    input_schema: {
      type: "object" as const,
      properties: {
        task: {
          type: "string",
          description:
            "The task/prompt to give the subagent. Be specific about which files to modify.",
        },
        name: {
          type: "string",
          description:
            "Optional short name for the subagent (auto-generated if omitted).",
        },
      },
      required: ["task"],
    },
  },
  {
    name: "spawn_explorer",
    description:
      "Spawn a read-only explorer subagent to investigate the codebase. " +
      "Blocks until the explorer completes and returns its findings. " +
      "Explorers can read files, search, list directories, and glob — but cannot write or execute commands. " +
      "Call multiple spawn_explorer in a single response to explore in parallel.",
    input_schema: {
      type: "object" as const,
      properties: {
        task: {
          type: "string",
          description:
            "What to explore/investigate. Be specific about which areas of the codebase to look at.",
        },
        name: {
          type: "string",
          description:
            "Optional short name for the explorer (auto-generated if omitted).",
        },
      },
      required: ["task"],
    },
  },
];