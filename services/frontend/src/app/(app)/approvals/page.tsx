'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';
import { Badge, Button, Card, PageHeader, statusTone } from '@/components/ui/primitives';

export default function ApprovalsPage() {
  const qc = useQueryClient();
  const { data: approvals = [] } = useQuery({
    queryKey: ['approvals'],
    queryFn: () => apiRequest<any[]>('/approvals'),
  });
  const [commentById, setCommentById] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState('');

  const resolve = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      apiRequest(`/approvals/${id}/${decision}`, {
        method: 'POST',
        body: JSON.stringify({ comment: commentById[id] || '' }),
      }),
    onSuccess: (_, vars) => {
      setFeedback(
        vars.decision === 'approve'
          ? 'Action approved and agent execution resumed cleanly.'
          : 'Action rejected and execution cancelled.'
      );
      qc.invalidateQueries({ queryKey: ['approvals'] });
      qc.invalidateQueries({ queryKey: ['executions'] });
    },
    onError: (err: Error) => setFeedback(`Error: ${err.message}`),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Human Approval Center"
        subtitle="Review, approve, or reject high-risk agent tool actions with immutable audit history."
      />

      {feedback && (
        <div className="rounded-lg bg-indigo-50 px-4 py-2 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
          {feedback}
        </div>
      )}

      {approvals.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500">
            No approval requests yet. Trigger a sensitive tool (e.g., ticket creation) from the
            Execution Console to test human-in-the-loop approval.
          </p>
        </Card>
      ) : (
        <div className="space-y-4">
          {approvals.map((ap) => (
            <Card key={ap.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">{ap.actionSummary}</h3>
                    <Badge tone={statusTone(ap.status)}>{ap.status}</Badge>
                    <Badge tone="amber">{ap.riskLevel} RISK</Badge>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    Agent: {ap.agentName} · Tool: <code>{ap.toolName}</code> · Expires:{' '}
                    {new Date(ap.expiresAt).toLocaleString()}
                  </div>
                </div>
              </div>

              <pre className="overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-950">
                {JSON.stringify(ap.inputSummary, null, 2)}
              </pre>

              {ap.status === 'PENDING' && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    placeholder="Optional reviewer comment..."
                    value={commentById[ap.id] || ''}
                    onChange={(e) =>
                      setCommentById((prev) => ({ ...prev, [ap.id]: e.target.value }))
                    }
                  />
                  <Button
                    size="sm"
                    onClick={() => resolve.mutate({ id: ap.id, decision: 'approve' })}
                    disabled={resolve.isPending}
                  >
                    Approve &amp; Resume
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => resolve.mutate({ id: ap.id, decision: 'reject' })}
                    disabled={resolve.isPending}
                  >
                    Reject
                  </Button>
                </div>
              )}

              {ap.events?.length > 0 && (
                <div className="border-t border-slate-200 pt-2 text-xs text-slate-500 dark:border-slate-800">
                  <div className="font-medium mb-1">Immutable Approval History</div>
                  {ap.events.map((ev: any) => (
                    <div key={ev.id}>
                      {new Date(ev.createdAt).toLocaleTimeString()} — <strong>{ev.action}</strong>{' '}
                      {ev.comment ? `(${ev.comment})` : ''}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
