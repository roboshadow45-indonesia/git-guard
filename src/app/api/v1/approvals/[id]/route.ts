import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db/index";
import { pendingApprovals } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: { id: string } },
): Promise<Response> {
  const id = Number(params.id);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: "Invalid approval ID" }, { status: 400 });
  }

  const [row] = await db
    .select()
    .from(pendingApprovals)
    .where(eq(pendingApprovals.id, id));

  if (!row) {
    return NextResponse.json(
      { error: "Approval request not found" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    id: row.id,
    branch: row.branch,
    commitMessage: row.commitMessage,
    status: row.status,
    createdAt: row.createdAt,
    commitSha: null, // populated after approval completes
    commitUrl: null,
  });
}
