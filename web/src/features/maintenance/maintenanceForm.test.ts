import { describe, expect, it } from 'vitest';
import { daysAgoIso, progressCaption } from './maintenance';
import {
  enrollPayload,
  formValues,
  maintenanceTaskSchema,
  taskPayload,
  unitOf,
  usageStart,
} from './maintenanceForm';

// A new task is due by days.
const valid = { ...formValues(), name: 'Lubricate rods', every: '30' };

describe('maintenanceTaskSchema', () => {
  it('needs a name and an interval', () => {
    const result = maintenanceTaskSchema.safeParse(formValues());
    expect(result.success).toBe(false);
    const paths = result.error?.issues.map((i) => i.path.join('.'));
    expect(paths).toContain('name');
    expect(paths).toContain('every');
    expect(maintenanceTaskSchema.safeParse(valid).success).toBe(true);
  });

  it('checks the interval against the unit', () => {
    const ok = (patch: Partial<typeof valid>) =>
      maintenanceTaskSchema.safeParse({ ...valid, ...patch }).success;
    expect(ok({ every: '0' })).toBe(false);
    expect(ok({ every: '2.5' })).toBe(false); // days are whole
    expect(ok({ unit: 'prints', every: '2.5' })).toBe(false);
    expect(ok({ unit: 'hours', every: '-1' })).toBe(false);
    expect(ok({ unit: 'hours', every: '0.5' })).toBe(true);
    expect(ok({ warnAtPercent: '100' })).toBe(false);
  });

  it('checks usage against the unit', () => {
    const ok = (patch: Partial<typeof valid>) =>
      maintenanceTaskSchema.safeParse({ ...valid, ...patch }).success;
    expect(ok({ usage: '-1' })).toBe(false);
    expect(ok({ usage: '1.5' })).toBe(false);
    expect(ok({ unit: 'prints', usage: '1.5' })).toBe(false);
    expect(ok({ unit: 'hours', usage: '12.5' })).toBe(true);
    expect(ok({ usage: '' })).toBe(true);
  });

  it('checks the own usage of every ticked printer, and no other', () => {
    const base = { ...valid, unit: 'hours' as const, printerIds: ['a'] };
    const ok = (overrides: typeof valid.overrides) =>
      maintenanceTaskSchema.safeParse({ ...base, overrides }).success;
    expect(ok({ a: { usage: '40' } })).toBe(true);
    expect(ok({ a: { usage: '-1' } })).toBe(false);
    expect(ok({ b: { usage: '-1' } })).toBe(true); // b is not ticked
  });
});

describe('unitOf', () => {
  it('reads the one interval a task is due by', () => {
    expect(unitOf({ everyPrintHours: 100 })).toBe('hours');
    expect(unitOf({ everyDays: 30 })).toBe('days');
    expect(unitOf({ everyPrints: 50 })).toBe('prints');
  });
});

describe('usageStart', () => {
  it('turns days into a cycle that began that many days ago, from the local start of day', () => {
    expect(usageStart('days', '12')).toEqual({
      lastDoneAtUtc: daysAgoIso(12),
      carryHours: 0,
      carryPrints: 0,
    });
    const at = new Date(daysAgoIso(12));
    expect([at.getHours(), at.getMinutes()]).toEqual([0, 0]);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    expect(Math.round((today.getTime() - at.getTime()) / 864e5)).toBe(12);
  });

  it('starts now for blank or 0 days, and carries hours or prints on top of what is measured', () => {
    expect(usageStart('days', '').lastDoneAtUtc).toBeNull();
    expect(usageStart('days', '0').lastDoneAtUtc).toBeNull();
    expect(usageStart('hours', '85.5')).toEqual({
      lastDoneAtUtc: null,
      carryHours: 85.5,
      carryPrints: 0,
    });
    expect(usageStart('prints', '20')).toEqual({
      lastDoneAtUtc: null,
      carryHours: 0,
      carryPrints: 20,
    });
  });
});

describe('taskPayload', () => {
  it('sends the one interval and nulls the others', () => {
    const payload = taskPayload({
      ...valid,
      name: '  Lubricate rods ',
      unit: 'hours',
      every: '100',
      printerIds: ['p1'],
      usage: '85',
    });
    expect(payload).toMatchObject({
      name: 'Lubricate rods',
      notes: null,
      everyPrintHours: 100,
      everyDays: null,
      everyPrints: null,
      warnAtPercent: 80,
      printerIds: ['p1'],
      lastDoneAtUtc: null,
      carryHours: 85,
      carryPrints: 0,
    });
    expect(taskPayload(valid)).toMatchObject({
      everyPrintHours: null,
      everyDays: 30,
      everyPrints: null,
      carryHours: 0,
      carryPrints: 0,
    });
  });
});

describe('per-printer start', () => {
  const task = {
    ...valid,
    unit: 'hours' as const,
    every: '100',
    printerIds: ['a', 'b', 'c'],
    usage: '1',
  };

  it('lets an own value win, follows All when blank, and sends no entry for a printer with nothing typed', () => {
    const payload = taskPayload({
      ...task,
      overrides: { b: { usage: '40' }, c: { usage: ' ' } },
    });
    expect(payload).toMatchObject({ carryHours: 1, carryPrints: 0 });
    expect(payload.baselines).toEqual([
      { printerId: 'b', lastDoneAtUtc: null, carryHours: 40, carryPrints: 0 },
    ]);
  });

  it('keeps an own zero instead of falling back to All', () => {
    expect(
      taskPayload({ ...task, overrides: { a: { usage: '0' } } }).baselines,
    ).toEqual([
      { printerId: 'a', lastDoneAtUtc: null, carryHours: 0, carryPrints: 0 },
    ]);
  });

  it('drops the own usage of a printer that is not ticked', () => {
    const payload = taskPayload({
      ...task,
      printerIds: ['a'],
      overrides: { b: { usage: '9' } },
    });
    expect(payload.baselines).toEqual([]);
  });

  it('gives each printer its own start in days', () => {
    const payload = taskPayload({
      ...valid,
      printerIds: ['a', 'b'],
      usage: '5',
      overrides: { b: { usage: '12' } },
    });
    expect(payload.lastDoneAtUtc).toBe(daysAgoIso(5));
    expect(payload.baselines).toEqual([
      {
        printerId: 'b',
        lastDoneAtUtc: daysAgoIso(12),
        carryHours: 0,
        carryPrints: 0,
      },
    ]);
  });

  it('signs up only the given printers on edit', () => {
    const payload = enrollPayload(
      { ...task, overrides: { a: { usage: '7' }, b: { usage: '40' } } },
      ['b'],
    );
    expect(payload).toMatchObject({
      printerIds: ['b'],
      lastDoneAtUtc: null,
      carryHours: 1,
    });
    expect(payload.baselines.map((b) => b.printerId)).toEqual(['b']);
  });
});

describe('progressCaption', () => {
  it('shows overdue by, left, and a lower bound for untracked hours', () => {
    expect(
      progressCaption({
        drivingTrigger: 'Hours',
        used: 332,
        interval: 320,
        remaining: -12,
        untrackedHours: 1,
      }),
    ).toBe('≥ 332 / 320 h · Overdue by 12 h');
    expect(
      progressCaption({
        drivingTrigger: 'Prints',
        used: 3,
        interval: 50,
        remaining: 47,
      }),
    ).toBe('3 / 50 prints · 47 prints left');
    expect(
      progressCaption({
        drivingTrigger: 'Days',
        used: 25.55,
        interval: 30,
        remaining: 4.45,
      }),
    ).toBe('25.6 / 30 d · 4.5 d left');
  });
});
