'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader, statusTone } from '@/components/ui/primitives';

export default function ToolsPage() {
  const qc = useQueryClient();
  const { data: tools = [] } = useQuery({
    queryKey: ['tools'],
    queryFn: () => apiRequest<any[]>('/tools'),
  });

  const [testSlug, setTestSlug] = useState('calculator');
  const [testArgs, setTestArgs] = useState('{"expression": "(45 + 55) * 2"}');
  const [testResult, setTestResult] = useState<string>('');

  const toggleTool = useMutation({
    mutationFn: ({ id, isEnabled }: { id: string; isEnabled: boolean }) =>
      apiRequest(`/tools/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isEnabled }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tools'] }),
  });

  const runTool = useMutation({
    mutationFn: () =>
      apiRequest('/tools/execute', {
        method: 'POST',
        body: JSON.stringify({
          toolSlug: testSlug,
          arguments: JSON.parse(testArgs || '{}'),
        }),
      }),
    onSuccess: (data) => setTestResult(JSON.stringify(data, null, 2)),
    onError: (err: Error) => setTestResult(`BLOCKED / ERROR: ${err.message}`),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tool Registry & Security Controls"
        subtitle="Allowlisted, schema-validated tools with server-side RBAC, SSRF protection, timeouts, and approval gates."
      />

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Interactive Tool Execution Sandbox</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Tool</span>
            <select
              value={testSlug}
              onChange={(e) => setTestSlug(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              {tools.map((t) => (
                <option key={t.id} value={t.slug}>
                  {t.name} ({t.slug})
                </option>
              ))}
            </select>
          </label>
          <Input
            label="Arguments (JSON)"
            value={testArgs}
            onChange={(e) => setTestArgs(e.target.value)}
          />
          <div className="flex items-end">
            <Button onClick={() => runTool.mutate()} className="w-full" disabled={runTool.isPending}>
              Execute Tool
            </Button>
          </div>
        </div>
        {testResult && (
          <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 text-xs text-emerald-300">
            {testResult}
          </pre>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {tools.map((t) => (
          <Card key={t.id} className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold">{t.name}</h3>
                  <Badge tone="slate">v{t.version}</Badge>
                  <Badge tone={t.requiresApproval ? 'amber' : 'green'}>
                    {t.requiresApproval ? 'Approval Required' : t.riskLevel}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-slate-500">{t.description}</p>
              </div>
              <Button
                size="sm"
                variant={t.isEnabled ? 'secondary' : 'primary'}
                onClick={() => toggleTool.mutate({ id: t.id, isEnabled: !t.isEnabled })}
              >
                {t.isEnabled ? 'Disable' : 'Enable'}
              </Button>
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-slate-500">
              <span>Slug: <code>{t.slug}</code></span>
              <span>Timeout: {t.timeoutMs}ms</span>
              <span>Idempotent: {t.isIdempotent ? 'Yes' : 'No'}</span>
              <Badge tone={statusTone(t.isEnabled ? 'ACTIVE' : 'FAILED')}>
                {t.isEnabled ? 'Enabled' : 'Disabled'}
              </Badge>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
