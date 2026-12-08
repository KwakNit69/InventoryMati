import { Pool } from "@neondatabase/serverless";

if (!process.env.NEON_DATABASE_URL) {
  throw new Error("Set NEON_DATABASE_URL in .env before checking Neon.");
}

const pool = new Pool({ connectionString: process.env.NEON_DATABASE_URL, max: 1 });
try {
  const result = await pool.query(
    "SELECT to_regclass('public.firestore_documents') IS NOT NULL AS schema_ready, to_regclass('public.migration_state') IS NOT NULL AS migration_marker_ready, (SELECT count(*)::int FROM public.firestore_documents) AS document_count, EXISTS (SELECT 1 FROM migration_state WHERE migration_name = 'firestore-to-neon-v1') AS migration_complete"
  );
  console.log(JSON.stringify(result.rows[0]));
} finally {
  await pool.end();
}
