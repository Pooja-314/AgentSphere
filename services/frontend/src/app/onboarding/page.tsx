'use client';

import React from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/layout/AppShell';
import { Button, Card, PageHeader } from '@/components/ui/primitives';

export default function OnboardingPage() {
  return (
    <AppShell>
      <PageHeader
        title="Welcome to AgentSphere"
        subtitle="Your isolated tenant workspace is ready. Follow these steps to deploy your first governed AI agent."
      />
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="space-y-3">
          <div className="text-xs font-semibold text-indigo-600">STEP 1</div>
          <h2 className="font-semibold">Upload Organization Knowledge</h2>
          <p className="text-sm text-slate-500">
            Ingest policies or runbooks (.md, .txt, .pdf, .docx) into tenant-isolated vector storage.
          </p>
          <Link href="/knowledge">
            <Button size="sm">Open Knowledge Base</Button>
          </Link>
        </Card>
        <Card className="space-y-3">
          <div className="text-xs font-semibold text-indigo-600">STEP 2</div>
          <h2 className="font-semibold">Configure &amp; Publish an Agent</h2>
          <p className="text-sm text-slate-500">
            Attach versioned prompts, allowlisted tools, execution limits, and approval policies.
          </p>
          <Link href="/agents">
            <Button size="sm">Open Agent Builder</Button>
          </Link>
        </Card>
        <Card className="space-y-3">
          <div className="text-xs font-semibold text-indigo-600">STEP 3</div>
          <h2 className="font-semibold">Run &amp; Inspect Traces</h2>
          <p className="text-sm text-slate-500">
            Execute multi-step workflows, approve sensitive actions, and inspect token costs.
          </p>
          <Link href="/executions">
            <Button size="sm">Launch Execution Console</Button>
          </Link>
        </Card>
      </div>
    </AppShell>
  );
}
