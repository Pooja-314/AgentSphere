'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader } from '@/components/ui/primitives';

export default function BillingPage() {
  const qc = useQueryClient();
  const { data: billing } = useQuery({
    queryKey: ['billing'],
    queryFn: () => apiRequest<any>('/billing'),
  });
  const { data: usage } = useQuery({
    queryKey: ['usage-summary'],
    queryFn: () => apiRequest<any>('/usage/summary'),
  });

  const [dailyLimit, setDailyLimit] = useState('500');
  const [monthlyTokens, setMonthlyTokens] = useState('500000');
  const [monthlySpend, setMonthlySpend] = useState('50');
  const [notice, setNotice] = useState('');

  const changePlan = useMutation({
    mutationFn: (plan: string) =>
      apiRequest('/billing/subscription', {
        method: 'POST',
        body: JSON.stringify({ plan }),
      }),
    onSuccess: () => {
      setNotice('Simulated subscription updated and invoice generated.');
      qc.invalidateQueries({ queryKey: ['billing'] });
      qc.invalidateQueries({ queryKey: ['usage-summary'] });
    },
    onError: (e: Error) => setNotice(e.message),
  });

  const updateQuota = useMutation({
    mutationFn: () =>
      apiRequest('/usage/quota', {
        method: 'PATCH',
        body: JSON.stringify({
          dailyExecutionLimit: Number(dailyLimit),
          monthlyTokenLimit: Number(monthlyTokens),
          monthlySpendLimitUsd: Number(monthlySpend),
        }),
      }),
    onSuccess: () => {
      setNotice('Organization usage quotas updated.');
      qc.invalidateQueries({ queryKey: ['usage-summary'] });
    },
    onError: (e: Error) => setNotice(e.message),
  });

  const sub = billing?.subscription;
  const quota = usage?.quota;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription, Billing Simulation & Quotas"
        subtitle="Simulated enterprise plans, transactional quota caps, and synthetic invoice history (zero real charges)."
      />

      {notice && (
        <div className="rounded-lg bg-indigo-50 px-4 py-2 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          {notice}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {(['FREE_DEMO', 'STARTER_SIM', 'ENTERPRISE_SIM'] as const).map((plan) => {
          const active = sub?.plan === plan;
          const prices = { FREE_DEMO: '$0/mo', STARTER_SIM: '$49/mo (Sim)', ENTERPRISE_SIM: '$299/mo (Sim)' };
          return (
            <Card key={plan} className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{plan}</span>
                {active && <Badge tone="green">Current</Badge>}
              </div>
              <div className="text-2xl font-bold">{prices[plan]}</div>
              <Button
                size="sm"
                variant={active ? 'secondary' : 'primary'}
                disabled={active || changePlan.isPending}
                onClick={() => changePlan.mutate(plan)}
                className="w-full"
              >
                {active ? 'Active Plan' : 'Switch Simulated Plan'}
              </Button>
            </Card>
          );
        })}
      </div>

      <Card className="space-y-4">
        <h2 className="text-sm font-semibold">Usage Quota Limits</h2>
        {quota && (
          <div className="text-xs text-slate-500">
            Current usage: {quota.usedExecutionsToday}/{quota.dailyExecutionLimit} daily runs ·{' '}
            {quota.usedTokensMonth.toLocaleString()}/{quota.monthlyTokenLimit.toLocaleString()} monthly tokens · $
            {Number(quota.usedSpendMonthUsd).toFixed(4)}/${quota.monthlySpendLimitUsd} spend
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-4">
          <Input
            label="Daily Execution Limit"
            type="number"
            value={dailyLimit}
            onChange={(e) => setDailyLimit(e.target.value)}
          />
          <Input
            label="Monthly Token Limit"
            type="number"
            value={monthlyTokens}
            onChange={(e) => setMonthlyTokens(e.target.value)}
          />
          <Input
            label="Monthly Spend Cap (USD)"
            type="number"
            step="0.5"
            value={monthlySpend}
            onChange={(e) => setMonthlySpend(e.target.value)}
          />
          <div className="flex items-end">
            <Button onClick={() => updateQuota.mutate()} className="w-full">
              Save Quotas
            </Button>
          </div>
        </div>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Simulated Billing History</h2>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
          {(billing?.invoices || []).map((inv: any) => (
            <div key={inv.id} className="flex items-center justify-between py-2.5">
              <div>
                <div className="font-medium">{inv.invoiceNumber}</div>
                <div className="text-xs text-slate-500">
                  {inv.periodLabel} · {inv.tokenCount.toLocaleString()} tokens
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-semibold">${Number(inv.amountUsd).toFixed(2)}</span>
                <Badge tone="green">{inv.status}</Badge>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
