import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/db/index";
import { policies } from "@/db/schema";
import { eq } from "drizzle-orm";

const UpdatePolicySchema = z.object({
  protectedPaths: z.array(z.string()).optional(),
  blockSecrets: z.boolean().optional(),
  requireApprovalOnMain: z.boolean().optional(),
  telegramChatId: z.string().nullable().optional(),
});

export async function GET(req: Request) {
  const session = await auth.api.getSession({
    headers: req.headers,
  });

  if (!session || !session.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [policy] = await db
    .select()
    .from(policies)
    .where(eq(policies.userId, session.user.id));

  if (!policy) {
    return NextResponse.json({ error: "Policy not found" }, { status: 404 });
  }

  return NextResponse.json({
    id: policy.id,
    apiKey: policy.apiKey,
    protectedPaths: policy.protectedPaths,
    blockSecrets: policy.blockSecrets,
    requireApprovalOnMain: policy.requireApprovalOnMain,
    telegramChatId: policy.telegramChatId,
  });
}

export async function PATCH(req: Request) {
  const session = await auth.api.getSession({
    headers: req.headers,
  });

  if (!session || !session.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const parsed = UpdatePolicySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request body", issues: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const [policy] = await db
    .select()
    .from(policies)
    .where(eq(policies.userId, session.user.id));

  if (!policy) {
    return NextResponse.json({ error: "Policy not found" }, { status: 404 });
  }

  const [updated] = await db
    .update(policies)
    .set({
      ...(parsed.data.protectedPaths !== undefined
        ? { protectedPaths: parsed.data.protectedPaths }
        : {}),
      ...(parsed.data.blockSecrets !== undefined
        ? { blockSecrets: parsed.data.blockSecrets }
        : {}),
      ...(parsed.data.requireApprovalOnMain !== undefined
        ? { requireApprovalOnMain: parsed.data.requireApprovalOnMain }
        : {}),
      ...(parsed.data.telegramChatId !== undefined
        ? { telegramChatId: parsed.data.telegramChatId }
        : {}),
    })
    .where(eq(policies.id, policy.id))
    .returning();

  return NextResponse.json({
    id: updated.id,
    apiKey: updated.apiKey,
    protectedPaths: updated.protectedPaths,
    blockSecrets: updated.blockSecrets,
    requireApprovalOnMain: updated.requireApprovalOnMain,
    telegramChatId: updated.telegramChatId,
  });
}
