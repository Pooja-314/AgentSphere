'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, Input, PageHeader } from '@/components/ui/primitives';

export default function TeamPage() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['org-members'],
    queryFn: () => apiRequest<any>('/organizations/members'),
  });

  const [email, setEmail] = useState('');
  const [role, setRole] = useState('AI_BUILDER');
  const [inviteResult, setInviteResult] = useState('');

  const invite = useMutation({
    mutationFn: () =>
      apiRequest<any>('/organizations/invitations', {
        method: 'POST',
        body: JSON.stringify({ email, role }),
      }),
    onSuccess: (res) => {
      setEmail('');
      setInviteResult(`Invitation created for ${res.email}. Token: ${res.inviteToken}`);
      qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (e: Error) => setInviteResult(`Error: ${e.message}`),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team Management & RBAC"
        subtitle="Manage organization members, invitations, and least-privilege role assignments."
      />

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Invite Organization Member</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            invite.mutate();
          }}
          className="grid gap-3 md:grid-cols-3"
        >
          <Input
            label="Email Address"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="engineer@acme.demo"
          />
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Role</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="ORGANIZATION_OWNER">ORGANIZATION_OWNER</option>
              <option value="AI_BUILDER">AI_BUILDER</option>
              <option value="WORKFLOW_OPERATOR">WORKFLOW_OPERATOR</option>
              <option value="AUDITOR">AUDITOR</option>
            </select>
          </label>
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={invite.isPending}>
              Send Invitation
            </Button>
          </div>
        </form>
        {inviteResult && (
          <div className="rounded-lg bg-indigo-50 p-2.5 text-xs text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200">
            {inviteResult}
          </div>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Organization Members</h2>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
          {(data?.members || []).map((m: any) => (
            <div key={m.id} className="flex items-center justify-between py-2.5">
              <div>
                <div className="font-medium">{m.fullName}</div>
                <div className="text-xs text-slate-500">{m.email}</div>
              </div>
              <Badge tone="indigo">{m.role}</Badge>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
