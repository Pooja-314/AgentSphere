'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader, Textarea, statusTone } from '@/components/ui/primitives';

export default function KnowledgePage() {
  const qc = useQueryClient();
  const { data: sources = [] } = useQuery({
    queryKey: ['knowledge-sources'],
    queryFn: () => apiRequest<any[]>('/knowledge/sources'),
  });
  const { data: docs = [] } = useQuery({
    queryKey: ['knowledge-docs'],
    queryFn: () => apiRequest<any[]>('/knowledge/documents'),
  });

  const [sourceId, setSourceId] = useState('');
  const [filename, setFilename] = useState('security_guideline.md');
  const [content, setContent] = useState(
    '# Security Guideline\nAll production deployments require peer review and automated prompt regression evaluation.'
  );
  const [query, setQuery] = useState('Priority 1 SLA refund approval');
  const [ragResult, setRagResult] = useState<any>(null);
  const [feedback, setFeedback] = useState('');

  const activeSourceId = sourceId || sources[0]?.id || '';

  const uploadDoc = useMutation({
    mutationFn: () =>
      apiRequest('/knowledge/documents', {
        method: 'POST',
        body: JSON.stringify({
          knowledgeSourceId: activeSourceId,
          filename,
          mimeType: filename.endsWith('.md') ? 'text/markdown' : 'text/plain',
          content,
        }),
      }),
    onSuccess: () => {
      setFeedback('Document validated, chunked, and indexed into tenant vector store.');
      qc.invalidateQueries({ queryKey: ['knowledge-docs'] });
      qc.invalidateQueries({ queryKey: ['knowledge-sources'] });
    },
    onError: (e: Error) => setFeedback(e.message),
  });

  const reindexDoc = useMutation({
    mutationFn: (id: string) => apiRequest(`/knowledge/documents/${id}/reindex`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Document re-indexed idempotently.');
      qc.invalidateQueries({ queryKey: ['knowledge-docs'] });
    },
  });

  const deleteDoc = useMutation({
    mutationFn: (id: string) => apiRequest(`/knowledge/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setFeedback('Document and associated vectors deleted.');
      qc.invalidateQueries({ queryKey: ['knowledge-docs'] });
    },
  });

  const testRag = useMutation({
    mutationFn: () =>
      apiRequest('/knowledge/retrieve', {
        method: 'POST',
        body: JSON.stringify({ query, topK: 5 }),
      }),
    onSuccess: (data) => setRagResult(data),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Management & RAG Tester"
        subtitle="Upload organization documents, inspect ingestion status, re-index, and test tenant-isolated retrieval with citations."
      />

      {feedback && (
        <div className="rounded-lg bg-indigo-50 px-4 py-2 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          {feedback}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Document Ingestion */}
        <Card className="space-y-4">
          <h2 className="text-base font-semibold">Ingest Document</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              uploadDoc.mutate();
            }}
            className="space-y-3"
          >
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Knowledge Source
              </span>
              <select
                value={activeSourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.documentCount} docs)
                  </option>
                ))}
              </select>
            </label>
            <Input
              label="Filename (.md, .txt, .pdf, .docx)"
              required
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
            />
            <Textarea
              label="Document Content"
              rows={4}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <Button type="submit" disabled={uploadDoc.isPending || !activeSourceId}>
              {uploadDoc.isPending ? 'Ingesting...' : 'Upload & Index Document'}
            </Button>
          </form>
        </Card>

        {/* RAG Retrieval Tester */}
        <Card className="space-y-4">
          <h2 className="text-base font-semibold">Knowledge Retrieval Tester</h2>
          <div className="flex gap-2">
            <input
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Enter a retrieval query..."
            />
            <Button onClick={() => testRag.mutate()} disabled={testRag.isPending}>
              Search
            </Button>
          </div>
          {ragResult && (
            <div className="space-y-2">
              <div className="text-xs text-slate-500">
                Returned {ragResult.results?.length || 0} tenant-scoped chunks in{' '}
                {ragResult.trace?.latencyMs}ms
              </div>
              {(ragResult.results || []).map((r: any, idx: number) => (
                <div
                  key={r.chunk_id}
                  className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                >
                  <div className="mb-1 flex items-center justify-between font-medium">
                    <span>
                      [{idx + 1}] {r.filename} (chunk #{r.chunk_index})
                    </span>
                    <Badge tone="indigo">score: {r.score}</Badge>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{r.content}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Indexed Documents Table */}
      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Indexed Documents ({docs.length})</h2>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {docs.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div>
                <div className="font-medium">{d.filename}</div>
                <div className="text-xs text-slate-500">
                  {d.mimeType} · {d.sizeBytes} bytes · {d.chunkCount} chunks · hash{' '}
                  <code>{String(d.contentHash).slice(0, 10)}</code>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={statusTone(d.ingestionStatus)}>{d.ingestionStatus}</Badge>
                <Button size="sm" variant="secondary" onClick={() => reindexDoc.mutate(d.id)}>
                  Re-index
                </Button>
                <Button size="sm" variant="danger" onClick={() => deleteDoc.mutate(d.id)}>
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
