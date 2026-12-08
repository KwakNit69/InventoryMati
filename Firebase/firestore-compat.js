import { auth, db } from "./firebase-config.js";
import {
  addDoc as fbAddDoc, collection as fbCollection, deleteDoc as fbDeleteDoc,
  doc as fbDoc, getDoc as fbGetDoc, getDocs as fbGetDocs, limit as fbLimit,
  onSnapshot as fbOnSnapshot, orderBy as fbOrderBy, query as fbQuery,
  runTransaction as fbRunTransaction, serverTimestamp as fbServerTimestamp,
  setDoc as fbSetDoc, updateDoc as fbUpdateDoc, where as fbWhere, writeBatch as fbWriteBatch
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

const API = "/api";
const SERVER_TIME = Object.freeze({ __serverTimestamp: true });
const ref = (kind, collectionName, id) => ({ kind, collectionName, id: id == null ? null : String(id), constraints: [] });
let readyUntil = 0;
let neonReady = false;
let readyCheck;

async function useNeon() {
  if (Date.now() < readyUntil) return neonReady;
  if (!readyCheck) {
    readyCheck = fetch(API + "/status", { cache: "no-store" })
      .then(response => response.ok ? response.json() : { neonReady: false })
      .then(result => { neonReady = result.neonReady === true; readyUntil = Date.now() + 15000; return neonReady; })
      .catch(() => { neonReady = false; readyUntil = Date.now() + 15000; return false; })
      .finally(() => { readyCheck = null; });
  }
  return readyCheck;
}

function nativeRef(reference) {
  let result = fbCollection(db, reference.collectionName);
  if (reference.kind === "document") return fbDoc(db, reference.collectionName, reference.id);
  const constraints = [];
  for (const item of reference.constraints || []) {
    if (item.type === "where") constraints.push(fbWhere(item.field, item.op, nativeValue(item.value)));
    if (item.type === "orderBy") constraints.push(fbOrderBy(item.field, item.direction));
    if (item.type === "limit") constraints.push(fbLimit(item.count));
  }
  return constraints.length ? fbQuery(result, ...constraints) : result;
}

function nativeValue(value) {
  if (Array.isArray(value)) return value.map(nativeValue);
  if (!value || typeof value !== "object") return value;
  if (value.__serverTimestamp === true) return fbServerTimestamp();
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, nativeValue(item)]));
}

export function collection(_db, name) { return ref("collection", name); }
export function doc(_db, parent, id) {
  if (typeof parent === "string") return ref("document", parent, id);
  if (parent?.kind === "collection") return ref("document", parent.collectionName, id || crypto.randomUUID().replaceAll("-", "").slice(0, 20));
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
  if (!(await useNeon())) return fbGetDoc(nativeRef(reference));
  const result = await request("/collections/" + encodeURIComponent(reference.collectionName) + "/" + encodeURIComponent(reference.id));
  const snapshot = documentSnapshot(result.document);
  snapshot.ref = reference;
  return snapshot;
}
export async function getDocs(reference) {
  if (!(await useNeon())) return fbGetDocs(nativeRef(reference));
  const params = queryParams(reference);
  const result = await request("/collections/" + encodeURIComponent(reference.collectionName) + (params ? "?" + params : ""));
  return querySnapshot(result.documents || [], reference.collectionName);
}
export async function addDoc(reference, data) {
  if (!(await useNeon())) return fbAddDoc(nativeRef(reference), nativeValue(data));
  const result = await request("/collections/" + encodeURIComponent(reference.collectionName), {
    method: "POST", body: JSON.stringify({ id: crypto.randomUUID().replaceAll("-", "").slice(0, 20), data })
  });
  return ref("document", reference.collectionName, result.document.id);
}
export async function setDoc(reference, data, options) {
  if (!(await useNeon())) return fbSetDoc(nativeRef(reference), nativeValue(data), options);
  await request("/collections/" + encodeURIComponent(reference.collectionName) + "/" + encodeURIComponent(reference.id), {
    method: "PUT", body: JSON.stringify({ data, merge: Boolean(options?.merge) })
  });
}
export async function updateDoc(reference, data) {
  if (!(await useNeon())) return fbUpdateDoc(nativeRef(reference), nativeValue(data));
  await request("/collections/" + encodeURIComponent(reference.collectionName) + "/" + encodeURIComponent(reference.id), {
    method: "PUT", body: JSON.stringify({ data, merge: true })
  });
}
export async function deleteDoc(reference) {
  if (!(await useNeon())) return fbDeleteDoc(nativeRef(reference));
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
      if (!(await useNeon())) {
        const batch = fbWriteBatch(db);
        for (const operation of operations) {
          const target = nativeRef(operation.reference);
          if (operation.type === "delete") batch.delete(target);
          else if (operation.type === "update") batch.update(target, nativeValue(operation.data));
          else batch.set(target, nativeValue(operation.data), operation.merge ? { merge: true } : undefined);
        }
        return batch.commit();
      }
      await request("/batch", { method: "POST", body: JSON.stringify({ operations }) });
    }
  };
}

export async function runTransaction(_db, callback, options) {
  if (!(await useNeon())) {
    return fbRunTransaction(db, transaction => callback({
      async get(reference) { return transaction.get(nativeRef(reference)); },
      set(reference, data, setOptions) { transaction.set(nativeRef(reference), nativeValue(data), setOptions); return this; },
      update(reference, data) { transaction.update(nativeRef(reference), nativeValue(data)); return this; },
      delete(reference) { transaction.delete(nativeRef(reference)); return this; }
    }), options);
  }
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
  let stopped = false, busy = false, timer, nativeUnsubscribe;
  let previous = "";
  const startFallback = () => {
    if (stopped || nativeUnsubscribe) return;
    const native = nativeRef(reference);
    nativeUnsubscribe = typeof nextOrOptions === "function"
      ? fbOnSnapshot(native, observer.next, observer.error)
      : fbOnSnapshot(native, nextOrOptions || {}, observer.next, observer.error);
  };
  const poll = async () => {
    if (stopped || busy || !(await useNeon())) return;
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
  void useNeon().then(enabled => { if (enabled) void poll(); else startFallback(); });
  timer = setInterval(poll, 10000);
  return () => { stopped = true; clearInterval(timer); nativeUnsubscribe?.(); };
}
