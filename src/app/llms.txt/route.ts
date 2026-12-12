import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

  const content = `# GitGuard - AI Coding Agent Security Guard

GitGuard is a security guard middleman between AI coding agents and GitHub. It inspects code changes in real time—automatically blocking leaked secrets, protecting sensitive folders, and sending one-tap Telegram approval alerts before risky changes hit main.

## Authentication

Sign in with GitHub at ${baseUrl}/auth/sign-in/github. After signing in, you'll receive a gg_live_... API key from your dashboard at ${baseUrl}/dashboard.

## API

### POST /api/v1/guard/push
Push code changes through GitGuard's security inspection.

Headers:
- Authorization: Bearer <gg_live_...>
- Content-Type: application/json

Body:
{
  "branch": "feature/my-change",
  "commitMessage": "Add new component",
  "changes": [
    { "path": "src/Button.tsx", "content": "...", "action": "create" }
  ]
}

Responses:
- 200: Changes pushed to GitHub (ALLOW)
- 202: Waiting for human approval (NEEDS_APPROVAL)
- 403: Push blocked - secret detected (BLOCK)
- 401: Invalid or missing API key

## MCP

Configure your AI agent (Cursor, Claude Code, Windsurf) with the safe_github_push tool via the MCP server at ${baseUrl}/api/mcp.

## Support

Dashboard: ${baseUrl}/dashboard
Billing webhook: ${baseUrl}/api/billing/webhook
`;

  return new NextResponse(content, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
