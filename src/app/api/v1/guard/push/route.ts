import { NextResponse } from "next/server";
import { z } from "zod";
import { inspectChanges, type ChangedFile, type GuardRules } from "@/lib/guard";
import { pushChangesAtomically, getRepo, getOctokit } from "@/lib/github";
import { db } from "@/db/index";
import { pendingApprovals, policies, auditLogs } from "@/db/schema";
import { eq } from "drizzle-orm";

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
  owner: z.string().optional(),
  repo: z.string().optional(),
});

async function sendTelegramMessage(text: string, chatId: string | null): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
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
    console.warn("Telegram notification failed:", error);
  }
}

async function logAudit(policyId: number, branch: string, decision: "ALLOW" | "BLOCK" | "NEEDS_APPROVAL", reason: string) {
  await db.insert(auditLogs).values({
    policyId,
    branch,
    decision: decision as "ALLOW" | "BLOCK" | "NEEDS_APPROVAL",
    reason,
  });
}

export async function POST(req: Request): Promise<Response> {
  try {
    // Look up user by gg_live_... API key from Authorization header
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return NextResponse.json(
        { error: "Missing Authorization header. Use: Bearer <gg_live_...>" },
        { status: 401 },
      );
    }

    const apiKey = authHeader.slice("Bearer ".length).trim();
    if (!apiKey.startsWith("gg_live_")) {
      return NextResponse.json(
        { error: "Invalid API key format. Expected gg_live_..." },
        { status: 401 },
      );
    }

    const [policy] = await db
      .select()
      .from(policies)
      .where(eq(policies.apiKey, apiKey));

    if (!policy) {
      return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
    }

    const rules: GuardRules = {
      blockSecrets: policy.blockSecrets,
      protectedPaths: policy.protectedPaths,
      requireApprovalOnMain: policy.requireApprovalOnMain,
    };

    const body = await req.json();
    const parsed = PushRequestSchema.safeParse(body);
    if (!parsed.success) {
      await logAudit(policy.id, "unknown", "BLOCK", "Invalid request body");
      return NextResponse.json(
        { error: "Invalid request body", issues: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { branch, commitMessage, changes, owner, repo } = parsed.data;

    // 1. Run the guard engine.
    const decision = inspectChanges(branch, changes as ChangedFile[], rules);

    // 2. BLOCK — stop immediately and report the secret found.
    if (decision.decision === "BLOCK") {
      await logAudit(policy.id, branch, "BLOCK", decision.reason);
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
          policyId: policy.id,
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

      await sendTelegramMessage(text, policy.telegramChatId);

      await logAudit(policy.id, branch, "NEEDS_APPROVAL", decision.reason);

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

    await logAudit(policy.id, branch, "ALLOW", "Change is allowed.");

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
