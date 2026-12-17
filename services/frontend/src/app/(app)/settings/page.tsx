'use client';

import React from 'react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, PageHeader } from '@/components/ui/primitives';

export default function SettingsPage() {
  const { user, activeOrgId, activeRole, darkMode, toggleDarkMode } = useAuth();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Settings"
        subtitle="Appearance preferences, active session details, and security posture."
      />
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium text-sm">Theme Appearance</div>
            <div className="text-xs text-slate-500">Toggle between Light and Dark enterprise mode.</div>
          </div>
          <Button variant="secondary" size="sm" onClick={toggleDarkMode}>
            Switch to {darkMode ? 'Light' : 'Dark'} Mode
          </Button>
        </div>
        <div className="border-t border-slate-200 pt-4 text-xs space-y-1.5 dark:border-slate-800">
          <div>
            <strong>Authenticated User:</strong> {user?.fullName} ({user?.email})
          </div>
          <div>
            <strong>Active Organization ID:</strong> <code>{activeOrgId || 'None'}</code>
          </div>
          <div>
            <strong>Effective Role:</strong> <Badge tone="indigo">{activeRole || 'N/A'}</Badge>
          </div>
        </div>
      </Card>
    </div>
  );
}
