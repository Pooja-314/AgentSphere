'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader } from '@/components/ui/primitives';

export default function ApiKeysPage() {
  const qc = useQueryClient();
  const { data: keys = [] } = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => apiRequest<any[]>('/api-keys'),
  });
  const [name, setName] = useState('');
  const [createdKey, setCreatedKey] = useState('');

  const createKey = useMutation({
    mutationFn: () =>
      apiRequest<any>('/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name, scopes: ['executions:run', 'knowledge:read'] }),
      }),
    onSuccess: (res) => {
      setName('');
      setCreatedKey(res.plainTextKey);
      qc.invalidateQueries({ queryKey: ['api-keys'] });
    },
  });

  const revokeKey = useMutation({
    mutationFn: (id: string) => apiRequest(`/api-keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['api-keys'] }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Scoped API Keys"
        subtitle="Issue tenant-bound, least-privilege API keys for CI/CD and external integrations."
      />

      <Card className="space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createKey.mutate();
          }}
          className="flex gap-3"
        >
          <div className="flex-1">
            <Input
              label="Key Label"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Production Automation Runner"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={createKey.isPending}>
              Generate API Key
            </Button>
          </div>
        </form>
        {createdKey && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <strong>Copy this key now (shown once):</strong> <code>{createdKey}</code>
          </div>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Issued Keys</h2>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
          {keys.length === 0 ? (
            <p className="text-slate-500">No API keys created yet.</p>
          ) : (
            keys.map((k) => (
              <div key={k.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-medium">
                    {k.name} <code className="text-xs text-slate-500">{k.keyPrefix}...</code>
                  </div>
                  <div className="text-xs text-slate-500">
                    Scopes: {(k.scopes || []).join(', ')}
                  </div>
                </div>
                {k.revokedAt ? (
                  <Badge tone="red">Revoked</Badge>
                ) : (
                  <Button size="sm" variant="danger" onClick={() => revokeKey.mutate(k.id)}>
                    Revoke
                  </Button>
                )}
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
