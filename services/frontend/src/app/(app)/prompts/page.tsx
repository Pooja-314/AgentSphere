'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader, Textarea, statusTone } from '@/components/ui/primitives';

export default function PromptsPage() {
  const qc = useQueryClient();
  const { data: prompts = [] } = useQuery({
    queryKey: ['prompts'],
    queryFn: () => apiRequest<any[]>('/prompts'),
  });

  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [changeDescription, setChangeDescription] = useState('Initial governed prompt');
  const [draftByPrompt, setDraftByPrompt] = useState<Record<string, string>>({});
  const [compareResult, setCompareResult] = useState<any>(null);
  const [message, setMessage] = useState('');

  const createPrompt = useMutation({
    mutationFn: () =>
      apiRequest('/prompts', {
        method: 'POST',
        body: JSON.stringify({ name, content, changeDescription }),
      }),
    onSuccess: () => {
      setName('');
      setContent('');
      setMessage('Prompt created with immutable v1 draft.');
      qc.invalidateQueries({ queryKey: ['prompts'] });
    },
    onError: (e: Error) => setMessage(e.message),
  });

  const addVersion = useMutation({
    mutationFn: ({ promptId, nextContent }: { promptId: string; nextContent: string }) =>
      apiRequest(`/prompts/${promptId}/versions`, {
        method: 'POST',
        body: JSON.stringify({
          content: nextContent,
          changeDescription: 'Updated prompt draft from UI',
        }),
      }),
    onSuccess: () => {
      setMessage('New draft version created.');
      qc.invalidateQueries({ queryKey: ['prompts'] });
    },
  });

  const publishVersion = useMutation({
    mutationFn: ({ promptId, versionId }: { promptId: string; versionId: string }) =>
      apiRequest(`/prompts/${promptId}/versions/${versionId}/publish`, { method: 'POST' }),
    onSuccess: () => {
      setMessage('Prompt version approved & published (immutable).');
      qc.invalidateQueries({ queryKey: ['prompts'] });
    },
  });

  const rollbackVersion = useMutation({
    mutationFn: ({ promptId, targetVersionNumber }: { promptId: string; targetVersionNumber: number }) =>
      apiRequest(`/prompts/${promptId}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ targetVersionNumber }),
      }),
    onSuccess: () => {
      setMessage('Prompt rolled back cleanly with new release version.');
      qc.invalidateQueries({ queryKey: ['prompts'] });
    },
  });

  const compareVersions = useMutation({
    mutationFn: ({ promptId, from, to }: { promptId: string; from: number; to: number }) =>
      apiRequest<any>(`/prompts/${promptId}/compare?from=${from}&to=${to}`),
    onSuccess: (data) => setCompareResult(data),
    onError: (e: Error) => setMessage(e.message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Prompt Governance & Version History"
        subtitle="Immutable published prompt versions, draft workflows, release IDs, and one-click rollback."
      />
      {message && (
        <div className="rounded-lg bg-indigo-50 px-4 py-2 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          {message}
        </div>
      )}

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Create New Governed Prompt</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createPrompt.mutate();
          }}
          className="grid gap-3 md:grid-cols-2"
        >
          <Input
            label="Prompt Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Compliance Review System Prompt"
          />
          <Input
            label="Change Description"
            required
            value={changeDescription}
            onChange={(e) => setChangeDescription(e.target.value)}
          />
          <div className="md:col-span-2">
            <Textarea
              label="Prompt Content"
              rows={3}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="You are a compliance assistant. Cite verified sources..."
            />
          </div>
          <div>
            <Button type="submit" disabled={createPrompt.isPending}>
              Create Prompt v1
            </Button>
          </div>
        </form>
      </Card>

      <div className="space-y-4">
        {prompts.map((p) => (
          <Card key={p.id} className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold">{p.name}</h3>
                <p className="text-xs text-slate-500">{p.description}</p>
              </div>
              {(p.versions || []).length >= 2 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    compareVersions.mutate({
                      promptId: p.id,
                      from: p.versions[p.versions.length - 1].versionNumber,
                      to: p.versions[0].versionNumber,
                    })
                  }
                >
                  Compare v{p.versions[p.versions.length - 1].versionNumber} vs v{p.versions[0].versionNumber}
                </Button>
              )}
            </div>
            {compareResult && compareResult.promptId === p.id && (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs dark:border-indigo-900 dark:bg-indigo-950/40">
                <div className="font-semibold">
                  Version Comparison (v{compareResult.from.versionNumber} → v{compareResult.to.versionNumber}) ·
                  Changed: {compareResult.changed ? 'Yes' : 'No'} · Char Delta: {compareResult.charDelta > 0 ? `+${compareResult.charDelta}` : compareResult.charDelta}
                </div>
              </div>
            )}
            <div className="space-y-2">
              {(p.versions || []).map((v: any) => (
                <div
                  key={v.id}
                  className="rounded-lg border border-slate-200 p-3 dark:border-slate-800 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold">v{v.versionNumber}</span>
                      <Badge tone={statusTone(v.status)}>{v.status}</Badge>
                      {v.releaseId && <Badge tone="indigo">{v.releaseId}</Badge>}
                      <span className="text-xs text-slate-500">{v.changeDescription}</span>
                    </div>
                    <div className="flex gap-2">
                      {v.status === 'DRAFT' && (
                        <Button
                          size="sm"
                          onClick={() =>
                            publishVersion.mutate({ promptId: p.id, versionId: v.id })
                          }
                        >
                          Approve &amp; Publish
                        </Button>
                      )}
                      {v.status === 'ARCHIVED' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            rollbackVersion.mutate({
                              promptId: p.id,
                              targetVersionNumber: v.versionNumber,
                            })
                          }
                        >
                          Rollback to v{v.versionNumber}
                        </Button>
                      )}
                    </div>
                  </div>
                  <pre className="whitespace-pre-wrap rounded bg-slate-50 p-2.5 text-xs text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                    {v.content}
                  </pre>
                </div>
              ))}
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <input
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                placeholder="Draft new prompt version content..."
                value={draftByPrompt[p.id] || ''}
                onChange={(e) =>
                  setDraftByPrompt((prev) => ({ ...prev, [p.id]: e.target.value }))
                }
              />
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const txt = draftByPrompt[p.id];
                  if (txt) addVersion.mutate({ promptId: p.id, nextContent: txt });
                }}
              >
                Add Draft Version
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
