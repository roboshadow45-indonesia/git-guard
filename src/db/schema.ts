import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const approvalStatuses = ["pending", "approved", "rejected"] as const;
export type ApprovalStatus = (typeof approvalStatuses)[number];

export const policies = sqliteTable("policies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  protectedPaths: text("protected_paths", { mode: "json" })
    .$type<string[]>()
    .notNull(),
  blockSecrets: integer("block_secrets", { mode: "boolean" }).notNull(),
  requireApprovalOnMain: integer("require_approval_on_main", {
    mode: "boolean",
  }).notNull(),
});

export const pendingApprovals = sqliteTable("pending_approvals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  branch: text("branch").notNull(),
  commitMessage: text("commit_message").notNull(),
  changesJson: text("changes_json", { mode: "json" }).$type<unknown>().notNull(),
  status: text("status", { enum: approvalStatuses }).notNull().default("pending"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
