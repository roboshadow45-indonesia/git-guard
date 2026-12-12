import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/db/index", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(),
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

vi.mock("@/lib/github", () => ({
  pushChangesAtomically: vi.fn(),
  getRepo: vi.fn(() => ({ owner: "test-owner", repo: "test-repo" })),
  getOctokit: vi.fn(() => ({})),
}));

import { GET } from "./route";
import { db } from "@/db/index";
import { pendingApprovals } from "@/db/schema";
import { pushChangesAtomically, getRepo, getOctokit } from "@/lib/github";

const mockedDb = vi.mocked(db);
const mockedPendingApprovals = vi.mocked(pendingApprovals);
const mockedPushChangesAtomically = vi.mocked(pushChangesAtomically);
const mockedGetRepo = vi.mocked(getRepo);
const mockedGetOctokit = vi.mocked(getOctokit);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeGetRequest(id: string, action: "approve" | "reject"): Request {
  return new Request(
    `http://localhost:3000/api/v1/approvals/${id}/decide?action=${action}`,
    { method: "GET" },
  );
}

function callRoute(id: string, action: "approve" | "reject") {
  return GET(makeGetRequest(id, action) as Request, {
    params: { id },
  } as any);
}

function mockRow(status: "pending" | "approved" | "rejected" = "pending") {
  return {
    id: 1,
    branch: "feature/test",
    commitMessage: "Add feature",
    changesJson: [{ path: "src/x.ts", content: "x", action: "create" }],
    status,
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GET /api/v1/approvals/[id]/decide", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    // Re-establish mock implementations after resetAllMocks wipes them
    vi.mocked(getRepo).mockReturnValue({ owner: "test-owner", repo: "test-repo" });
    vi.mocked(getOctokit).mockReturnValue({});

    // Set up default insert mock chain for auditLogs
    const insertMock = vi.fn().mockReturnThis();
    const valuesMock = vi.fn().mockReturnThis();
    const returningMock = vi.fn().mockResolvedValue(undefined);
    mockedDb.insert.mockReturnValue({
      values: valuesMock,
    });
    valuesMock.mockReturnValue({
      returning: returningMock,
    });

    delete process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_REPO;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ------------------------------------------------------------------
  // Approve path
  // ------------------------------------------------------------------

  it("approve: pushes changes via Octokit, marks approved, returns HTML success page", async () => {
    const selectMock = vi.fn().mockReturnThis();
    const fromMock = vi.fn().mockReturnThis();
    const whereMock = vi.fn().mockResolvedValue([mockRow("pending")]);

    mockedDb.select.mockReturnValue({
      from: fromMock,
    });
    fromMock.mockReturnValue({
      where: whereMock,
    });

    const updateMock = vi.fn().mockReturnThis();
    const setMock = vi.fn().mockReturnThis();
    const updateWhereMock = vi.fn().mockResolvedValue(undefined);

    mockedDb.update.mockReturnValue({
      set: setMock,
    });
    setMock.mockReturnValue({
      where: updateWhereMock,
    });

    mockedPushChangesAtomically.mockResolvedValue({
      commitSha: "abc123",
      commitUrl: "https://github.com/test-owner/test-repo/commit/abc123",
      fileUrls: ["https://github.com/test-owner/test-repo/blob/feature/test/src/x.ts"],
    });

    const res = await callRoute("1", "approve");
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(text).toContain("Approved and Pushed to GitHub!");
    expect(text).toContain("✅");
    expect(text).toContain("abc123");
    expect(text).toContain("https://github.com/test-owner/test-repo/commit/abc123");

    // Verify Octokit push was called
    expect(mockedPushChangesAtomically).toHaveBeenCalledTimes(1);
    expect(mockedPushChangesAtomically).toHaveBeenCalledWith({
      octokit: {},
      owner: "test-owner",
      repo: "test-repo",
      branch: "feature/test",
      commitMessage: "Add feature",
      changes: [{ path: "src/x.ts", content: "x", action: "create" }],
    });

    // Verify status updated to approved
    expect(updateWhereMock).toHaveBeenCalled();
    expect(setMock).toHaveBeenCalledWith({ status: "approved" });
  });

  // ------------------------------------------------------------------
  // Reject path
  // ------------------------------------------------------------------

  it("reject: deletes pending row, returns HTML 'Blocked!' page", async () => {
    const selectMock = vi.fn().mockReturnThis();
    const fromMock = vi.fn().mockReturnThis();
    const whereMock = vi.fn().mockResolvedValue([mockRow("pending")]);

    mockedDb.select.mockReturnValue({
      from: fromMock,
    });
    fromMock.mockReturnValue({
      where: whereMock,
    });

    const deleteMock = vi.fn().mockReturnThis();
    const deleteWhereMock = vi.fn().mockResolvedValue(undefined);

    mockedDb.delete.mockReturnValue({
      where: deleteWhereMock,
    });

    const res = await callRoute("1", "reject");
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(text).toContain("Blocked!");
    expect(text).toContain("🚫");
    expect(text).toContain("will not be pushed to GitHub");

    // Verify delete was called
    expect(deleteWhereMock).toHaveBeenCalled();
    // Verify Octokit was NOT called
    expect(mockedPushChangesAtomically).not.toHaveBeenCalled();
  });

  // ------------------------------------------------------------------
  // Error / edge cases
  // ------------------------------------------------------------------

  it("400: returns error when action is missing or invalid", async () => {
    const res = await GET(
      new Request("http://localhost:3000/api/v1/approvals/1/decide", {
        method: "GET",
      }) as Request,
      { params: { id: "1" } } as any,
    );
    const text = await res.text();

    expect(res.status).toBe(400);
    expect(text).toContain("Invalid action");
  });

  it("400: returns error when id is not a number", async () => {
    const res = await GET(
      new Request("http://localhost:3000/api/v1/approvals/abc/decide?action=approve") as Request,
      { params: { id: "abc" } as any },
    );
    const text = await res.text();

    expect(res.status).toBe(400);
    expect(text).toContain("Invalid approval ID");
  });

  it("404: returns error when approval request not found", async () => {
    const whereMock = vi.fn().mockResolvedValue([]);

    mockedDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
    });
    mockedDb.select()?.from?.mockReturnValue({
      where: whereMock,
    });

    const res = await callRoute("999", "approve");
    const text = await res.text();

    expect(res.status).toBe(404);
    expect(text).toContain("not found");
  });

  it("200: returns 'Already Decided' when status is not pending", async () => {
    const whereMock = vi.fn().mockResolvedValue([mockRow("approved")]);

    mockedDb.select.mockReturnValue({
      from: vi.fn().mockReturnThis(),
    });
    mockedDb.select()?.from?.mockReturnValue({
      where: whereMock,
    });

    const res = await callRoute("1", "approve");
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(text).toContain("Already Decided");
    expect(text).toContain("approved");
  });
});
