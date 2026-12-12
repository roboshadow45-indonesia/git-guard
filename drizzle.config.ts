import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: process.env.DATABASE_URL ? "postgresql" : "turso",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "file:sqlite.db",
  },
});
