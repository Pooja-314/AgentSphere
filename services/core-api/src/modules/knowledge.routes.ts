import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { sha256 } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { ok } from '../lib/response';
import { authenticate, requireApiKeyScope, requireRoles, requireTenant } from '../middleware/auth';
import { searchTenantKnowledgeLocal } from '../orchestration/toolExecutor';
import { enqueueIdempotentJob } from '../queues/workerQueue';
import { store } from '../store/dataStore';
import { pgRepo } from '../store/postgresPersistence';

export const knowledgeRouter = Router();
knowledgeRouter.use(authenticate, requireTenant);

const ALLOWED_EXTS = ['.pdf', '.docx', '.txt', '.md'];

function chunkContent(text: string, chunkSize: number, chunkOverlap: number): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const overlap = Math.min(chunkOverlap, Math.floor(chunkSize / 2));
  const chunks: string[] = [];
  let pos = 0;
  while (pos < clean.length) {
    const end = Math.min(pos + chunkSize, clean.length);
    const slice = clean.slice(pos, end).trim();
    if (slice) chunks.push(slice);
    if (end >= clean.length) break;
    pos = Math.max(pos + 1, end - overlap);
  }
  return chunks;
}

function indexDocumentChunks(docId: string, orgId: string) {
  const doc = store.documents.get(docId);
  if (!doc || doc.organizationId !== orgId) return;
  const source = store.knowledgeSources.get(doc.knowledgeSourceId);
  const chunkSize = source?.chunkSize || 500;
  const chunkOverlap = source?.chunkOverlap || 80;

  // Idempotent re-index: remove existing chunks for this document
  for (const [cid, chunk] of store.documentChunks.entries()) {
    if (chunk.organizationId === orgId && chunk.documentId === docId) {
      store.documentChunks.delete(cid);
    }
  }

  const slices = chunkContent(doc.rawContent, chunkSize, chunkOverlap);
  const now = new Date().toISOString();
  slices.forEach((content, index) => {
    const cid = uuidv4();
    store.documentChunks.set(cid, {
      id: cid,
      organizationId: orgId,
      documentId: doc.id,
      knowledgeSourceId: doc.knowledgeSourceId,
      filename: doc.filename,
      chunkIndex: index,
      content,
      tokenEstimate: Math.max(1, Math.round(content.split(/\s+/).length * 1.33)),
      vectorId: cid,
      metadata: { filename: doc.filename, contentHash: doc.contentHash },
      createdAt: now,
    });
  });

  doc.chunkCount = slices.length;
  doc.ingestionStatus = 'INDEXED';
  doc.errorMessage = undefined;
  doc.updatedAt = now;
}

knowledgeRouter.get('/sources', (req, res) => {
  const orgId = req.auth!.organizationId!;
  const sources = Array.from(store.knowledgeSources.values())
    .filter((s) => s.organizationId === orgId && !s.deletedAt)
    .map((s) => {
      const docs = Array.from(store.documents.values()).filter(
        (d) => d.organizationId === orgId && d.knowledgeSourceId === s.id && !d.deletedAt
      );
      return { ...s, documentCount: docs.length };
    });
  return ok(res, sources);
});

knowledgeRouter.post(
  '/sources',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    try {
      const body = z
        .object({
          name: z.string().min(2).max(120),
          description: z.string().max(500).default(''),
          chunkSize: z.number().int().min(100).max(4000).default(500),
          chunkOverlap: z.number().int().min(0).max(1000).default(80),
        })
        .parse(req.body);
      const now = new Date().toISOString();
      const source = {
        id: uuidv4(),
        organizationId: req.auth!.organizationId!,
        ...body,
        createdAt: now,
        updatedAt: now,
      };
      store.knowledgeSources.set(source.id, source);
      void pgRepo.upsertKnowledgeSource(source);
      return ok(res, source, 201);
    } catch (err) {
      return next(err);
    }
  }
);

knowledgeRouter.get('/documents', (req, res) => {
  const orgId = req.auth!.organizationId!;
  let docs = Array.from(store.documents.values()).filter(
    (d) => d.organizationId === orgId && !d.deletedAt
  );
  if (req.query.knowledgeSourceId) {
    docs = docs.filter((d) => d.knowledgeSourceId === req.query.knowledgeSourceId);
  }
  return ok(
    res,
    docs.map(({ rawContent: _raw, ...rest }) => rest)
  );
});

knowledgeRouter.post(
  '/documents',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          knowledgeSourceId: z.string().uuid(),
          filename: z.string().min(1).max(255),
          mimeType: z.string().min(3).max(120),
          content: z.string().min(1).max(2_000_000),
          metadata: z.record(z.unknown()).optional().default({}),
        })
        .parse(req.body);

      const orgId = req.auth!.organizationId!;
      const source = store.knowledgeSources.get(body.knowledgeSourceId);
      if (!source || source.organizationId !== orgId || source.deletedAt) {
        throw Errors.notFound('Knowledge source');
      }

      const lowerName = body.filename.toLowerCase();
      if (!ALLOWED_EXTS.some((ext) => lowerName.endsWith(ext))) {
        throw Errors.badRequest(
          `Unsupported file type. Allowed extensions: ${ALLOWED_EXTS.join(', ')}`,
          undefined,
          'UNSUPPORTED_FILE_TYPE'
        );
      }

      const contentHash = sha256(body.content);
      const duplicate = Array.from(store.documents.values()).find(
        (d) =>
          d.organizationId === orgId &&
          d.knowledgeSourceId === body.knowledgeSourceId &&
          d.contentHash === contentHash &&
          !d.deletedAt
      );
      if (duplicate) {
        return ok(res, { ...duplicate, duplicateDetected: true }, 200);
      }

      const now = new Date().toISOString();
      const docId = uuidv4();
      const sizeBytes = Buffer.byteLength(body.content, 'utf8');
      const doc = {
        id: docId,
        organizationId: orgId,
        knowledgeSourceId: body.knowledgeSourceId,
        filename: body.filename,
        mimeType: body.mimeType,
        sizeBytes,
        contentHash,
        rawContent: body.content,
        ingestionStatus: 'UPLOADED' as const,
        chunkCount: 0,
        metadata: body.metadata,
        createdAt: now,
        updatedAt: now,
      };
      store.documents.set(docId, doc);

      const jobId = uuidv4();
      store.ingestionJobs.set(jobId, {
        id: jobId,
        organizationId: orgId,
        documentId: docId,
        idempotencyKey: `${orgId}:${docId}:${contentHash.slice(0, 12)}`,
        status: 'INDEXED',
        attempts: 1,
        maxAttempts: 3,
        startedAt: now,
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      });

      await enqueueIdempotentJob('ingestion', `ingest:${orgId}:${docId}`, {
        tenantId: orgId,
        documentId: docId,
      });
      indexDocumentChunks(docId, orgId);
      const indexedDoc = store.documents.get(docId)!;
      const indexedChunks = Array.from(store.documentChunks.values()).filter(
        (c) => c.documentId === docId
      );
      await pgRepo.upsertDocument(indexedDoc);
      await pgRepo.replaceDocumentChunks(orgId, docId, indexedChunks);

      // Update storage quota
      const quota = store.usageQuotas.get(orgId);
      if (quota) {
        quota.usedStorageMb = Number((quota.usedStorageMb + sizeBytes / (1024 * 1024)).toFixed(4));
      }

      const { rawContent: _raw, ...safeDoc } = store.documents.get(docId)!;
      return ok(res, safeDoc, 201);
    } catch (err) {
      return next(err);
    }
  }
);

knowledgeRouter.post(
  '/documents/:id/reindex',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    const doc = store.documents.get(String(req.params.id));
    if (!doc || doc.organizationId !== req.auth!.organizationId || doc.deletedAt) {
      return next(Errors.notFound('Document'));
    }
    indexDocumentChunks(doc.id, req.auth!.organizationId!);
    const { rawContent: _raw, ...safeDoc } = doc;
    return ok(res, { ...safeDoc, reindexed: true });
  }
);

knowledgeRouter.delete(
  '/documents/:id',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    const doc = store.documents.get(String(req.params.id));
    if (!doc || doc.organizationId !== req.auth!.organizationId || doc.deletedAt) {
      return next(Errors.notFound('Document'));
    }
    doc.deletedAt = new Date().toISOString();
    let deletedChunks = 0;
    for (const [cid, chunk] of store.documentChunks.entries()) {
      if (chunk.organizationId === req.auth!.organizationId && chunk.documentId === doc.id) {
        store.documentChunks.delete(cid);
        deletedChunks += 1;
      }
    }
    return ok(res, { deleted: true, documentId: doc.id, deletedChunks });
  }
);

knowledgeRouter.post(
  '/retrieve',
  requireApiKeyScope('knowledge:read'),
  (req, res, next) => {
    try {
      const body = z
        .object({
          query: z.string().min(1).max(2000),
          knowledgeSourceIds: z.array(z.string()).optional(),
          topK: z.number().int().min(1).max(20).default(5),
        })
        .parse(req.body);

      const orgId = req.auth!.organizationId!;

      // Validate that any explicitly requested knowledgeSourceIds belong to this tenant!
      if (body.knowledgeSourceIds && body.knowledgeSourceIds.length > 0) {
        for (const ksId of body.knowledgeSourceIds) {
          const ks = store.knowledgeSources.get(ksId);
          if (!ks || ks.organizationId !== orgId) {
            store.recordAudit({
              organizationId: orgId,
              actorUserId: req.auth!.userId,
              action: 'CROSS_TENANT_RETRIEVAL_BLOCKED',
              resourceType: 'KnowledgeSource',
              resourceId: ksId,
              outcome: 'DENIED',
              correlationId: res.locals.requestId,
              metadata: { requestedKnowledgeSourceId: ksId },
            });
            throw Errors.tenantViolation(
              'Requested knowledge source does not belong to your organization.'
            );
          }
        }
      }

      const start = Date.now();
      const results = searchTenantKnowledgeLocal(
        orgId,
        body.query,
        body.knowledgeSourceIds,
        body.topK
      );

      const citations = results.map((r, idx) => ({
        index: idx + 1,
        documentId: r.document_id,
        filename: r.filename,
        chunkIndex: r.chunk_index,
        score: r.score,
      }));

      return ok(res, {
        tenantId: orgId,
        query: body.query,
        results,
        citations,
        trace: {
          returnedCount: results.length,
          latencyMs: Math.max(1, Date.now() - start),
          tenantFilterApplied: true,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);
