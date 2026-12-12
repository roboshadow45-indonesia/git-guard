import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const API_BASE = process.env.GUARD_API_URL ?? "http://localhost:3000";
const API_KEY = process.env.GUARD_API_KEY;

export const SafePushInputSchema = z.object({
  branch: z.string().min(1, "branch is required"),
  commitMessage: z.string().min(1, "commitMessage is required"),
  changes: z.array(
    z.object({
      path: z.string().min(1, "file path is required"),
      content: z.string().optional(),
      action: z.enum(["create", "update", "delete"]),
    }),
  ),
  owner: z.string().optional(),
  repo: z.string().optional(),
});

type SafePushInput = z.infer<typeof SafePushInputSchema>;

async function fetchGuard(
  path: string,
  options: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: any }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (API_KEY) {
    headers["Authorization"] = `Bearer ${API_KEY}`;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  let data: any = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  return { ok: response.ok, status: response.status, data };
}

/** Polls the approval status every 3s for up to 2 minutes (40 attempts). */
async function pollApproval(id: string): Promise<{
  status: "approved" | "rejected" | "pending" | "timeout";
  commitSha?: string;
  commitUrl?: string;
}> {
  const maxAttempts = 40; // 40 * 3s = 120s = 2 minutes
  const intervalMs = 3000;

  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));

    const result = await fetchGuard(`/api/v1/approvals/${id}`, {
      method: "GET",
    });

    if (!result.ok) {
      throw new Error(
        `Failed to poll approval status: HTTP ${result.status}`,
      );
    }

    if (result.data.status === "approved") {
      return {
        status: "approved",
        commitSha: result.data.commitSha,
        commitUrl: result.data.commitUrl,
      };
    }
    if (result.data.status === "rejected") {
      return { status: "rejected" };
    }
    // still pending — keep polling
  }

  return { status: "timeout" };
}

async function requestGuardPush(input: SafePushInput): Promise<{
  ok: boolean;
  status: number;
  data: any;
}> {
  return fetchGuard("/api/v1/guard/push", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

const server = new Server(
  {
    name: "git-guard",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "safe_github_push",
        description:
          "Safely push code changes to GitHub through GitGuard. " +
          "Blocks leaked secrets (403), routes protected paths / main-branch pushes " +
          "to human approval via Telegram, and pushes clean changes directly to GitHub.",
        inputSchema: {
          type: "object",
          properties: {
            branch: {
              type: "string",
              description: "Target branch name (e.g. 'feature/new-component')",
            },
            commitMessage: {
              type: "string",
              description: "Commit message for the push",
            },
            changes: {
              type: "array",
              description: "List of changed files",
              items: {
                type: "object",
                properties: {
                  path: {
                    type: "string",
                    description: "File path in the repository",
                  },
                  content: {
                    type: "string",
                    description:
                      "File content (base64 not needed; omitted for delete actions)",
                  },
                  action: {
                    type: "string",
                    enum: ["create", "update", "delete"],
                    description: "File action",
                  },
                },
                required: ["path", "action"],
              },
            },
            owner: {
              type: "string",
              description:
                "GitHub repo owner (optional; falls back to GITHUB_REPO env var)",
            },
            repo: {
              type: "string",
              description:
                "GitHub repo name (optional; falls back to GITHUB_REPO env var)",
            },
          },
          required: ["branch", "commitMessage", "changes"],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name !== "safe_github_push") {
    throw new Error(`Unknown tool: ${request.params.name}`);
  }

  const input = SafePushInputSchema.parse(request.params.arguments);

  const result = await requestGuardPush(input);

  // 1. BLOCK — secret found or guard rejected
  if (result.status === 403) {
    return {
      content: [
        {
          type: "text",
          text: `❌ Push blocked by GitGuard: ${result.data.reason}`,
        },
      ],
      isError: true,
    };
  }

  // 2. NEEDS_APPROVAL — wait for human to tap Approve/Reject on their phone
  if (result.status === 202) {
    const id = result.data.id;

    const pollResult = await pollApproval(id);

    if (pollResult.status === "approved") {
      return {
        content: [
          {
            type: "text",
            text: `✅ Approved and pushed to GitHub!\n\nBranch: ${input.branch}\nCommit: ${pollResult.commitSha}\nView: ${pollResult.commitUrl}`,
          },
        ],
      };
    }

    if (pollResult.status === "rejected") {
      return {
        content: [
          {
            type: "text",
            text: `🚫 Push rejected by the human reviewer. Changes were not pushed to GitHub.`,
          },
        ],
        isError: true,
      };
    }

    // timeout
    return {
      content: [
        {
          type: "text",
          text: `⏰ Approval timed out after 2 minutes. The change is still pending manual review (ID: ${id}). Check Telegram or the dashboard to decide.`,
        },
      ],
      isError: true,
    };
  }

  // 3. ALLOW — pushed directly to GitHub
  if (result.status === 200) {
    return {
      content: [
        {
          type: "text",
          text: `✅ Pushed to GitHub!\n\nBranch: ${input.branch}\nCommit: ${result.data.commitSha}\nView: ${result.data.commitUrl}\nFiles: ${result.data.files.join(", ")}`,
        },
      ],
    };
  }

  // Unexpected
  return {
    content: [
      {
        type: "text",
        text: `❌ Unexpected response from GitGuard (HTTP ${result.status}): ${JSON.stringify(result.data)}`,
      },
    ],
    isError: true,
  };
});

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("GitGuard MCP server running on stdio");
}

main().catch((error) => {
  console.error("Fatal MCP server error:", error);
  process.exit(1);
});
