import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/guard", () => ({
  inspectChanges: vi.fn(),
}));

vi.mock("@/lib/github", () => ({
  pushChangesAtomically: vi.fn(),
  getRepo: vi.fn(() => ({ owner: "test-owner", repo: "test-repo" })),
  getOctokit: vi.fn(() => ({})),
}));

vi.mock("@/db/index", () => ({
  db: {
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(),
      })),
    })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(),
      })),
    })),
    delete: vi.fn(() => ({
      where: vi.fn(),
    })),
  },
}));

vi.mock("@/db/schema", () => ({
  policies: {},
  pendingApprovals: {},
  auditLogs: {},
}));

import { inspectChanges } from "@/lib/guard";
import { pushChangesAtomically, getRepo, getOctokit } from "@/lib/github";
import { db } from "@/db/index";
import { policies, pendingApprovals } from "@/db/schema";

const mockedInspectChanges = vi.mocked(inspectChanges);
const mockedPushChangesAtomically = vi.mocked(pushChangesAtomically);
const mockedGetRepo = vi.mocked(getRepo);
const mockedGetOctokit = vi.mocked(getOctokit);
const mockedDb = vi.mocked(db);
const mockedPolicies = vi.mocked(policies);
const mockedPendingApprovals = vi.mocked(pendingApprovals);

function makeRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost:3000/api/v1/guard/push", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function validBody(overrides: Record<string, unknown> = {}): unknown {
  return {
    branch: "feature/test",
    commitMessage: "Add new component",
    changes: [
      { path: "src/components/Button.tsx", content: "export const Button = () => null;", action: "create" },
    ],
    ...overrides,
  };
}

async function callRoute(body: unknown, headers: Record<string, string> = {}) {
  const req = makeRequest(body, headers);
  // @ts-expect-error - NextRequest cast
  return POST(req as Request);
}

const MOCK_POLICY = {
  id: 1,
  userId: "user_123",
  apiKey: "gg_live_testkey123",
  protectedPaths: ["payments/", "src/auth/", ".env"],
  blockSecrets: true,
  requireApprovalOnMain: true,
  telegramChatId: null,
};

describe("POST /api/v1/guard/push", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getRepo).mockReturnValue({ owner: "test-owner", repo: "test-repo" });
    vi.mocked(getOctokit).mockReturnValue({});
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPO;
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response("ok", { status: 200 }),
    );

    // Default: mock policy lookup returns a valid policy
    const selectMock = vi.fn().mockReturnThis();
    const fromMock = vi.fn().mockReturnThis();
    const whereMock = vi.fn().mockResolvedValue([MOCK_POLICY]);

    mockedDb.select.mockReturnValue({
      from: fromMock,
    });
    fromMock.mockReturnValue({
      where: whereMock,
    });

    // Set up insert mock chain for auditLogs and pendingApprovals
    const insertMock = vi.fn().mockReturnThis();
    const valuesMock = vi.fn().mockReturnThis();
    const returningMock = vi.fn().mockResolvedValue([{ id: 1 }]);
    mockedDb.insert.mockReturnValue({
      values: valuesMock,
    });
    valuesMock.mockReturnValue({
      returning: returningMock,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ------------------------------------------------------------------
  // ALLOW path — clean push succeeds via Octokit
  // ------------------------------------------------------------------

  it("ALLOW: pushes files in a single commit and returns the GitHub commit URL", async () => {
    mockedInspectChanges.mockReturnValue({
      decision: "ALLOW",
      reason: "Change is allowed.",
    });

    mockedPushChangesAtomically.mockResolvedValue({
      commitSha: "abc123def456",
      commitUrl: "https://github.com/test-owner/test-repo/commit/abc123def456",
      fileUrls: [
        "https://github.com/test-owner/test-repo/blob/feature/test/src/components/Button.tsx",
      ],
    });

    const res = await callRoute(validBody(), {
      authorization: "Bearer gg_live_testkey123",
    });
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.decision).toBe("ALLOW");
    expect(json.status).toBe("Pushed to GitHub");
    expect(json.commitSha).toBe("abc123def456");
    expect(mockedPushChangesAtomically).toHaveBeenCalledTimes(1);
  });

  // ------------------------------------------------------------------
  // BLOCK path — secret found
  // ------------------------------------------------------------------

  it("BLOCK: returns 403 when a Stripe live secret key is detected", async () => {
    mockedInspectChanges.mockReturnValue({
      decision: "BLOCK",
      reason: "Blocked payments/config.js: found a Stripe live secret key.",
    });

    const res = await callRoute(validBody({
      changes: [
        { path: "payments/config.js", content: "const key = 'sk_live_abc123';", action: "create" },
      ],
    }), {
      authorization: "Bearer gg_live_testkey123",
    });
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.decision).toBe("BLOCK");
    expect(json.reason).toContain("Stripe live secret key");
    expect(mockedPushChangesAtomically).not.toHaveBeenCalled();
  });

  it("BLOCK: returns 403 when a GitHub PAT is detected", async () => {
    mockedInspectChanges.mockReturnValue({
      decision: "BLOCK",
      reason: "Blocked src/auth/token.js: found a GitHub personal access token.",
    });

    const res = await callRoute(validBody({
      changes: [
        { path: "src/auth/token.js", content: "const token = 'ghp_abcdefghijklmnop';", action: "create" },
      ],
    }), {
      authorization: "Bearer gg_live_testkey123",
    });
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.decision).toBe("BLOCK");
    expect(json.reason).toContain("GitHub personal access token");
    expect(mockedPushChangesAtomically).not.toHaveBeenCalled();
  });

  // ------------------------------------------------------------------
  // NEEDS_APPROVAL path — saved to DB, Telegram notified
  // ------------------------------------------------------------------

  it("NEEDS_APPROVAL: saves to DB, notifies Telegram, returns 202 'Waiting for human approval'", async () => {
    const insertMock = vi.fn().mockReturnThis();
    const valuesMock = vi.fn().mockReturnThis();
    const returningMock = vi.fn().mockResolvedValue([{ id: 42 }]);

    mockedDb.insert.mockReturnValue({
      values: valuesMock,
    });
    valuesMock.mockReturnValue({
      returning: returningMock,
    });

    mockedInspectChanges.mockReturnValue({
      decision: "NEEDS_APPROVAL",
      reason: 'src/auth/passwords.ts is inside protected path "src/auth/".',
    });

    const res = await callRoute(validBody({
      changes: [
        { path: "src/auth/passwords.ts", content: "export const pw = 'secret';", action: "create" },
      ],
    }), {
      authorization: "Bearer gg_live_testkey123",
    });
    const json = await res.json();

    expect(res.status).toBe(202);
    expect(json.decision).toBe("NEEDS_APPROVAL");
    expect(json.status).toBe("Waiting for human approval");
    expect(json.id).toBe("42");

    // Verify DB insert was called with policyId
    expect(mockedDb.insert).toHaveBeenCalledWith(pendingApprovals);
    expect(valuesMock).toHaveBeenCalledWith({
      policyId: 1,
      branch: "feature/test",
      commitMessage: "Add new component",
      changesJson: [
        { path: "src/auth/passwords.ts", content: "export const pw = 'secret';", action: "create" },
      ],
      status: "pending",
    });
  });

  // ------------------------------------------------------------------
  // Auth errors
  // ------------------------------------------------------------------

  it("401: returns error when no Authorization header", async () => {
    const res = await callRoute(validBody());
    const json = await res.json();

    expect(res.status).toBe(401);
    expect(json.error).toContain("Authorization");
  });

  it("401: returns error when invalid API key", async () => {
    const whereMock = vi.fn().mockResolvedValue([]);

    mockedDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
    });
    mockedDb.select()?.from?.mockReturnValue({
      where: whereMock,
    });

    const res = await callRoute(validBody(), {
      authorization: "Bearer gg_live_invalid",
    });
    const json = await res.json();

    expect(res.status).toBe(401);
    expect(json.error).toBe("Invalid API key");
  });

  it("401: returns error when API key doesn't start with gg_live_", async () => {
    const res = await callRoute(validBody(), {
      authorization: "Bearer invalid-key-format",
    });
    const json = await res.json();

    expect(res.status).toBe(401);
    expect(json.error).toContain("gg_live_");
  });

  // ------------------------------------------------------------------
  // Validation errors (after auth passes)
  // ------------------------------------------------------------------

  it("400: returns validation error when branch is missing", async () => {
    const res = await callRoute(
      { commitMessage: "msg", changes: [] },
      { authorization: "Bearer gg_live_testkey123" },
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toBe("Invalid request body");
  });

  // ------------------------------------------------------------------
  // Error handling
  // ------------------------------------------------------------------

  it("500: returns error when Octokit push fails", async () => {
    mockedInspectChanges.mockReturnValue({
      decision: "ALLOW",
      reason: "Change is allowed.",
    });
    mockedPushChangesAtomically.mockRejectedValue(new Error("GitHub API rate limited"));

    const res = await callRoute(validBody(), {
      authorization: "Bearer gg_live_testkey123",
    });
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe("GitHub API rate limited");
  });
});
