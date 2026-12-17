import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Badge, Button, Card, statusTone } from '@/components/ui/primitives';

describe('AgentSphere UI Primitives', () => {
  it('renders Card, Badge, and Button cleanly', () => {
    render(
      <Card>
        <Badge tone={statusTone('COMPLETED')}>COMPLETED</Badge>
        <Button>Run Agent</Button>
      </Card>
    );
    expect(screen.getByText('COMPLETED')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run Agent' })).toBeInTheDocument();
  });

  it('maps execution and approval statuses to semantic tones', () => {
    expect(statusTone('COMPLETED')).toBe('green');
    expect(statusTone('WAITING_FOR_APPROVAL')).toBe('amber');
    expect(statusTone('LIMIT_EXCEEDED')).toBe('red');
    expect(statusTone('UNKNOWN')).toBe('slate');
  });
});
