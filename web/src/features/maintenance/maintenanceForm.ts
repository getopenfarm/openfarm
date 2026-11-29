import { z } from 'zod';
import type {
  MaintenanceTaskResponse,
  PrinterBaselineRequest,
  SaveMaintenanceTaskRequest,
} from '@/lib/api/generated/endpoints.schemas';
import { daysAgoIso } from './maintenance';

/** A task is due by exactly one unit; whole = the amount is a count of days or prints. */
export const UNITS = {
  hours: { label: 'Hours', whole: false },
  days: { label: 'Days', whole: true },
  prints: { label: 'Prints', whole: true },
} as const;
export type MaintenanceUnit = keyof typeof UNITS;

/** The unit a saved task is due by. */
export const unitOf = (
  t: Pick<
    MaintenanceTaskResponse,
    'everyPrintHours' | 'everyDays' | 'everyPrints'
  >,
): MaintenanceUnit =>
  t.everyPrintHours != null ? 'hours' : t.everyDays != null ? 'days' : 'prints';

// Numeric inputs stay strings in the form; a blank usage is 0.
const blank = (v?: string) => !v?.trim();

/** Why a usage value is invalid for a unit, if it is. Blank is fine: it is 0. */
export function usageError(unit: MaintenanceUnit, usage?: string) {
  const { whole } = UNITS[unit];
  const n = Number(usage);
  if (blank(usage) || (n >= 0 && (!whole || Number.isInteger(n))))
    return undefined;
  return whole ? 'Must be a whole number ≥ 0.' : 'Must be ≥ 0.';
}

/** One printer's own usage. Blank = follows the set-all row. */
const printerStart = z.object({ usage: z.string().optional() });

export const maintenanceTaskSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name is required.')
      .max(120, 'Max 120 characters.'),
    unit: z.enum(['hours', 'days', 'prints']),
    every: z.string().trim(),
    warnAtPercent: z
      .string()
      .trim()
      .refine((v) => {
        const n = Number(v);
        return v !== '' && Number.isInteger(n) && n >= 1 && n <= 99;
      }, 'Must be 1–99.'),
    printerIds: z.array(z.string()),
    // The set-all row: usage since the last service, in the task's unit.
    usage: z.string(),
    /** Per printer id. Only ticked printers count. */
    overrides: z.record(z.string(), printerStart),
    notes: z.string().max(2000, 'Max 2000 characters.'),
  })
  .superRefine((v, ctx) => {
    const { whole } = UNITS[v.unit];
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const every = Number(v.every);
    if (v.every === '') issue(['every'], 'Required.');
    else if (!(every > 0) || (whole && !Number.isInteger(every)))
      issue(['every'], whole ? 'Must be a whole number > 0.' : 'Must be > 0.');
    const checkUsage = (path: string[], usage?: string) => {
      const message = usageError(v.unit, usage);
      if (message) issue(path, message);
    };
    checkUsage(['usage'], v.usage);
    for (const id of v.printerIds)
      checkUsage(['overrides', id, 'usage'], v.overrides[id]?.usage);
  });

export type MaintenanceTaskFormValues = z.infer<typeof maintenanceTaskSchema>;

export function formValues(
  task?: MaintenanceTaskResponse,
): MaintenanceTaskFormValues {
  const text = (n?: number | null) => (n == null ? '' : String(n));
  return {
    name: task?.name ?? '',
    unit: task ? unitOf(task) : 'days',
    every: task
      ? text(task.everyPrintHours ?? task.everyDays ?? task.everyPrints)
      : '',
    warnAtPercent: text(task?.warnAtPercent ?? 80),
    printerIds: task?.printerIds ?? [],
    usage: '',
    overrides: {},
    notes: task?.notes ?? '',
  };
}

/**
 * Where a printer starts, from usage since its last service in the task's unit. Days: the cycle began that many days
 * ago (blank or 0 = now, the server's clock). Hours and prints: carried on top of what OpenFarm measures from now.
 */
export function usageStart(unit: MaintenanceUnit, usage: string) {
  const n = Number(usage) || 0;
  return {
    lastDoneAtUtc: unit === 'days' && n > 0 ? daysAgoIso(n) : null,
    carryHours: unit === 'hours' ? n : 0,
    carryPrints: unit === 'prints' ? n : 0,
  };
}

/** A printer's own usage when filled, else the set-all row's. */
function startFor(v: MaintenanceTaskFormValues, printerId?: string) {
  const own = printerId ? v.overrides[printerId]?.usage : undefined;
  return usageStart(v.unit, blank(own) ? v.usage : (own ?? ''));
}

/** The set-all row. */
export const baselinePayload = (v: MaintenanceTaskFormValues) => startFor(v);

/** Printers with something typed in their own row; the others follow the set-all row. */
function baselinesPayload(
  v: MaintenanceTaskFormValues,
  printerIds: string[],
): PrinterBaselineRequest[] {
  return printerIds
    .filter((id) => !blank(v.overrides[id]?.usage))
    .map((id) => ({ printerId: id, ...startFor(v, id) }));
}

/** Signs up printers added on edit. */
export function enrollPayload(
  v: MaintenanceTaskFormValues,
  printerIds: string[],
) {
  return {
    printerIds,
    ...baselinePayload(v),
    baselines: baselinesPayload(v, printerIds),
  };
}

export function taskPayload(
  v: MaintenanceTaskFormValues,
): SaveMaintenanceTaskRequest {
  const every = Number(v.every);
  return {
    name: v.name.trim(),
    notes: v.notes.trim() || null,
    everyPrintHours: v.unit === 'hours' ? every : null,
    everyDays: v.unit === 'days' ? every : null,
    everyPrints: v.unit === 'prints' ? every : null,
    warnAtPercent: Number(v.warnAtPercent),
    printerIds: v.printerIds,
    ...baselinePayload(v),
    baselines: baselinesPayload(v, v.printerIds),
  };
}
