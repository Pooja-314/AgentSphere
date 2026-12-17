'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader } from '@/components/ui/primitives';

export default function WorkflowsPage() {
  const qc = useQueryClient();
  const { data: workflows = [] } = useQuery({
    queryKey: ['workflows'],
    queryFn: () => apiRequest<any[]>('/workflows'),
  });

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [runInput, setRunInput] = useState('Escalate critical P1 incident for Northstar Logistics');
  const [runResult, setRunResult] = useState<any>(null);

  const createWf = useMutation({
    mutationFn: () =>
      apiRequest('/workflows', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          steps: [
            { stepKey: 'retrieve_context', stepType: 'knowledge_retrieval', name: 'Retrieve Knowledge', dependsOn: [], orderIndex: 0 },
            { stepKey: 'approve_gate', stepType: 'approval', name: 'Human Approval Gate', dependsOn: ['retrieve_context'], conditionExpr: 'risk == "HIGH"', orderIndex: 1 },
            { stepKey: 'run_agent', stepType: 'agent', name: 'Synthesize Output', dependsOn: ['approve_gate'], orderIndex: 2 },
          ],
        }),
      }),
    onSuccess: () => {
      setName('');
      setDescription('');
      qc.invalidateQueries({ queryKey: ['workflows'] });
    },
  });

  const executeWf = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/workflows/${id}/execute`, {
        method: 'POST',
        body: JSON.stringify({ input: runInput }),
      }),
    onSuccess: (data) => setRunResult(data),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflow Builder"
        subtitle="Compose multi-step agent, retrieval, tool, and human-approval pipelines with explicit step dependencies."
      />

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Create Structured Workflow</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createWf.mutate();
          }}
          className="grid gap-3 md:grid-cols-3"
        >
          <Input
            label="Workflow Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Refund Verification Pipeline"
          />
          <Input
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="RAG + Approval + Agent execution"
          />
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={createWf.isPending}>
              Save Workflow v1
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-2">
        <Input
          label="Workflow Test Input"
          value={runInput}
          onChange={(e) => setRunInput(e.target.value)}
        />
        {runResult && (
          <div className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            Started execution <code>{runResult.execution?.id}</code> — Status:{' '}
            <strong>{runResult.execution?.status}</strong>
          </div>
        )}
      </Card>

      <div className="space-y-4">
        {workflows.map((wf) => (
          <Card key={wf.id} className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold">{wf.name}</h3>
                  <Badge tone="indigo">v{wf.currentVersion}</Badge>
                </div>
                <p className="text-xs text-slate-500">{wf.description}</p>
              </div>
              <Button size="sm" onClick={() => executeWf.mutate(wf.id)}>
                Execute Workflow
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(wf.steps || []).map((step: any, i: number) => (
                <React.Fragment key={step.id || step.stepKey}>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950">
                    <div className="font-semibold">{step.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {step.stepType}
                      {step.conditionExpr ? ` · if ${step.conditionExpr}` : ''}
                    </div>
                  </div>
                  {i < wf.steps.length - 1 && <span className="text-slate-400">→</span>}
                </React.Fragment>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
