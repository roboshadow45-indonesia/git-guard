import { NextResponse } from "next/server";
import { z } from "zod";
import { inspectChanges, type ChangedFile, type GuardRules } from "@/lib/guard";
import { pushChangesAtomically, getRepo, getOctokit } from "@/lib/github";
import { db } from "@/db/index";
import { pendingApprovals } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PushRequestSchema = z.object({
  branch: z.string().min(1, "branch is required"),
  commitMessage: z.string().min(1, "commitMessage is required"),
  changes: z.array(
    z.object({
      path: z.string().min(1, "file path is required"),
      content: z.string().optional(),
      action: z.enum(["create", "update", "delete"]),
    }),
  ),
  // Optional override for multi-repo setups. Falls back to GITHUB_REPO env.
  owner: z.string().optional(),
  repo: z.string().optional(),
});

function getRules(): GuardRules {
  return {
    blockSecrets: process.env.BLOCK_SECRETS !== "false",
    protectedPaths: (process.env.PROTECTED_PATHS ?? "payments/,src/auth/,.env")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean),
    requireApprovalOnMain: process.env.REQUIRE_APPROVAL_ON_MAIN !== "false",
  };
}

function requireApiKey(headers: Headers): void {
  const expected = process.env.GUARD_API_KEY;
  if (!expected) {
    // MVP local dev: no key configured, allow through.
    return;
  }
  const auth = headers.get("authorization");
  if (!auth || !auth.startsWith("Bearer ")) {
    throw new Error("Missing or invalid Authorization header. Use: Bearer <GUARD_API_KEY>");
  }
  const provided = auth.slice("Bearer ".length).trim();
  if (provided !== expected) {
    throw new Error("Invalid API key");
  }
}

async function sendTelegramMessage(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.warn("Telegram bot token or chat id is not configured; skipping notification");
    return;
  }
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
  } catch (error) {
    // Telegram must never fail the approval flow. Log and continue.
    console.warn("Telegram notification failed:", error);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    requireApiKey(req.headers);

    const body = await req.json();
    const parsed = PushRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request body", issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { branch, commitMessage, changes, owner, repo } = parsed.data;
    const rules = getRules();

    // 1. Run the guard engine.
    const decision = inspectChanges(branch, changes as ChangedFile[], rules);

    // 2. BLOCK — stop immediately and report the secret found.
    if (decision.decision === "BLOCK") {
      return NextResponse.json(
        {
          error: "Push blocked by GitGuard",
          decision: "BLOCK",
          reason: decision.reason,
        },
        { status: 403 },
      );
    }

    // 3. NEEDS_APPROVAL — persist for human review and notify via Telegram.
    if (decision.decision === "NEEDS_APPROVAL") {
      const [inserted] = await db
        .insert(pendingApprovals)
        .values({
          branch,
          commitMessage,
          changesJson: changes,
          status: "pending",
        })
        .returning();

      if (!inserted) {
        throw new Error("Failed to create pending approval");
      }
      const id = String(inserted.id);
      const baseUrl = process.env.APP_URL ?? "http://localhost:3000";
      const approveUrl = `${baseUrl}/api/v1/approvals/${id}/decide?action=approve`;
      const rejectUrl = `${baseUrl}/api/v1/approvals/${id}/decide?action=reject`;

      const text = [
        "🛡️ <b>GitGuard: human approval needed</b>",
        "",
        `<b>Branch:</b> <code>${branch}</code>`,
        `<b>Commit message:</b> <code>${commitMessage}</code>`,
        `<b>Reason:</b> ${decision.reason}`,
        "",
        "<b>Files:</b>",
        ...changes.map((c) => `• ${c.action}: ${c.path}`),
        "",
        `<a href="${approveUrl}">✅ Approve</a> | <a href="${rejectUrl}">❌ Reject</a>`,
      ].join("\n");

      // Telegram must never fail the approval flow.
      await sendTelegramMessage(text);

      return NextResponse.json(
        {
          decision: "NEEDS_APPROVAL",
          status: "Waiting for human approval",
          id,
          approveUrl,
          rejectUrl,
        },
        { status: 202 },
      );
    }

    // 4. ALLOW — upload all files in a single atomic GitHub commit via Octokit.
    const { owner: repoOwner, repo: repoName } = getRepo(owner, repo);
    const octokit = getOctokit();

    const result = await pushChangesAtomically({
      octokit,
      owner: repoOwner,
      repo: repoName,
      branch,
      commitMessage,
      changes: changes as ChangedFile[],
    });

    return NextResponse.json(
      {
        decision: "ALLOW",
        status: "Pushed to GitHub",
        commitSha: result.commitSha,
        commitUrl: result.commitUrl,
        files: result.fileUrls,
        branch,
      },
      { status: 200 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
