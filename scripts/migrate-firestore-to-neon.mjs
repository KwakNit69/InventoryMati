import { readFile } from "node:fs/promises";
import { Pool } from "@neondatabase/serverless";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const neonUrl = process.env.NEON_DATABASE_URL;
const projectId = process.env.SOURCE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
const serviceAccountValue = process.env.FIREBASE_SERVICE_ACCOUNT ||
  (serviceAccountPath ? await readFile(serviceAccountPath, "utf8") : "");
const replace = process.argv.includes("--replace");

if (!neonUrl || !projectId || !serviceAccountValue) {
  throw new Error("Set NEON_DATABASE_URL, SOURCE_FIREBASE_PROJECT_ID, and FIREBASE_SERVICE_ACCOUNT_PATH before migrating.");
}
const serviceAccount = JSON.parse(serviceAccountValue);
if (serviceAccount.project_id !== projectId) {
  throw new Error("The service-account key belongs to a different Firebase project than SOURCE_FIREBASE_PROJECT_ID.");
}
if (!getApps().length) {
  initializeApp({ credential: cert(serviceAccount), projectId });
}

const pool = new Pool({ connectionString: neonUrl, max: 2 });
const firestore = getFirestore();

function normalize(value) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value?.toDate === "function") return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if (typeof value.latitude === "number" && typeof value.longitude === "number") {
      return { latitude: value.latitude, longitude: value.longitude };
    }
    if (typeof value.path === "string" && typeof value.id === "string") {
      return { firestorePath: value.path, id: value.id };
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item)]));
  }
  return value;
}

try {
  const counts = await pool.query("SELECT count(*)::int AS count FROM firestore_documents");
  if (counts.rows[0].count > 0 && !replace) {
    throw new Error("The Neon table already has data. Migration stopped to protect it. Use --replace only if you intend to overwrite matching Firestore document IDs.");
  }

  const firestoreCollections = await firestore.listCollections();
  let total = 0;
  for (const collection of firestoreCollections) {
    const snapshot = await collection.get();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const document of snapshot.docs) {
        const json = JSON.stringify(normalize(document.data()));
        await client.query(
          "INSERT INTO firestore_documents (collection_name, document_id, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (collection_name, document_id) DO UPDATE SET data = EXCLUDED.data, version = firestore_documents.version + 1, updated_at = now()",
          [collection.id, document.id, json]
        );
        total += 1;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    console.log("Copied " + snapshot.size + " documents from " + collection.id);
  }
  await pool.query(
    "INSERT INTO migration_state (migration_name, document_count) VALUES ('firestore-to-neon-v1', $1) ON CONFLICT (migration_name) DO UPDATE SET completed_at = now(), document_count = EXCLUDED.document_count",
    [total]
  );
  console.log("Migration complete: " + total + " Firestore documents copied.");
} finally {
  await pool.end();
}
