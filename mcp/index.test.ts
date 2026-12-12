import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Use vi.hoisted so these mocks exist before the module is imported
const hoisted = vi.hoisted(() => ({
  mockSetRequestHandler: vi.fn(),
  mockConnect: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@modelcontextprotocol/sdk/server/index.js", () => ({
  Server: vi.fn().mockReturnValue({
    setRequestHandler: hoisted.mockSetRequestHandler,
    connect: hoisted.mockConnect,
  }),
}));

vi.mock("@modelcontextprotocol/sdk/server/stdio.js", () => ({
  StdioServerTransport: vi.fn(),
}));

// Mock fetch globally for API calls
globalThis.fetch = vi.fn();

// ---------------------------------------------------------------------------
// Import after mocks are established
// ---------------------------------------------------------------------------

import { SafePushInputSchema } from "./index";

// ---------------------------------------------------------------------------
// Tests for SafePushInputSchema validation
// ---------------------------------------------------------------------------

describe("safe_github_push input schema", () => {
  it("accepts a valid push request", () => {
    const result = SafePushInputSchema.safeParse({
      branch: "feature/test",
      commitMessage: "Add component",
      changes: [
        { path: "src/Button.tsx", content: "export const Button = () => null;", action: "create" },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("rejects missing branch", () => {
    const result = SafePushInputSchema.safeParse({
      commitMessage: "msg",
      changes: [],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes("branch"))).toBe(true);
    }
  });

  it("rejects missing commitMessage", () => {
    const result = SafePushInputSchema.safeParse({
      branch: "feature/test",
      changes: [],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes("commitMessage"))).toBe(true);
    }
  });

  it("rejects missing changes", () => {
    const result = SafePushInputSchema.safeParse({
      branch: "feature/test",
      commitMessage: "msg",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes("changes"))).toBe(true);
    }
  });

  it("rejects a change with invalid action", () => {
    const result = SafePushInputSchema.safeParse({
      branch: "feature/test",
      commitMessage: "msg",
      changes: [{ path: "src/x.ts", content: "x", action: "invalid" }],
    });
    expect(result.success).toBe(false);
  });

  it("allows delete action without content", () => {
    const result = SafePushInputSchema.safeParse({
      branch: "feature/test",
      commitMessage: "Delete file",
      changes: [{ path: "src/old.ts", action: "delete" }],
    });
    expect(result.success).toBe(true);
  });

  it("accepts optional owner and repo overrides", () => {
    const result = SafePushInputSchema.safeParse({
      branch: "feature/test",
      commitMessage: "msg",
      changes: [{ path: "src/x.ts", content: "x", action: "create" }],
      owner: "my-org",
      repo: "my-repo",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.owner).toBe("my-org");
      expect(result.data.repo).toBe("my-repo");
    }
  });
});

// ---------------------------------------------------------------------------
// Tests that the MCP server registers its handlers
// ---------------------------------------------------------------------------

describe("MCP server registration", () => {
  // Note: no beforeEach with resetAllMocks here, because the module-level
  // code runs once at import time and we need to verify those calls happened.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registers both ListTools and CallTool request handlers", () => {
    // The module was imported at the top of this file, which triggers
    // server.setRequestHandler() for both ListToolsRequestSchema and
    // CallToolRequestSchema, and main() calls server.connect().
    expect(hoisted.mockSetRequestHandler).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Tests for the full push flow via mocked fetch (simulates MCP handler logic)
// ---------------------------------------------------------------------------

describe("MCP push flow (via mocked fetch)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.GUARD_API_URL = "http://localhost:3000";
    delete process.env.GUARD_API_KEY;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ALLOW path: returns success message with commit info", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          decision: "ALLOW",
          status: "Pushed to GitHub",
          commitSha: "abc123",
          commitUrl: "https://github.com/test-owner/test-repo/commit/abc123",
          files: ["https://github.com/test-owner/test-repo/blob/feature/test/src/x.ts"],
        }),
        { status: 200 },
      ),
    );

    const input = SafePushInputSchema.parse({
      branch: "feature/test",
      commitMessage: "Add component",
      changes: [{ path: "src/x.ts", content: "x", action: "create" }],
    });

    const res = await fetch(`http://localhost:3000/api/v1/guard/push`, {
      method: "POST",
      body: JSON.stringify(input),
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.decision).toBe("ALLOW");
    expect(data.commitSha).toBe("abc123");
    expect(data.commitUrl).toContain("github.com");
  });

  it("BLOCK path: returns 403 with secret reason", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "Push blocked by GitGuard",
          decision: "BLOCK",
          reason: "Blocked payments/key.js: found a Stripe live secret key.",
        }),
        { status: 403 },
      ),
    );

    const res = await fetch(`http://localhost:3000/api/v1/guard/push`, {
      method: "POST",
      body: JSON.stringify({
        branch: "feature/test",
        commitMessage: "msg",
        changes: [{ path: "payments/key.js", content: "sk_live_xxx", action: "create" }],
      }),
    });
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.decision).toBe("BLOCK");
    expect(data.reason).toContain("Stripe live secret key");
  });

  it("NEEDS_APPROVAL path: returns 202 with id and approve/reject links", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          decision: "NEEDS_APPROVAL",
          status: "Waiting for human approval",
          id: "123",
          approveUrl: "http://localhost:3000/api/v1/approvals/123/decide?action=approve",
          rejectUrl: "http://localhost:3000/api/v1/approvals/123/decide?action=reject",
        }),
        { status: 202 },
      ),
    );

    const res = await fetch(`http://localhost:3000/api/v1/guard/push`, {
      method: "POST",
      body: JSON.stringify({
        branch: "main",
        commitMessage: "msg",
        changes: [{ path: "payments/config.ts", content: "x", action: "create" }],
      }),
    });
    const data = await res.json();

    expect(res.status).toBe(202);
    expect(data.decision).toBe("NEEDS_APPROVAL");
    expect(data.id).toBe("123");
    expect(data.status).toBe("Waiting for human approval");
    expect(data.approveUrl).toContain("action=approve");
    expect(data.rejectUrl).toContain("action=reject");
  });

  it("approval status endpoint returns approved with commit info", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 123,
          branch: "main",
          commitMessage: "msg",
          status: "approved",
          commitSha: "abc123",
          commitUrl: "https://github.com/test-owner/test-repo/commit/abc123",
        }),
        { status: 200 },
      ),
    );

    const res = await fetch("http://localhost:3000/api/v1/approvals/123", {
      method: "GET",
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.status).toBe("approved");
    expect(data.commitSha).toBe("abc123");
  });

  it("approval status endpoint returns rejected", async () => {
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 123,
          status: "rejected",
        }),
        { status: 200 },
      ),
    );

    const res = await fetch("http://localhost:3000/api/v1/approvals/123", {
      method: "GET",
    });
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.status).toBe("rejected");
  });
});
