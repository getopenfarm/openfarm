import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MaintenanceEnrollmentResponse } from '@/lib/api/generated/endpoints.schemas';
import { SetUsageDialog } from './SetUsageDialog';

const enrollment = (patch: Partial<MaintenanceEnrollmentResponse>) =>
  ({
    id: 'e1',
    taskName: 'Lens cleaning',
    printerName: 'Bay 1',
    used: 7.6,
    ...patch,
  }) as MaintenanceEnrollmentResponse;

function setup(target: MaintenanceEnrollmentResponse) {
  const puts: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') puts.push(JSON.parse(String(init.body)));
      return Response.json({ entityIds: ['p1'], count: 1 });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SetUsageDialog target={target} onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
  return puts;
}

describe('SetUsageDialog', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks for days on a days task and restarts the cycle that many days ago', async () => {
    const puts = setup(enrollment({ everyDays: 30 }));
    const field = await screen.findByLabelText('Days');
    expect(field).toHaveValue(7); // the 7.6 days so far, whole
    expect(screen.queryByLabelText('Hours')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Prints')).not.toBeInTheDocument();

    await userEvent.clear(field);
    await userEvent.type(field, '12');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ carryHours: 0, carryPrints: 0 });
    expect(new Date(puts[0].lastDoneAtUtc as string).getTime()).toBeLessThan(
      Date.now() - 11 * 864e5,
    );
  });

  it('asks for hours on an hours task and carries them from now', async () => {
    const puts = setup(enrollment({ everyPrintHours: 100, used: 85.5 }));
    const field = await screen.findByLabelText('Hours');
    expect(field).toHaveValue(85.5);

    await userEvent.clear(field);
    await userEvent.type(field, '40');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({
      lastDoneAtUtc: null,
      carryHours: 40,
      carryPrints: 0,
    });
  });
});
