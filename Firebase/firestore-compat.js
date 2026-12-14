import { auth, db } from "./firebase-config.js";
import {
  collection as fbCollection, doc as fbDoc, limit as fbLimit,
  orderBy as fbOrderBy, query as fbQuery, serverTimestamp as fbServerTimestamp,
  where as fbWhere
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

const API = "/api";
const SERVER_TIME = Object.freeze({ __serverTimestamp: true });
const ref = (kind, collectionName, id) => ({ kind, collectionName, id: id == null ? null : String(id), constraints: [] });
const databaseRef = db;
let readyUntil = 0;
let neonReady = false;
let readyCheck;
let inFlightRequests = 0;
let pageAuthorized = false;
let pageDataReadySent = false;
let pageIdleTimer;

function schedulePageDataReady() {
  if (!pageAuthorized || pageDataReadySent) return;
  clearTimeout(pageIdleTimer);
  pageIdleTimer = setTimeout(() => {
    if (inFlightRequests !== 0 || pageDataReadySent) return;
    pageDataReadySent = true;
    if (window.parent !== window) {
      window.parent.postMessage({ type: "mati-page-data-ready" }, location.origin);
    }
  }, 350);
}

window.addEventListener("app:page-authorized", () => {
  pageAuthorized = true;
  schedulePageDataReady();
});

async function useNeon() {
  if (Date.now() < readyUntil) return neonReady;
  if (!readyCheck) {
    readyCheck = fetch(API + "/status", { cache: "no-store", signal: AbortSignal.timeout(8000) })
      .then(async response => {
        if (!response.ok) throw new Error(`Neon status check failed (${response.status}); refusing to switch to a different database.`);
        const result = await response.json();
        if (result.neonReady !== true) throw new Error("Neon is not ready; refusing to read or write to the separate Firebase database.");
        neonReady = true;
        readyUntil = Date.now() + 15000;
        return true;
      })
      .catch(error => {
        neonReady = false;
        readyUntil = Date.now() + 3000;
        console.error("Database connection unavailable:", error);
        throw error;
      })
      .finally(() => { readyCheck = null; });
  }
  return readyCheck;
}

export function collection(parent, name) {
  if (typeof parent === "string" && name === undefined) return ref("collection", parent);
  if (parent === databaseRef && typeof name === "string") return ref("collection", name);
  throw new Error("Invalid collection reference.");
}
export function doc(...args) {
  let parent, id;
  if (args.length === 1) {
    [parent] = args;
  } else if (args[0] === databaseRef) {
    [, parent, id] = args;
    if (typeof parent === "string") return ref("document", parent, id);
  } else {
    [parent, id] = args;
  }
  if (parent?.kind === "collection") {
    return ref("document", parent.collectionName, id || crypto.randomUUID().replaceAll("-", "").slice(0, 20));
  }
  throw new Error("Invalid document reference.");
}
export function where(field, op, value) { return { type: "where", field, op, value }; }
export function orderBy(field, direction) { return { type: "orderBy", field, direction: direction || "asc" }; }
export function limit(count) { return { type: "limit", count }; }
export function query(base, ...constraints) {
  return { ...base, kind: "query", constraints: [...(base.constraints || []), ...constraints] };
}
export function serverTimestamp() { return SERVER_TIME; }

async function request(path, options) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  inFlightRequests += 1;
  try {
    const response = await fetch(API + path, {
      ...options,
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
        ...(options?.headers || {})
      },
      cache: "no-store"
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || "Database request failed.");
      error.code = response.status === 409 ? "aborted" : "unavailable";
      throw error;
    }
    return body;
  } finally {
    inFlightRequests -= 1;
    schedulePageDataReady();
  }
}

function documentSnapshot(document) {
  const exists = Boolean(document);
  return {
    id: document?.id || "",
    ref: null,
    metadata: { hasPendingWrites: false, fromCache: false },
    exists: () => exists,
    data: () => exists ? document.data : undefined,
    get: field => exists ? String(field).split(".").reduce((value, part) => value?.[part], document.data) : undefined,
    _version: document?.version || 0
  };
}

function querySnapshot(documents, collectionName) {
  const docs = documents.map(document => ({ ...documentSnapshot(document), ref: ref("document", collectionName, document.id) }));
  return {
    docs, size: docs.length, empty: docs.length === 0,
    forEach(callback) { docs.forEach(callback); },
    docChanges() { return docs.map(doc => ({ type: "added", doc })); },
    metadata: { hasPendingWrites: false, fromCache: false }
  };
}

function queryParams(reference) {
  const filters = [], orders = [];
  let pageLimit = 0;
  for (const item of reference.constraints || []) {
    if (item.type === "where") filters.push([item.field, item.op, item.value]);
    if (item.type === "orderBy") orders.push([item.field, item.direction]);
    if (item.type === "limit") pageLimit = item.count;
  }
  const params = new URLSearchParams();
  if (filters.length) params.set("where", JSON.stringify(filters));
  if (orders.length) params.set("orderBy", JSON.stringify(orders));
  if (pageLimit) params.set("limit", String(pageLimit));
  return params.toString();
}

export async function getDoc(reference) {
  await useNeon();
  const result = await request("/collections/" + encodeURIComponent(reference.collectionName) + "/" + encodeURIComponent(reference.id));
  const snapshot = documentSnapshot(result.document);
  snapshot.ref = reference;
  return snapshot;
}
export async function getDocs(reference) {
  await useNeon();
  const params = queryParams(reference);
  const result = await request("/collections/" + encodeURIComponent(reference.collectionName) + (params ? "?" + params : ""));
  return querySnapshot(result.documents || [], reference.collectionName);
}
export async function addDoc(reference, data) {
  await useNeon();
  const result = await request("/collections/" + encodeURIComponent(reference.collectionName), {
    method: "POST", body: JSON.stringify({ id: crypto.randomUUID().replaceAll("-", "").slice(0, 20), data })
  });
  return ref("document", reference.collectionName, result.document.id);
}
export async function setDoc(reference, data, options) {
  await useNeon();
  await request("/collections/" + encodeURIComponent(reference.collectionName) + "/" + encodeURIComponent(reference.id), {
    method: "PUT", body: JSON.stringify({ data, merge: Boolean(options?.merge) })
  });
}
export async function updateDoc(reference, data) {
  await useNeon();
  await request("/collections/" + encodeURIComponent(reference.collectionName) + "/" + encodeURIComponent(reference.id), {
    method: "PUT", body: JSON.stringify({ data, merge: true })
  });
}
export async function updateOwnProfile(data) {
  await useNeon();
  return request("/me/profile", { method: "PATCH", body: JSON.stringify({ data }) });
}
export async function deleteDoc(reference) {
  await useNeon();
  await request("/collections/" + encodeURIComponent(reference.collectionName) + "/" + encodeURIComponent(reference.id), { method: "DELETE" });
}

function writeOperation(type, reference, data, options) {
  return { type, collection: reference.collectionName, id: reference.id, data, merge: Boolean(options?.merge), reference };
}
export function writeBatch() {
  const operations = [];
  let committed = false;
  const add = operation => { if (committed) throw new Error("Batch is already committed."); operations.push(operation); };
  return {
    set(reference, data, options) { add(writeOperation("set", reference, data, options)); return this; },
    update(reference, data) { add(writeOperation("update", reference, data, { merge: true })); return this; },
    delete(reference) { add(writeOperation("delete", reference)); return this; },
    async commit() {
      committed = true;
      await useNeon();
      await request("/batch", { method: "POST", body: JSON.stringify({ operations }) });
    }
  };
}

export async function runTransaction(_db, callback, options) {
  await useNeon();
  const maxAttempts = Math.max(1, Math.min(Number(options?.maxAttempts || 5), 8));
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const reads = new Map(), operations = [];
    const transaction = {
      async get(reference) {
        const snapshot = await getDoc(reference);
        reads.set(reference.collectionName + "/" + reference.id, snapshot._version);
        return snapshot;
      },
      set(reference, data, setOptions) { operations.push(writeOperation("set", reference, data, setOptions)); return this; },
      update(reference, data) { operations.push(writeOperation("update", reference, data, { merge: true })); return this; },
      delete(reference) { operations.push(writeOperation("delete", reference)); return this; }
    };
    const result = await callback(transaction);
    operations.forEach(operation => {
      const key = operation.collection + "/" + operation.id;
      if (reads.has(key)) operation.expectedVersion = reads.get(key);
    });
    try {
      await request("/batch", { method: "POST", body: JSON.stringify({ operations }) });
      return result;
    } catch (error) {
      if (error.code !== "aborted" || attempt + 1 === maxAttempts) throw error;
    }
  }
}

export function onSnapshot(reference, nextOrOptions, observerOrError, maybeError) {
  const observer = typeof nextOrOptions === "function"
    ? { next: nextOrOptions, error: observerOrError }
    : typeof observerOrError === "function"
      ? { next: observerOrError, error: maybeError }
      : { next: observerOrError?.next, error: observerOrError?.error || maybeError };
  let stopped = false, busy = false, timer, nativeUnsubscribe, pageVisible = !document.hidden;
  let previous = "";
  const poll = async () => {
    if (stopped || busy || !pageVisible || document.hidden || !(await useNeon())) return;
    busy = true;
    try {
      const snapshot = reference.kind === "document" ? await getDoc(reference) : await getDocs(reference);
      const signature = JSON.stringify(reference.kind === "document"
        ? { id: snapshot.id, data: snapshot.data(), version: snapshot._version }
        : snapshot.docs.map(item => ({ id: item.id, data: item.data(), version: item._version })));
      if (signature !== previous) { previous = signature; observer.next?.(snapshot); }
    } catch (cause) { observer.error?.(cause); }
    finally { busy = false; }
  };
  const refreshWhenVisible = () => { if (!document.hidden) void poll(); };
  const refreshForWorkspace = event => {
    pageVisible = event.detail?.visible !== false;
    if (pageVisible) void poll();
  };
  document.addEventListener("visibilitychange", refreshWhenVisible);
  window.addEventListener("app:workspace-visibility", refreshForWorkspace);
  void useNeon().then(() => poll()).catch(error => observer.error?.(error));
  timer = setInterval(poll, 10000);
  return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", refreshWhenVisible); window.removeEventListener("app:workspace-visibility", refreshForWorkspace); nativeUnsubscribe?.(); };
}
