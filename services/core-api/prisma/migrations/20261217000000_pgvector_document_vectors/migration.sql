-- pgvector-backed tenant vector store (replaces Qdrant).
-- Run as the migration/owner role (neondb_owner via DIRECT_URL). Idempotent.

CREATE EXTENSION IF NOT EXISTS vector;

-- Embedding dimension 384 = EMBEDDING_DIM in services/inference-gateway/app/documents/embeddings.py
-- (all-MiniLM-L6-v2 / deterministic 384-dim embedder). Change both together.
CREATE TABLE IF NOT EXISTS "document_vectors" (
    "id" TEXT NOT NULL,
    "organization_id" UUID NOT NULL,
    "knowledge_source_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "filename" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "embedding" vector(384) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_vectors_pkey" PRIMARY KEY ("organization_id", "id"),
    CONSTRAINT "document_vectors_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "document_vectors_organization_id_document_id_idx"
    ON "document_vectors"("organization_id", "document_id");
CREATE INDEX IF NOT EXISTS "document_vectors_organization_id_knowledge_source_id_idx"
    ON "document_vectors"("organization_id", "knowledge_source_id");
CREATE INDEX IF NOT EXISTS "document_vectors_embedding_hnsw_idx"
    ON "document_vectors" USING hnsw ("embedding" vector_cosine_ops);

ALTER TABLE "document_vectors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_vectors" FORCE ROW LEVEL SECURITY;

-- Same policy pair as prisma/rls_neon.sql: strict tenant policy for the runtime role,
-- full access only for the owner/migration role. No bypass clause.
DO $$
BEGIN
  DROP POLICY IF EXISTS owner_admin_policy ON document_vectors;
  EXECUTE format(
    'CREATE POLICY owner_admin_policy ON document_vectors FOR ALL TO %I USING (true) WITH CHECK (true)',
    current_user
  );

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'agentsphere_app') THEN
    DROP POLICY IF EXISTS tenant_isolation_policy ON document_vectors;
    CREATE POLICY tenant_isolation_policy ON document_vectors
      FOR ALL
      TO agentsphere_app
      USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
      WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
    GRANT SELECT, INSERT, UPDATE, DELETE ON document_vectors TO agentsphere_app;
  ELSE
    RAISE WARNING 'Role agentsphere_app not found: document_vectors is RLS-forced with no tenant policy (deny-all) until prisma/rls_neon.sql is applied.';
  END IF;
END $$;
