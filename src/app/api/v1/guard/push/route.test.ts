import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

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
  },
}));

vi.mock("@/db/schema", () => ({
  pendingApprovals: {},
}));

import { inspectChanges } from "@/lib/guard";
import { pushChangesAtomically, getRepo, getOctokit } from "@/lib/github";
import { db } from "@/db/index";
import { pendingApprovals } from "@/db/schema";

const mockedInspectChanges = vi.mocked(inspectChanges);
const mockedPushChangesAtomically = vi.mocked(pushChangesAtomically);
const mockedGetRepo = vi.mocked(getRepo);
const mockedGetOctokit = vi.mocked(getOctokit);
const mockedDb = vi.mocked(db);
const mockedPendingApprovals = vi.mocked(pendingApprovals);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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
  return POST(req as Request);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("POST /api/v1/guard/push", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // Re-establish mock implementations after resetAllMocks wipes them
    vi.mocked(getRepo).mockReturnValue({ owner: "test-owner", repo: "test-repo" });
    vi.mocked(getOctokit).mockReturnValue({});
    // Default env: no API key, no Telegram configured
    delete process.env.GUARD_API_KEY;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPO;
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response("ok", { status: 200 }),
    );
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

    const res = await callRoute(validBody());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.decision).toBe("ALLOW");
    expect(json.status).toBe("Pushed to GitHub");
    expect(json.commitSha).toBe("abc123def456");
    expect(json.commitUrl).toBe("https://github.com/test-owner/test-repo/commit/abc123def456");
    expect(mockedPushChangesAtomically).toHaveBeenCalledTimes(1);
    expect(mockedPushChangesAtomically).toHaveBeenCalledWith({
      octokit: {},
      owner: "test-owner",
      repo: "test-repo",
      branch: "feature/test",
      commitMessage: "Add new component",
      changes: [
        { path: "src/components/Button.tsx", content: "export const Button = () => null;", action: "create" },
      ],
    });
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
    }));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.decision).toBe("BLOCK");
    expect(json.error).toBe("Push blocked by GitGuard");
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
    }));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.decision).toBe("BLOCK");
    expect(json.reason).toContain("GitHub personal access token");
    expect(mockedPushChangesAtomically).not.toHaveBeenCalled();
  });

  it("BLOCK: returns 403 when an AWS access key is detected", async () => {
    mockedInspectChanges.mockReturnValue({
      decision: "BLOCK",
      reason: "Blocked config/aws.js: found an AWS access key ID.",
    });

    const res = await callRoute(validBody({
      changes: [
        { path: "config/aws.js", content: "const id = 'AKIAIOSFODNN7EXAMPLE';", action: "create" },
      ],
    }));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.decision).toBe("BLOCK");
    expect(json.reason).toContain("AWS access key ID");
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
    }));
    const json = await res.json();

    expect(res.status).toBe(202);
    expect(json.decision).toBe("NEEDS_APPROVAL");
    expect(json.status).toBe("Waiting for human approval");
    expect(json.id).toBe("42");
    expect(json.approveUrl).toContain("/api/v1/approvals/42/decide?action=approve");
    expect(json.rejectUrl).toContain("/api/v1/approvals/42/decide?action=reject");

    // Verify DB insert was called with pending status
    expect(mockedDb.insert).toHaveBeenCalledWith(pendingApprovals);
    expect(valuesMock).toHaveBeenCalledWith({
      branch: "feature/test",
      commitMessage: "Add new component",
      changesJson: [
        { path: "src/auth/passwords.ts", content: "export const pw = 'secret';", action: "create" },
      ],
      status: "pending",
    });
    expect(returningMock).toHaveBeenCalled();

    // Verify Telegram was called (if configured)
    // (Telegram skipped when env not set — covered by warning path)
  });

  it("NEEDS_APPROVAL: sends Telegram message with Approve and Reject links when configured", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "bot123";
    process.env.TELEGRAM_CHAT_ID = "chat456";
    process.env.APP_URL = "https://example.com";

    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockResolvedValue(new Response("ok", { status: 200 }));

    const returningMock = vi.fn().mockResolvedValue([{ id: 7 }]);
    mockedDb.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: returningMock,
      }),
    });

    mockedInspectChanges.mockReturnValue({
      decision: "NEEDS_APPROVAL",
      reason: "Push to main requires approval.",
    });

    await callRoute(validBody({ branch: "main" }));

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot123/sendMessage",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }),
    );

    const telegramBody = JSON.parse(
      (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]?.body,
    );
    expect(telegramBody.text).toContain("✅ Approve");
    expect(telegramBody.text).toContain("❌ Reject");
    expect(telegramBody.text).toContain("https://example.com/api/v1/approvals/7/decide?action=approve");
    expect(telegramBody.text).toContain("https://example.com/api/v1/approvals/7/decide?action=reject");
  });

  // ------------------------------------------------------------------
  // Validation errors
  // ------------------------------------------------------------------

  it("400: returns validation error when branch is missing", async () => {
    const res = await callRoute({
      commitMessage: "msg",
      changes: [],
    });
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toBe("Invalid request body");
  });

  it("400: returns validation error when commitMessage is missing", async () => {
    const res = await callRoute({
      branch: "feature/test",
      changes: [],
    });
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toBe("Invalid request body");
  });

  it("400: returns validation error when changes is not an array", async () => {
    const res = await callRoute({
      branch: "feature/test",
      commitMessage: "msg",
      changes: "not-an-array",
    });
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toBe("Invalid request body");
  });

  it("400: returns validation error when a change is missing action", async () => {
    const res = await callRoute({
      branch: "feature/test",
      commitMessage: "msg",
      changes: [{ path: "src/x.ts", content: "x" }],
    });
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

    const res = await callRoute(validBody());
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toBe("GitHub API rate limited");
  });

  // ------------------------------------------------------------------
  // API key auth (when GUARD_API_KEY is set)
  // ------------------------------------------------------------------

  it("401-ish: rejects request without API key when GUARD_API_KEY is configured", async () => {
    process.env.GUARD_API_KEY = "gg_live_test123";

    const res = await callRoute(validBody());
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.error).toContain("Authorization");
  });

  it("allows request with correct API key", async () => {
    process.env.GUARD_API_KEY = "gg_live_test123";

    mockedInspectChanges.mockReturnValue({
      decision: "BLOCK",
      reason: "test block",
    });

    const res = await callRoute(validBody(), {
      authorization: "Bearer gg_live_test123",
    });
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.decision).toBe("BLOCK");
  });
});
