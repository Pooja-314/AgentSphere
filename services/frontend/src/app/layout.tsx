import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/lib/auth';

export const metadata: Metadata = {
  title: 'AgentSphere — Enterprise AI Agent & Workflow Platform',
  description:
    'Multi-tenant AI Agent orchestration, prompt governance, RAG knowledge pipelines, and human-in-the-loop approvals.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
