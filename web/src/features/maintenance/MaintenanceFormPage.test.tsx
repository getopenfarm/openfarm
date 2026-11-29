import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MaintenanceFormPage } from './MaintenanceFormPage';

const PRINTERS = [
  { id: 'p1', name: 'Bay 1', modelCode: 'P1S' },
  { id: 'p2', name: 'Bay 2', modelCode: 'P1S' },
  { id: 'p3', name: 'Bay 3', modelCode: 'U1' },
];

// The edit page reads its task from the list; Bay 1 is already assigned.
const TASK = {
  id: 't1',
  name: 'Air filter',
  everyDays: 90,
  warnAtPercent: 80,
  printerIds: ['p1'],
};

function setup(edit = false) {
  const posts: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return Response.json({ id: 't1', name: 'Task', printerIds: [] });
      }
      if (String(input).includes('/maintenance/tasks'))
        return Response.json({ items: [TASK] });
      return Response.json({ printers: PRINTERS });
    }),
  );
  const router = createMemoryRouter(
    [
      { path: '/maintenance/new', element: <MaintenanceFormPage mode="add" /> },
      {
        path: '/maintenance/:id/edit',
        element: <MaintenanceFormPage mode="edit" />,
      },
      { path: '/maintenance', element: <p>Maintenance list</p> },
    ],
    { initialEntries: [edit ? '/maintenance/t1/edit' : '/maintenance/new'] },
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return posts;
}

const list = () => screen.getByRole('list', { name: 'Printers' });

describe('MaintenanceFormPage printers list', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('puts a usage field in the unit the task is due by, with the unit as its suffix', async () => {
    setup();
    await screen.findByRole('checkbox', { name: /Bay 1/ });
    // A new task is due by days.
    expect(screen.getByLabelText('All ticked: days')).toBeInTheDocument();
    expect(within(list()).getByText('days')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Hours' }));
    expect(screen.getByLabelText('All ticked: hours')).toBeInTheDocument();
    expect(within(list()).getByText('hours')).toBeInTheDocument();
    expect(screen.queryByLabelText('All ticked: days')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Prints' }));
    expect(within(list()).getByText('prints')).toBeInTheDocument();
  });

  it('counts the ticked printers, and Select all and None change every row', async () => {
    setup();
    await screen.findByRole('checkbox', { name: /Bay 1/ });
    expect(screen.getByText('0 of 3 selected')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('3 of 3 selected')).toBeInTheDocument();
    for (const box of screen.getAllByRole('checkbox'))
      expect(box).toBeChecked();
    expect(screen.getByLabelText('Bay 3: days')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(screen.getByText('0 of 3 selected')).toBeInTheDocument();
    expect(screen.queryByLabelText('Bay 3: days')).not.toBeInTheDocument();
  });

  it('on edit marks assigned printers, flags a removal, and gives a new printer a field', async () => {
    setup(true);
    await screen.findByRole('heading', { name: 'Air filter' });
    expect(within(list()).getByText('Assigned')).toBeInTheDocument();
    // Nothing new yet, so no usage fields and no All ticked row.
    expect(screen.queryByLabelText('Bay 1: days')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('All ticked: days')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: /Bay 1/ }));
    expect(screen.getByText('Removed on save')).toBeInTheDocument();
    expect(screen.queryByText('Assigned')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: /Bay 2/ }));
    expect(screen.getByLabelText('Bay 2: days')).toBeInTheDocument();
    expect(screen.getByLabelText('All ticked: days')).toBeInTheDocument();
  });

  it('sends one interval, and only the printer with its own usage; the others follow All ticked', async () => {
    const posts = setup();
    await userEvent.type(await screen.findByLabelText('Name'), 'Lube rods');
    await userEvent.click(screen.getByRole('radio', { name: 'Hours' }));
    await userEvent.type(screen.getByLabelText('Due every'), '100');
    await userEvent.click(screen.getByRole('checkbox', { name: /Bay 1/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Bay 2/ }));

    await userEvent.type(screen.getByLabelText('All ticked: hours'), '5');
    expect(screen.getByLabelText('Bay 1: hours')).toHaveAttribute(
      'placeholder',
      '5',
    );
    await userEvent.type(screen.getByLabelText('Bay 2: hours'), '40');
    // An unticked printer has no input.
    expect(screen.queryByLabelText('Bay 3: hours')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      name: 'Lube rods',
      everyPrintHours: 100,
      everyDays: null,
      everyPrints: null,
      printerIds: ['p1', 'p2'],
      carryHours: 5,
      carryPrints: 0,
      baselines: [{ printerId: 'p2', carryHours: 40, carryPrints: 0 }],
    });
    expect(await screen.findByText('Maintenance list')).toBeInTheDocument();
  });

  it("turns a printer's days into a past start for a days task", async () => {
    const posts = setup();
    await userEvent.type(await screen.findByLabelText('Name'), 'Lens');
    await userEvent.type(screen.getByLabelText('Due every'), '30');
    await userEvent.click(screen.getByRole('checkbox', { name: /Bay 1/ }));
    await userEvent.type(screen.getByLabelText('Bay 1: days'), '12');
    await userEvent.click(screen.getByRole('checkbox', { name: /Bay 2/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      everyDays: 30,
      everyPrintHours: null,
      everyPrints: null,
      lastDoneAtUtc: null,
      baselines: [{ printerId: 'p1', carryHours: 0, carryPrints: 0 }],
    });
    const [baseline] = posts[0].baselines as { lastDoneAtUtc: string }[];
    expect(new Date(baseline.lastDoneAtUtc).getTime()).toBeLessThan(
      Date.now() - 11 * 864e5,
    );
  });
});
