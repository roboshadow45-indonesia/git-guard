# Product Requirements Document (PRD): GitGuard
**Product Name:** GitGuard (Semantic Diff Firewall & Scoped Permission Proxy for AI Coding Agents)  
**Target Customer:** Developers and engineering teams using autonomous AI coding agents (Claude Code, Cursor, Windsurf, Devin) who want to prevent catastrophic GitHub mistakes without manually babysitting every commit.  
**Core Value Proposition:** A zero-friction "security guard" middleman between AI coding tools and GitHub that inspects code changes in real time—automatically blocking leaked secrets, protecting sensitive folders (`payments/`, `auth/`), and sending one-tap Telegram/Slack approval alerts before risky changes hit `main`.

---

## 1. Problem & Market Wedge
* **The Problem:** Developers currently hand AI coding agents unrestricted GitHub Personal Access Tokens (PATs) or raw OAuth tokens. A single hallucination or prompt injection can leak API keys, delete critical payment/auth files, or break production branches (`main`).
* **Why Competitors Miss This:** Horizontal auth vaults (Auth0, Arcade, Composio, Infisical) only check *HTTP paths and permissions* (e.g., "Can this agent push to Repo X?"). They do not inspect the **actual code content (diff)** being pushed.
* **Our Wedge:** Code-aware semantic inspection + human-in-the-loop mobile approvals wrapped in a 2-minute MCP setup.

---

## 2. User Personas & Workflow
* **Primary End-User (The AI Agent):** Connects via MCP (`@modelcontextprotocol/sdk`) or REST API. Discovers the tool via `/llms.txt` and calls `safe_github_push` instead of pushing directly to GitHub.
* **Primary Buyer (The Developer / Team Lead):** Signs up once on a 1-page web dashboard, connects GitHub via OAuth, toggles 3 protection switches, copies their `gg_live_...` API key into their AI tool, and approves/blocks risky actions from Telegram/Slack on their phone.

---

## 3. Core Functional Requirements

### Phase 1: Single-User Local MVP (Engine)
1. **The Guard Engine (`src/lib/guard.ts`):**
   * **Rule 1 — Secret Scanner (`BLOCK`):** Scans all created/updated file contents against regex patterns for Stripe (`sk_live_`), GitHub (`ghp_`), AWS (`AKIA`), OpenAI (`sk-`), and private keys. Immediately blocks upload with HTTP `403`.
   * **Rule 2 — Protected Paths (`NEEDS_APPROVAL`):** Checks if any modified or deleted file matches user-defined protected prefixes (e.g., `payments/`, `src/auth/`, `.env`). Pauses upload and triggers human approval.
   * **Rule 3 — Main Branch Guard (`NEEDS_APPROVAL`):** Intercepts direct pushes to `main` or `master` if enabled in user policy.
   * **Default (`ALLOW`):** If all checks pass, forwards files directly to GitHub via Octokit.
2. **Enforcing Proxy API (`POST /api/v1/guard/push`):**
   * Receives `{ branch, commitMessage, changes }`.
   * Executes `inspectChanges()` and either commits via Octokit (`ALLOW`), returns a clear error (`BLOCK`), or saves the payload to `pending_approvals` and fires a Telegram webhook (`NEEDS_APPROVAL`).
3. **Human-in-the-Loop Approval Webhook (`GET /api/v1/approvals/[id]/decide`):**
   * Triggered when the developer taps **Approve** or **Reject** in Telegram.
   * If approved, commits the held payload to GitHub via Octokit and updates status to `approved`. If rejected, discards payload and marks `rejected`.
4. **MCP Server Wrapper (`mcp/index.ts`):**
   * Exposes `safe_github_push` tool to Cursor/Claude Code.
   * Automatically polls `/api/v1/approvals/[id]` every 3 seconds (up to 2 minutes) when a request is `NEEDS_APPROVAL`, making human approval seamless for the agent.

### Phase 2: Multi-User SaaS & Monetization
5. **1-Page Developer Dashboard (`/dashboard`):**
   * **GitHub OAuth Login** (via Better Auth / Auth.js) storing master OAuth tokens encrypted at rest using **AES-256-GCM** (never exposed to AI agents).
   * Policy configuration UI: toggles for `blockSecrets`, `requireApprovalOnMain`, text input for `protectedPaths`, `telegramChatId` input, and one-click copy for the user's `gg_live_...` key.
6. **Agent Discovery & Billing:**
   * `GET /llms.txt` endpoint providing machine-readable onboarding and MCP setup instructions.
   * **Freemium Pricing:** Free tier (1 repo, secret scanning + basic rules) → **Pro Tier ($29/month)** via Stripe Checkout (unlimited repos, Telegram/Slack mobile approvals, and audit logs).

---

## 4. Technical Architecture & Stack
* **Framework:** Next.js 15 (App Router, TypeScript, Tailwind CSS)
* **Database & ORM:** Drizzle ORM with local SQLite (`@libsql/client`) for MVP → Turso / Neon Postgres for production
* **GitHub Integration:** Official `octokit` SDK
* **Agent Interface:** `@modelcontextprotocol/sdk` + `zod`
* **Security Standard:** Node native `crypto` (AES-256-GCM) for encrypting stored GitHub tokens; SHA-256 hashing for `gg_live_...` API keys.

---

## 5. Database Schema Overview
* `users`: `id`, `email`, `githubUserId`, `stripeCustomerId`, `plan` (`free` | `pro`), `createdAt`
* `github_connections`: `id`, `userId`, `encryptedAccessToken`, `tokenIv`, `tokenAuthTag`, `updatedAt`
* `policies`: `id`, `userId`, `apiKeyHash`, `protectedPaths` (JSON), `blockSecrets` (boolean), `requireApprovalOnMain` (boolean), `telegramChatId`
* `pending_approvals`: `id`, `policyId`, `branch`, `commitMessage`, `changesJson`, `status` (`pending` | `approved` | `rejected`), `createdAt`
* `audit_logs`: `id`, `policyId`, `branch`, `decision` (`ALLOW` | `BLOCK` | `NEEDS_APPROVAL`), `reason`, `createdAt`

---

## 6. Execution Roadmap (Vibe-Coding Order)
1. **Setup:** Initialize Next.js 15, install `octokit`, `@modelcontextprotocol/sdk`, `zod`, `drizzle-orm`, `@libsql/client`, and configure `.cursorrules` / `GROK.md`.
2. **Core Engine:** Build `src/lib/guard.ts` + `POST /api/v1/guard/push` + `GET /api/v1/approvals/[id]/decide`.
3. **MCP Plug:** Build `mcp/index.ts` and test locally with Cursor/Claude Code (safe push, leaked key block, and Telegram approval flow).
4. **SaaS Layer:** Add GitHub OAuth login, AES-256-GCM encryption, `/dashboard` UI, `/llms.txt`, and Stripe $29/mo Checkout.
5. **Deploy & Launch:** Push to Vercel + cloud DB, record a 30-second demo video of a blocked secret leak + phone approval, and share on X, Reddit (`r/ClaudeAI`, `r/cursor`), and Hacker News.
