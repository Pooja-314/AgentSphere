'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Activity, Bot, CheckCircle2, Coins } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, PageHeader, statusTone } from '@/components/ui/primitives';

export default function DashboardPage() {
  const { data: usage } = useQuery({
    queryKey: ['usage-summary'],
    queryFn: () => apiRequest<any>('/usage/summary'),
  });
  const { data: agents = [] } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiRequest<any[]>('/agents'),
  });
  const { data: executions = [] } = useQuery({
    queryKey: ['executions'],
    queryFn: () => apiRequest<any[]>('/executions?pageSize=5'),
  });
  const { data: approvals = [] } = useQuery({
    queryKey: ['approvals-pending'],
    queryFn: () => apiRequest<any[]>('/approvals?status=PENDING'),
  });

  const quota = usage?.quota;
  const stats = usage?.stats;
  const execPct = quota
    ? Math.min(100, Math.round((quota.usedExecutionsToday / quota.dailyExecutionLimit) * 100))
    : 0;
  const tokenPct = quota
    ? Math.min(100, Math.round((quota.usedTokensMonth / quota.monthlyTokenLimit) * 100))
    : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organization Dashboard"
        subtitle="Real-time overview of AI agents, executions, human approvals, and tenant usage quotas."
        action={
          <div className="flex gap-2">
            <Link href="/agents">
              <Button variant="secondary">Manage Agents</Button>
            </Link>
            <Link href="/executions">
              <Button>Run Agent</Button>
            </Link>
          </div>
        }
      />

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Active Agents</span>
            <Bot className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold">{agents.length}</div>
          <div className="text-xs text-slate-500">
            {agents.filter((a) => a.status === 'ACTIVE').length} published &amp; active
          </div>
        </Card>

        <Card className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Executions</span>
            <Activity className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold">{stats?.totalExecutions ?? 0}</div>
          <div className="text-xs text-slate-500">
            {stats?.completedExecutions ?? 0} completed · {stats?.failedExecutions ?? 0} failed
          </div>
        </Card>

        <Card className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Pending Approvals</span>
            <CheckCircle2 className="h-4 w-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold">{approvals.length}</div>
          <Link href="/approvals" className="text-xs font-medium text-indigo-600 hover:underline">
            Review approval queue →
          </Link>
        </Card>

        <Card className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Estimated Model Spend</span>
            <Coins className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold">
            ${Number(stats?.estimatedCostUsd ?? 0).toFixed(4)}
          </div>
          <div className="text-xs text-slate-500">
            {(stats?.totalTokens ?? 0).toLocaleString()} total tokens
          </div>
        </Card>
      </div>

      {/* Quota Indicators */}
      {quota && (
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Tenant Usage Quotas</h2>
            <Link href="/billing" className="text-xs text-indigo-600 hover:underline">
              Configure limits
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span>Daily Executions</span>
                <span>
                  {quota.usedExecutionsToday} / {quota.dailyExecutionLimit} ({execPct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div className="h-full bg-indigo-600" style={{ width: `${execPct}%` }} />
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span>Monthly Tokens</span>
                <span>
                  {quota.usedTokensMonth.toLocaleString()} / {quota.monthlyTokenLimit.toLocaleString()} ({tokenPct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div className="h-full bg-emerald-600" style={{ width: `${tokenPct}%` }} />
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Recent Executions & Pending Approvals */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recent Executions</h2>
            <Link href="/executions" className="text-xs text-indigo-600 hover:underline">
              View all traces
            </Link>
          </div>
          {executions.length === 0 ? (
            <p className="text-sm text-slate-500">
              No executions yet. Run an agent from the Execution Console.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {executions.map((ex) => (
                <div key={ex.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div className="min-w-0 pr-3">
                    <div className="truncate font-medium">
                      {String(ex.inputPayload?.message || ex.id)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {ex.modelProvider} · {ex.totalTokens} tokens · {ex.stepCount} steps
                    </div>
                  </div>
                  <Badge tone={statusTone(ex.status)}>{ex.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Pending Human Approvals</h2>
            <Link href="/approvals" className="text-xs text-indigo-600 hover:underline">
              Open Approval Center
            </Link>
          </div>
          {approvals.length === 0 ? (
            <p className="text-sm text-slate-500">No pending sensitive actions awaiting review.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {approvals.map((ap) => (
                <div key={ap.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <div className="font-medium">{ap.actionSummary}</div>
                    <div className="text-xs text-slate-500">
                      Agent: {ap.agentName} · Tool: {ap.toolName}
                    </div>
                  </div>
                  <Badge tone="amber">{ap.riskLevel}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
