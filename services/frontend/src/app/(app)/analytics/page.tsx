'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '@/lib/api';
import { Card, PageHeader } from '@/components/ui/primitives';

export default function AnalyticsPage() {
  const { data: usage } = useQuery({
    queryKey: ['usage-summary'],
    queryFn: () => apiRequest<any>('/usage/summary'),
  });

  const providerChartData = Object.entries(usage?.byProvider || {}).map(
    ([provider, vals]: [string, any]) => ({
      provider,
      tokens: vals.tokens,
      calls: vals.calls,
      cost: vals.cost,
    })
  );

  const stats = usage?.stats || {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usage Analytics"
        subtitle="Token consumption, provider breakdown, execution trends, and estimated model spend."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <div className="text-xs text-slate-500">Input Tokens</div>
          <div className="mt-1 text-2xl font-bold">
            {(stats.totalInputTokens ?? 0).toLocaleString()}
          </div>
        </Card>
        <Card>
          <div className="text-xs text-slate-500">Output Tokens</div>
          <div className="mt-1 text-2xl font-bold">
            {(stats.totalOutputTokens ?? 0).toLocaleString()}
          </div>
        </Card>
        <Card>
          <div className="text-xs text-slate-500">Estimated Cost (USD)</div>
          <div className="mt-1 text-2xl font-bold">
            ${Number(stats.estimatedCostUsd ?? 0).toFixed(5)}
          </div>
        </Card>
        <Card>
          <div className="text-xs text-slate-500">Failure Rate</div>
          <div className="mt-1 text-2xl font-bold">
            {stats.totalExecutions
              ? `${Math.round(((stats.failedExecutions || 0) / stats.totalExecutions) * 100)}%`
              : '0%'}
          </div>
        </Card>
      </div>

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Token Usage by Model Provider</h2>
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={providerChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="provider" />
              <YAxis />
              <Tooltip />
              <Bar dataKey="tokens" fill="#4f46e5" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}
