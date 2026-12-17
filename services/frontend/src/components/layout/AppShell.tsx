'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Bot,
  BookOpen,
  CheckCircle2,
  Cpu,
  CreditCard,
  FileCode2,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Moon,
  ScrollText,
  Settings,
  Shield,
  Sun,
  Users,
  Wrench,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge } from '@/components/ui/primitives';

const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/executions', label: 'Executions & Traces', icon: Activity },
      { href: '/approvals', label: 'Approval Center', icon: CheckCircle2 },
    ],
  },
  {
    label: 'AI Engineering',
    items: [
      { href: '/agents', label: 'Agents & Builder', icon: Bot },
      { href: '/prompts', label: 'Prompt Governance', icon: FileCode2 },
      { href: '/workflows', label: 'Workflow Builder', icon: GitBranch },
      { href: '/tools', label: 'Tool Registry', icon: Wrench },
      { href: '/knowledge', label: 'Knowledge & RAG', icon: BookOpen },
      { href: '/providers', label: 'AI Providers', icon: Cpu },
    ],
  },
  {
    label: 'Operations & Governance',
    items: [
      { href: '/analytics', label: 'Usage Analytics', icon: BarChart3 },
      { href: '/billing', label: 'Billing & Quotas', icon: CreditCard },
      { href: '/team', label: 'Team & Roles', icon: Users },
      { href: '/api-keys', label: 'API Keys', icon: KeyRound },
      { href: '/audit', label: 'Audit Logs', icon: ScrollText },
      { href: '/admin', label: 'Platform Health', icon: Shield },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    user,
    memberships,
    activeOrgId,
    activeRole,
    loading,
    darkMode,
    toggleDarkMode,
    setActiveOrgId,
    logout,
  } = useAuth();

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm text-slate-500">Loading AgentSphere workspace...</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:flex lg:flex-col">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5 dark:border-slate-800">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white font-bold text-sm">
            AS
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">AgentSphere</div>
            <div className="text-[11px] text-slate-500">Enterprise AI SaaS</div>
          </div>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href || pathname.startsWith(item.href + '/');
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                        active
                          ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="mb-2 px-2">
            <div className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
              {user.fullName}
            </div>
            <div className="truncate text-[11px] text-slate-500">{user.email}</div>
          </div>
          <button
            onClick={() => void logout().then(() => router.push('/login'))}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-6 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center gap-3">
            {memberships.length > 0 && (
              <select
                aria-label="Select organization"
                value={activeOrgId || ''}
                onChange={(e) => setActiveOrgId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {memberships.map((m) => (
                  <option key={m.organizationId} value={m.organizationId}>
                    {m.organization?.name || m.organizationId}
                  </option>
                ))}
              </select>
            )}
            {activeRole && <Badge tone="indigo">{activeRole}</Badge>}
          </div>

          <div className="flex items-center gap-3">
            <Badge tone="green">Offline Demo Ready</Badge>
            <button
              aria-label="Toggle theme"
              onClick={toggleDarkMode}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
