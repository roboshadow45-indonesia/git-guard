import { NextResponse } from "next/server";
import { db } from "@/db/index";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PRO_PLAN = "pro";

export async function POST(req: Request): Promise<Response> {
  const contentType = req.headers.get("content-type") ?? "";
  const payload = await req.text();

  // Detect provider from headers
  const polarSignature = req.headers.get("polar-signature");
  const lemonSignature = req.headers.get("lemon-signature");

  let eventType: string | null = null;
  let customerEmail: string | null = null;
  let status: string | null = null;

  if (polarSignature) {
    // Polar.sh webhook
    try {
      const event = JSON.parse(payload);
      eventType = event.type;
      customerEmail = event.customer?.email;
      status = event.customer?.subscription?.status;
    } catch {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }
  } else if (lemonSignature) {
    // Lemon Squeezy webhook
    try {
      const event = JSON.parse(payload);
      eventType = event.meta?.event_name;
      customerEmail = event.data?.attributes?.user_email;
      status = event.data?.attributes?.status;
    } catch {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }
  } else {
    return NextResponse.json({ error: "Unknown provider" }, { status: 400 });
  }

  if (!customerEmail) {
    return NextResponse.json(
      { error: "Customer email not found" },
      { status: 400 },
    );
  }

  // Determine plan based on event
  const isSubscriptionActive =
    status === "active" ||
    status === "trialing" ||
    eventType?.includes("subscription_created") ||
    eventType?.includes("subscription_updated");

  const newPlan = isSubscriptionActive ? PRO_PLAN : "free";

  try {
    const [updated] = await db
      .update(users)
      .set({ plan: newPlan })
      .where(eq(users.email, customerEmail))
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "User not found" },
        { status: 404 },
      );
    }

    return NextResponse.json({
      success: true,
      plan: updated.plan,
      customerEmail,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
