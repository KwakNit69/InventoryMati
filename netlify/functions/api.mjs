import { Pool } from "@neondatabase/serverless";
import { createRemoteJWKSet, jwtVerify } from "jose";

const collections = new Set([
  "users", "categories", "products", "packages", "insurances", "sales",
  "cashFlow", "inventoryMovements", "stockMovements", "buses", "drivers",
  "conductors", "routes", "trips", "active_trip", "passenger_requests", "passengers"
]);
const adminOnly = new Set(["users", "categories", "buses", "drivers", "conductors", "routes"]);
const writable = new Set([
  "users", "categories", "products", "packages", "insurances", "sales", "cashFlow",
  "inventoryMovements", "stockMovements", "trips", "active_trip", "passenger_requests", "passengers"
]);
let pool;
let firebaseJwks;

function getPool() {
  if (!process.env.NEON_DATABASE_URL) throw new Error("NEON_DATABASE_URL is not configured.");
  if (!pool) pool = new Pool({ connectionString: process.env.NEON_DATABASE_URL, max: 3 });
  return pool;
}

function getFirebaseJwks() {
  if (!process.env.FIREBASE_PROJECT_ID) throw new Error("FIREBASE_PROJECT_ID is not configured.");
  if (!firebaseJwks) firebaseJwks = createRemoteJWKSet(
    new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
  );
  return firebaseJwks;
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function resolveValues(value) {
  if (Array.isArray(value)) return value.map(resolveValues);
  if (!value || typeof value !== "object") return value;
  if (value.__serverTimestamp === true) return new Date().toISOString();
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveValues(item)]));
}

async function authenticate(request) {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const verified = await jwtVerify(match[1], getFirebaseJwks(), {
    issuer: "https://securetoken.google.com/" + projectId,
    audience: projectId
  });
  const uid = verified.payload.sub;
  if (!uid) return null;
  const result = await getPool().query(
    "SELECT data FROM firestore_documents WHERE collection_name = 'users' AND document_id = $1",
    [uid]
  );
  if (!result.rows.length) return null;
  const profile = result.rows[0].data || {};
  const roleValue = String(profile.role || "").trim().toLowerCase();
  const status = String(profile.status || "").trim().toLowerCase();
  const adminRoles = ["admin", "administrator", "administrator / admin"];
  const staffRoles = ["staff", "cashier", "staff / cashier"];
  if (status !== "active" || (!adminRoles.includes(roleValue) && !staffRoles.includes(roleValue))) return null;
  return { uid, role: adminRoles.includes(roleValue) ? "admin" : "staff", profile };
}

function canWrite(actor, collection, method) {
  if (!writable.has(collection)) return false;
  if (actor.role === "admin") return true;
  if (adminOnly.has(collection)) return false;
  if (["sales", "cashFlow", "inventoryMovements", "stockMovements", "trips", "active_trip", "passenger_requests", "passengers"].includes(collection)) return true;
  return collection === "products" && method === "PUT";
}

function decodedPath(url) {
  const rewrittenPath = url.searchParams.get("__apiPath");
  const path = rewrittenPath ?? url.pathname.replace(/^\/(?:api|\.netlify\/functions\/api)\/?/, "");
  return path.split("/").filter(Boolean).map(decodeURIComponent);
}

function jsonPath(field) {
  if (!/^[\w.-]+$/.test(field)) throw new Error("Invalid query field.");
  return "{" + field.split(".").map(part => '"' + part.replaceAll('"', '""') + '"').join(",") + "}";
}

async function queryCollection(request, collection) {
  const url = new URL(request.url);
  const filters = JSON.parse(url.searchParams.get("where") || "[]");
  const ordering = JSON.parse(url.searchParams.get("orderBy") || "[]");
  const pageLimit = Math.min(Math.max(Number(url.searchParams.get("limit") || 0), 0), 5000);
  const values = [collection];
  const clauses = ["collection_name = $1"];
  const operators = { "==": "=", "!=": "<>", ">": ">", ">=": ">=", "<": "<", "<=": "<=", "array-contains": "@>" };
  for (const filter of filters) {
    if (!Array.isArray(filter) || filter.length < 3) continue;
    const field = filter[0], operator = filter[1], value = filter[2];
    if (field === "__name__") {
      if (operator !== "==") throw new Error("Document ID queries only support equality.");
      values.push(value);
      clauses.push("document_id = $" + values.length);
      continue;
    }
    const op = operators[operator];
    if (!op) throw new Error("Unsupported query operator: " + operator);
    values.push(JSON.stringify(value));
    const path = jsonPath(field);
    if (operator === "array-contains") clauses.push("(data #> '" + path + "') @> $" + values.length + "::jsonb");
    else clauses.push("(data #>> '" + path + "') " + op + " ($" + values.length + "::jsonb #>> '{}')");
  }
  const orderParts = [];
  for (const order of ordering) {
    const field = Array.isArray(order) ? order[0] : order;
    const direction = String(Array.isArray(order) ? (order[1] || "asc") : "asc").toLowerCase() === "desc" ? "DESC" : "ASC";
    orderParts.push(field === "__name__" ? "document_id " + direction : "(data #>> '" + jsonPath(field) + "') " + direction);
  }
  let sql = "SELECT document_id AS id, data, version FROM firestore_documents WHERE " + clauses.join(" AND ");
  if (orderParts.length) sql += " ORDER BY " + orderParts.join(", ");
  if (pageLimit) { values.push(pageLimit); sql += " LIMIT $" + values.length; }
  const result = await getPool().query(sql, values);
  return json({ documents: result.rows });
}

async function handleCollection(request, actor, collection, id) {
  if (!collections.has(collection)) return json({ error: "Unknown collection." }, 404);
  if (request.method === "GET") {
    if (collection === "users" && actor.role !== "admin" && id !== actor.uid) return json({ error: "Forbidden." }, 403);
    if (id) {
      const result = await getPool().query(
        "SELECT document_id AS id, data, version FROM firestore_documents WHERE collection_name = $1 AND document_id = $2",
        [collection, id]
      );
      return json({ document: result.rows[0] || null });
    }
    if (collection === "users" && actor.role !== "admin") {
      const result = await getPool().query(
        "SELECT document_id AS id, data, version FROM firestore_documents WHERE collection_name = 'users' AND document_id = $1",
        [actor.uid]
      );
      return json({ documents: result.rows });
    }
    return queryCollection(request, collection);
  }
  if (!canWrite(actor, collection, request.method)) return json({ error: "Forbidden." }, 403);
  const body = await request.json().catch(() => ({}));
  if (request.method === "POST" && !id) {
    const newId = String(body.id || crypto.randomUUID().replaceAll("-", "").slice(0, 20));
    const result = await getPool().query(
      "INSERT INTO firestore_documents (collection_name, document_id, data) VALUES ($1, $2, $3::jsonb) RETURNING document_id AS id, data, version",
      [collection, newId, JSON.stringify(resolveValues(body.data || {}))]
    );
    return json({ document: result.rows[0] }, 201);
  }
  if (request.method === "PUT" && id) {
    const expression = body.merge ? "firestore_documents.data || EXCLUDED.data" : "EXCLUDED.data";
    const result = await getPool().query(
      "INSERT INTO firestore_documents (collection_name, document_id, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (collection_name, document_id) DO UPDATE SET data = " + expression + ", version = firestore_documents.version + 1, updated_at = now() RETURNING document_id AS id, data, version",
      [collection, id, JSON.stringify(resolveValues(body.data || {}))]
    );
    return json({ document: result.rows[0] });
  }
  if (request.method === "DELETE" && id) {
    await getPool().query("DELETE FROM firestore_documents WHERE collection_name = $1 AND document_id = $2", [collection, id]);
    return json({ ok: true });
  }
  return json({ error: "Method not allowed." }, 405);
}

async function applyBatch(request, actor) {
  const body = await request.json();
  const operations = body.operations || [];
  if (!Array.isArray(operations) || operations.length > 500) return json({ error: "Invalid batch size." }, 400);
  for (const op of operations) {
    const method = op.type === "update" ? "PUT" : "POST";
    if (!collections.has(op.collection) || !canWrite(actor, op.collection, method)) return json({ error: "Forbidden." }, 403);
  }
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    for (const op of operations) {
      if (op.expectedVersion !== undefined) {
        const current = await client.query(
          "SELECT version FROM firestore_documents WHERE collection_name = $1 AND document_id = $2 FOR UPDATE",
          [op.collection, op.id]
        );
        if (Number(current.rows[0]?.version || 0) !== Number(op.expectedVersion)) {
          const error = new Error("A record changed during this transaction. Please try again.");
          error.status = 409;
          throw error;
        }
      }
      if (op.type === "delete") {
        await client.query("DELETE FROM firestore_documents WHERE collection_name = $1 AND document_id = $2", [op.collection, op.id]);
        continue;
      }
      const expression = op.type === "update" || op.merge ? "firestore_documents.data || EXCLUDED.data" : "EXCLUDED.data";
      await client.query(
        "INSERT INTO firestore_documents (collection_name, document_id, data) VALUES ($1, $2, $3::jsonb) ON CONFLICT (collection_name, document_id) DO UPDATE SET data = " + expression + ", version = firestore_documents.version + 1, updated_at = now()",
        [op.collection, op.id, JSON.stringify(resolveValues(op.data || {}))]
      );
    }
    await client.query("COMMIT");
    return json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.status === 409) return json({ error: error.message, conflict: true }, 409);
    throw error;
  } finally {
    client.release();
  }
}

async function updateOwnProfile(request, actor) {
  const body = await request.json().catch(() => ({}));
  const data = body.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return json({ error: "Profile data is required." }, 400);
  const allowedFields = new Set(["name", "email", "updatedAt"]);
  if (Object.keys(data).some(field => !allowedFields.has(field))) return json({ error: "Only your name and email can be changed here." }, 400);
  if (data.name !== undefined && (typeof data.name !== "string" || !data.name.trim() || data.name.trim().length > 100)) {
    return json({ error: "Name must be between 1 and 100 characters." }, 400);
  }
  if (data.email !== undefined && (typeof data.email !== "string" || data.email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim()))) {
    return json({ error: "Please enter a valid email address." }, 400);
  }
  const result = await getPool().query(
    "UPDATE firestore_documents SET data = data || $2::jsonb, version = version + 1, updated_at = now() WHERE collection_name = 'users' AND document_id = $1 RETURNING data",
    [actor.uid, JSON.stringify(resolveValues(data))]
  );
  if (!result.rows.length) return json({ error: "Your user profile could not be found." }, 404);
  return json({ profile: result.rows[0].data });
}

export default async function handler(request) {
  try {
    if (request.method === "OPTIONS") return new Response(null, { status: 204 });
    const path = decodedPath(new URL(request.url));
    if (path[0] === "health" && request.method === "GET") return json({ ok: true, service: "inventory-api" });
    if (path[0] === "status" && request.method === "GET") {
      try {
        const result = await getPool().query(
          "SELECT document_count FROM migration_state WHERE migration_name = 'firestore-to-neon-v1'"
        );
        return json({ neonReady: result.rows.length > 0 });
      } catch {
        return json({ neonReady: false });
      }
    }
    const actor = await authenticate(request);
    if (!actor) return json({ error: "Sign in with an active account to continue." }, 401);
    if (path[0] === "me" && request.method === "GET") return json({ uid: actor.uid, profile: actor.profile, role: actor.role });
    if (path[0] === "me" && path[1] === "profile" && request.method === "PATCH") return updateOwnProfile(request, actor);
    if (path[0] === "batch" && request.method === "POST") return applyBatch(request, actor);
    if (path[0] === "collections" && path[1]) return handleCollection(request, actor, path[1], path[2]);
    return json({ error: "Not found." }, 404);
  } catch (error) {
    console.error("Inventory API error:", error);
    return json({ error: error.message || "Unexpected server error." }, error.status || 500);
  }
}

