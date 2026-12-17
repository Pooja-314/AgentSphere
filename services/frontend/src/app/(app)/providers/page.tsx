'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader } from '@/components/ui/primitives';

export default function ProvidersPage() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiRequest<any>('/providers'),
  });
  const [geminiKey, setGeminiKey] = useState('');
  const [notice, setNotice] = useState('');

  const saveGemini = useMutation({
    mutationFn: () =>
      apiRequest('/providers/gemini', {
        method: 'PUT',
        body: JSON.stringify({
          defaultModel: 'gemini-2.0-flash',
          fallbackProvider: 'mock',
          timeoutMs: 15000,
          maxRetries: 2,
          isEnabled: true,
          ...(geminiKey ? { apiKey: geminiKey } : {}),
        }),
      }),
    onSuccess: () => {
      setGeminiKey('');
      setNotice('Gemini provider updated (API key encrypted at rest via AES-256-GCM).');
      qc.invalidateQueries({ queryKey: ['providers'] });
    },
    onError: (e: Error) => setNotice(e.message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Model Providers"
        subtitle="Configure offline deterministic mock provider and optional Gemini API integration with automatic fallback."
      />

      {notice && (
        <div className="rounded-lg bg-indigo-50 px-4 py-2 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          {notice}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {(data?.providers || []).map((p: any) => {
          const cfg = (data?.configurations || []).find((c: any) => c.providerCode === p.code);
          return (
            <Card key={p.code} className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{p.name}</h3>
                <Badge tone={p.isOfflineCapable ? 'green' : 'indigo'}>
                  {p.isOfflineCapable ? 'Offline Ready' : 'Optional External'}
                </Badge>
              </div>
              <div className="text-xs text-slate-500">
                Models: {(p.supportedModels || []).join(', ')}
              </div>
              <div className="text-xs text-slate-500">
                Default Model: <code>{cfg?.defaultModel || p.supportedModels?.[0]}</code> ·
                Fallback: <code>{cfg?.fallbackProvider || 'none'}</code>
              </div>
              {p.code === 'gemini' && (
                <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <Input
                    label="Optional Gemini API Key (Encrypted AES-256-GCM)"
                    type="password"
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    placeholder="Leave empty to use zero-cost offline mock"
                  />
                  <Button size="sm" onClick={() => saveGemini.mutate()}>
                    Save Gemini Configuration
                  </Button>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
