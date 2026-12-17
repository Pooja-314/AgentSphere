'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Card, PageHeader, statusTone } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth';

export default function AdminHealthPage() {
  const { user } = useAuth();
  const { data: ready } = useQuery({
    queryKey: ['system-ready'],
    queryFn: () => apiRequest<any>('/ready', { skipAuth: true }),
  });
  const { data: overview, error: adminError } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => apiRequest<any>('/admin/overview'),
    enabled: Boolean(user?.isPlatformAdmin),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Health & Platform Administration"
        subtitle="Service readiness probes and metadata-only platform administration (tenant content strictly isolated)."
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <div className="text-xs text-slate-500">Database Layer</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="font-semibold">{ready?.dependencies?.database?.backend || 'checking...'}</span>
            <Badge tone={statusTone(ready?.dependencies?.database?.status || 'ok')}>
              {ready?.dependencies?.database?.status || 'ok'}
            </Badge>
          </div>
        </Card>
        <Card>
          <div className="text-xs text-slate-500">Redis / BullMQ</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="font-semibold">Queue Broker</span>
            <Badge tone="indigo">{ready?.dependencies?.redis?.status || 'checking...'}</Badge>
          </div>
        </Card>
        <Card>
          <div className="text-xs text-slate-500">FastAPI Inference Gateway</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="font-semibold">AI &amp; RAG Engine</span>
            <Badge tone="green">{ready?.dependencies?.inferenceGateway?.status || 'ok'}</Badge>
          </div>
        </Card>
      </div>

      {user?.isPlatformAdmin && overview ? (
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold">
            Platform Tenants ({overview.totals?.organizations}) — Metadata Only
          </h2>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
            {(overview.tenants || []).map((t: any) => (
              <div key={t.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-medium">{t.name}</div>
                  <div className="text-xs text-slate-500">
                    {t.memberCount} members · {t.agentCount} agents · {t.executionCount} executions
                  </div>
                </div>
                <Badge tone="indigo">{t.subscription?.plan}</Badge>
              </div>
            ))}
          </div>
        </Card>
      ) : (
        <Card>
          <p className="text-sm text-slate-500">
            {adminError
              ? (adminError as Error).message
              : 'Sign in as Platform Administrator (admin@agentsphere.demo) to view cross-tenant operational metadata.'}
          </p>
        </Card>
      )}
    </div>
  );
}
