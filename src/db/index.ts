import { createRequire } from "module";
import * as schema from "./schema";

const require = createRequire(import.meta.url);

let db: any;

if (process.env.DATABASE_URL) {
  const { Pool } = require("pg");
  const { drizzle } = require("drizzle-orm/pg");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  db = drizzle(pool, { schema });
} else {
  const { createClient } = require("@libsql/client");
  const { drizzle } = require("drizzle-orm/libsql");
  db = drizzle(createClient({ url: "file:sqlite.db" }), { schema });
}

export { db, schema };
