import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db/index";
import { pendingApprovals, policies, auditLogs } from "@/db/schema";
import { pushChangesAtomically, getRepo, getOctokit } from "@/lib/github";
import { type ChangedFile } from "@/lib/guard";

const DecideQuerySchema = z.object({
  action: z.enum(["approve", "reject"]),
});

function htmlPage(title: string, body: string, status = 200): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; text-align: center; padding: 4rem 1rem; background: #f8fafc; }
      h1 { margin: 0 0 1rem; }
      .card { background: white; padding: 2rem; border-radius: 12px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); max-width: 420px; margin: 0 auto; border: 1px solid #e2e8f0; }
      a { color: #2563eb; text-decoration: none; font-weight: 600; }
      a:hover { text-decoration: underline; }
      .commit-sha { font-family: ui-monospace, SFMono-Regular, monospace; word-break: break-all; }
    </style>
  </head>
  <body>
    <div class="card">${body}</div>
  </body>
</html>`;
  return new NextResponse(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
): Promise<Response> {
  const url = new URL(req.url);
  const parsed = DecideQuerySchema.safeParse({ action: url.searchParams.get("action") });
  if (!parsed.success) {
    return htmlPage("Invalid Request", "<h1 style='color:red;'>❌ Invalid action.</h1><p>Use ?action=approve or ?action=reject.</p>", 400);
  }

  const { action } = parsed.data;
  const id = Number(params.id);
  if (!Number.isFinite(id)) {
    return htmlPage("Invalid Request", "<h1 style='color:red;'>❌ Invalid approval ID.</h1>", 400);
  }

  const [row] = await db
    .select()
    .from(pendingApprovals)
    .where(eq(pendingApprovals.id, id));

  if (!row) {
    return htmlPage("Not Found", "<h1 style='color:red;'>❌ Approval request not found.</h1><p>It may have already been decided.</p>", 404);
  }

  if (row.status !== "pending") {
    return htmlPage(
      "Already Decided",
      `<h1 style='color:#64748b;'>⚠️ Already ${row.status}.</h1><p>This approval request was already ${row.status}.</p>`,
    );
  }

  // Get the associated policy for user-specific config
  const [policy] = await db
    .select()
    .from(policies)
    .where(eq(policies.id, row.policyId));

  if (!policy) {
    return htmlPage("Error", "<h1 style='color:red;'>❌ Policy not found.</h1>", 500);
  }

  const changes = row.changesJson as unknown as ChangedFile[];
  const { owner: repoOwner, repo: repoName } = getRepo();
  const octokit = getOctokit();

  if (action === "approve") {
    // Push to GitHub first. Only mark approved if the push succeeds.
    const result = await pushChangesAtomically({
      octokit,
      owner: repoOwner,
      repo: repoName,
      branch: row.branch,
      commitMessage: row.commitMessage,
      changes,
    });

    await db
      .update(pendingApprovals)
      .set({ status: "approved" })
      .where(eq(pendingApprovals.id, id));

    await db.insert(auditLogs).values({
      policyId: policy.id,
      branch: row.branch,
      decision: "ALLOW",
      reason: "Approved via human-in-the-loop",
    });

    return htmlPage(
      "Approved and Pushed to GitHub!",
      `
        <h1 style="color:#16a34a;">✅ Approved and Pushed to GitHub!</h1>
        <p><strong>Branch:</strong> ${row.branch}</p>
        <p><strong>Commit:</strong> <span class="commit-sha">${result.commitSha}</span></p>
        <p><a href="${result.commitUrl}" target="_blank">View commit on GitHub →</a></p>
      `,
    );
  }

  // reject — discard the pending changes
  await db.delete(pendingApprovals).where(eq(pendingApprovals.id, id));

  await db.insert(auditLogs).values({
    policyId: policy.id,
    branch: row.branch,
    decision: "BLOCK",
    reason: "Rejected via human-in-the-loop",
  });

  return htmlPage(
    "Blocked!",
    `
      <h1 style="color:#dc2626;">🚫 Blocked!</h1>
      <p>The pending changes have been deleted and will not be pushed to GitHub.</p>
    `,
  );
}
