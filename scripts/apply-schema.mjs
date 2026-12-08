import { readFile } from "node:fs/promises";
import { Pool } from "@neondatabase/serverless";

if (!process.env.NEON_DATABASE_URL) {
  throw new Error("Set NEON_DATABASE_URL in .env before applying the schema.");
}

const pool = new Pool({ connectionString: process.env.NEON_DATABASE_URL, max: 1 });
try {
  const schema = await readFile(new URL("../database/schema.sql", import.meta.url), "utf8");
  await pool.query(schema);
  console.log("Neon schema applied successfully.");
} finally {
  await pool.end();
}
