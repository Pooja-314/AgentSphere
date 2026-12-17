'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiRequest, setStoredTokens } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Input } from '@/components/ui/primitives';

export default function RegisterPage() {
  const router = useRouter();
  const { refreshProfile } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        organization?: { id: string };
      }>('/auth/register', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ fullName, email, password, organizationName }),
      });
      setStoredTokens(data.accessToken, data.refreshToken, data.organization?.id);
      await refreshProfile();
      router.push('/onboarding');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <Card className="w-full max-w-md space-y-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            Create your AgentSphere workspace
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Provision an isolated multi-tenant organization with zero-cost offline AI models.
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-3.5">
          <Input
            label="Full Name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Jordan Taylor"
          />
          <Input
            label="Work Email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="jordan@company.demo"
          />
          <Input
            label="Password (min 8 chars)"
            type="password"
            minLength={8}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Input
            label="Organization Name"
            required
            value={organizationName}
            onChange={(e) => setOrganizationName(e.target.value)}
            placeholder="Acme AI Labs"
          />
          {error && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
          )}
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? 'Creating workspace...' : 'Create organization'}
          </Button>
        </form>

        <p className="text-center text-xs text-slate-500">
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-indigo-600 hover:underline">
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}
