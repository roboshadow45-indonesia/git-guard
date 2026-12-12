import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";

export const approvalStatuses = ["pending", "approved", "rejected"] as const;
export type ApprovalStatus = (typeof approvalStatuses)[number];

export const planTypes = ["free", "pro"] as const;
export type PlanType = (typeof planTypes)[number];

// Users table — Better Auth compatible + custom fields
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  name: text("name"),
  image: text("image"),
  password: text("password"),
  githubUserId: text("github_user_id").unique(),
  stripeCustomerId: text("stripe_customer_id"),
  plan: text("plan", { enum: planTypes }).notNull().default("free"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// GitHub connections — encrypted OAuth access tokens per user
export const githubConnections = sqliteTable("github_connections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  encryptedAccessToken: text("encrypted_access_token").notNull(),
  tokenIv: text("token_iv").notNull(),
  tokenAuthTag: text("token_auth_tag").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Policies — per-user security configuration
export const policies = sqliteTable("policies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  apiKey: text("api_key").notNull().unique(),
  protectedPaths: text("protected_paths", { mode: "json" })
    .$type<string[]>()
    .notNull()
    .default(["payments/", "src/auth/", ".env"]),
  blockSecrets: integer("block_secrets", { mode: "boolean" }).notNull().default(true),
  requireApprovalOnMain: integer("require_approval_on_main", {
    mode: "boolean",
  }).notNull().default(true),
  telegramChatId: text("telegram_chat_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Pending approvals — linked to a policy (user)
export const pendingApprovals = sqliteTable("pending_approvals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  policyId: integer("policy_id")
    .notNull()
    .references(() => policies.id),
  branch: text("branch").notNull(),
  commitMessage: text("commit_message").notNull(),
  changesJson: text("changes_json", { mode: "json" }).$type<unknown>().notNull(),
  status: text("status", { enum: approvalStatuses }).notNull().default("pending"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Audit logs
export const auditLogs = sqliteTable("audit_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  policyId: integer("policy_id")
    .notNull()
    .references(() => policies.id),
  branch: text("branch").notNull(),
  decision: text("decision", {
    enum: ["ALLOW", "BLOCK", "NEEDS_APPROVAL"] as const,
  }).notNull(),
  reason: text("reason").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  policies: many(policies),
  githubConnections: many(githubConnections),
}));

export const policiesRelations = relations(policies, ({ one, many }) => ({
  user: one(users, { fields: [policies.userId], references: [users.id] }),
  pendingApprovals: many(pendingApprovals),
  auditLogs: many(auditLogs),
}));

export const pendingApprovalsRelations = relations(pendingApprovals, ({ one }) => ({
  policy: one(policies, {
    fields: [pendingApprovals.policyId],
    references: [policies.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  policy: one(policies, { fields: [auditLogs.policyId], references: [policies.id] }),
}));

export const githubConnectionsRelations = relations(githubConnections, ({ one }) => ({
  user: one(users, { fields: [githubConnections.userId], references: [users.id] }),
}));
