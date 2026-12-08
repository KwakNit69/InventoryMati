CREATE TABLE IF NOT EXISTS firestore_documents (
  collection_name text NOT NULL,
  document_id text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_name, document_id)
);

CREATE INDEX IF NOT EXISTS firestore_documents_collection_updated_idx
  ON firestore_documents (collection_name, updated_at DESC);

CREATE INDEX IF NOT EXISTS firestore_documents_data_gin_idx
  ON firestore_documents USING gin (data jsonb_path_ops);

CREATE TABLE IF NOT EXISTS migration_state (
  migration_name text PRIMARY KEY,
  completed_at timestamptz NOT NULL DEFAULT now(),
  document_count bigint NOT NULL DEFAULT 0
);
