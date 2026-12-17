'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Card, PageHeader, statusTone } from '@/components/ui/primitives';

export default function AuditLogsPage() {
  const { data: logs = [], error } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiRequest<any[]>('/audit-logs?pageSize=50'),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security & Governance Audit Logs"
        subtitle="Immutable record of authentication, RBAC denials, tenant isolation blocks, approvals, and configuration changes."
      />

      {error ? (
        <Card>
          <p className="text-sm text-rose-600">{(error as Error).message}</p>
        </Card>
      ) : (
        <Card>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {logs.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-mono font-semibold">{log.action}</span>{' '}
                  <span className="text-slate-500">
                    ({log.resourceType} {log.resourceId ? `#${String(log.resourceId).slice(0, 8)}` : ''})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={statusTone(log.outcome)}>{log.outcome}</Badge>
                  <span className="text-slate-400">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
