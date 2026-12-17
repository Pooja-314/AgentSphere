'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader, Textarea, statusTone } from '@/components/ui/primitives';

export default function AgentsPage() {
  const qc = useQueryClient();
  const { data: agents = [] } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiRequest<any[]>('/agents'),
  });
  const { data: tools = [] } = useQuery({
    queryKey: ['tools'],
    queryFn: () => apiRequest<any[]>('/tools'),
  });
  const { data: sources = [] } = useQuery({
    queryKey: ['knowledge-sources'],
    queryFn: () => apiRequest<any[]>('/knowledge/sources'),
  });

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [systemInstructions, setSystemInstructions] = useState(
    'You are a governed enterprise AI agent. Ground responses in organization knowledge and enforce approval policies.'
  );
  const [modelProvider, setModelProvider] = useState<'mock' | 'gemini'>('mock');
  const [maxSteps, setMaxSteps] = useState(6);
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [feedback, setFeedback] = useState('');

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/agents', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          systemInstructions,
          modelProvider,
          modelIdentifier: modelProvider === 'mock' ? 'agentsphere-mock-v1' : 'gemini-2.0-flash',
          maxSteps: Number(maxSteps),
          authorizedToolIds: selectedTools,
          knowledgeSourceIds: selectedSources,
        }),
      }),
    onSuccess: () => {
      setName('');
      setDescription('');
      setFeedback('Agent created successfully.');
      qc.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err: Error) => setFeedback(err.message),
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/agents/${id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ changeNote: 'Published from Agent Builder UI' }),
      }),
    onSuccess: () => {
      setFeedback('Agent version published & activated.');
      qc.invalidateQueries({ queryKey: ['agents'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/agents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setFeedback('Agent archived & soft-deleted.');
      qc.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err: Error) => setFeedback(err.message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents & Agent Builder"
        subtitle="Configure AI agents with versioned prompts, allowlisted tools, knowledge sources, and bounded execution limits."
      />

      {feedback && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-200">
          {feedback}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Agent Builder Form */}
        <Card className="lg:col-span-2 space-y-4">
          <h2 className="text-base font-semibold">Create New Agent</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="space-y-3"
          >
            <Input
              label="Agent Name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Incident Triage Assistant"
            />
            <Input
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Handles SRE triage with runbook RAG"
            />
            <Textarea
              label="System Instructions"
              rows={4}
              required
              value={systemInstructions}
              onChange={(e) => setSystemInstructions(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Model Provider
                </span>
                <select
                  value={modelProvider}
                  onChange={(e) => setModelProvider(e.target.value as 'mock' | 'gemini')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="mock">Offline Mock (Zero Cost)</option>
                  <option value="gemini">Google Gemini (Fallback to Mock)</option>
                </select>
              </label>
              <Input
                label="Max Steps"
                type="number"
                min={1}
                max={20}
                value={maxSteps}
                onChange={(e) => setMaxSteps(Number(e.target.value))}
              />
            </div>

            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Authorized Tools
              </div>
              <div className="flex flex-wrap gap-2">
                {tools.map((t) => {
                  const active = selectedTools.includes(t.id);
                  return (
                    <button
                      type="button"
                      key={t.id}
                      onClick={() =>
                        setSelectedTools((prev) =>
                          active ? prev.filter((id) => id !== t.id) : [...prev, t.id]
                        )
                      }
                      className={`rounded-md border px-2 py-1 text-xs ${
                        active
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                          : 'border-slate-300 text-slate-600 dark:border-slate-700'
                      }`}
                    >
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Attached Knowledge Sources
              </div>
              <div className="flex flex-wrap gap-2">
                {sources.map((s) => {
                  const active = selectedSources.includes(s.id);
                  return (
                    <button
                      type="button"
                      key={s.id}
                      onClick={() =>
                        setSelectedSources((prev) =>
                          active ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                        )
                      }
                      className={`rounded-md border px-2 py-1 text-xs ${
                        active
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'border-slate-300 text-slate-600 dark:border-slate-700'
                      }`}
                    >
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <Button type="submit" className="w-full" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Create Agent'}
            </Button>
          </form>
        </Card>

        {/* Agent List */}
        <div className="lg:col-span-3 space-y-3">
          {agents.map((agent) => (
            <Card key={agent.id} className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-slate-900 dark:text-white">{agent.name}</h3>
                    <Badge tone={statusTone(agent.status)}>{agent.status}</Badge>
                    <Badge tone="slate">v{agent.currentVersion}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{agent.description}</p>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => publishMutation.mutate(agent.id)}
                  >
                    Publish Version
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => deleteMutation.mutate(agent.id)}
                  >
                    Archive
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-500">
                <span>Provider: {agent.modelProvider} ({agent.modelIdentifier})</span>
                <span>Max Steps: {agent.maxSteps}</span>
                <span>Tools: {agent.authorizedToolIds?.length || 0}</span>
                <span>Knowledge: {agent.knowledgeSourceIds?.length || 0}</span>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
