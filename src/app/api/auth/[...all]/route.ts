import { auth } from "@/lib/auth";
import { NextRequest } from "next/server";

export async function GET(req: NextRequest): Promise<Response> {
  return auth.handler(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return auth.handler(req);
}

export async function PUT(req: NextRequest): Promise<Response> {
  return auth.handler(req);
}

export async function PATCH(req: NextRequest): Promise<Response> {
  return auth.handler(req);
}

export async function DELETE(req: NextRequest): Promise<Response> {
  return auth.handler(req);
}

export async function OPTIONS(req: NextRequest): Promise<Response> {
  return auth.handler(req);
}
