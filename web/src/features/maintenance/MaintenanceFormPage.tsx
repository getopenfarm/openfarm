import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { BackLink } from '@/components/back-link/BackLink';
import { EmptyState, ErrorState } from '@/components/empty-state/EmptyState';
import { FormFooter } from '@/components/form-footer/FormFooter';
import { PermissionButton as Button } from '@/components/PermissionButton';
import { Page } from '@/components/page/Page';
import { PageHeader } from '@/components/page-header/PageHeader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useUnsavedChangesPrompt } from '@/hooks/useUnsavedChangesPrompt';
import { extractErrorDetail } from '@/lib/api/extractErrorDetail';
import type {
  ListFleetResponse,
  MaintenanceTaskResponse,
  MaintenanceTasksResponse,
} from '@/lib/api/generated/endpoints.schemas';
import {
  openFarmApiEndpointsMaintenanceCreateMaintenanceTaskEndpoint,
  openFarmApiEndpointsMaintenanceEditMaintenanceTaskEndpoint,
  openFarmApiEndpointsMaintenanceEnrollPrintersEndpoint,
  openFarmApiEndpointsMaintenanceUnenrollPrinterEndpoint,
  useOpenFarmApiEndpointsMaintenanceListMaintenanceTasksEndpoint,
} from '@/lib/api/generated/maintenance/maintenance';
import { useOpenFarmApiEndpointsPrintersListFleetEndpoint } from '@/lib/api/generated/printers/printers';
import { invalidateMaintenanceQueries } from './maintenance';
import {
  enrollPayload,
  formValues,
  type MaintenanceTaskFormValues,
  maintenanceTaskSchema,
  taskPayload,
  UNITS,
} from './maintenanceForm';

type FieldName = Exclude<
  keyof MaintenanceTaskFormValues,
  'printerIds' | 'overrides' | 'unit'
>;

/**
 * One form defines the task and signs printers up. On edit, the definition PUT changes every enrolled printer;
 * printers added start from the list below (the All ticked row, or their own row), printers cleared are unenrolled.
 */
export function MaintenanceFormPage({ mode }: { mode: 'add' | 'edit' }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const form = useForm<MaintenanceTaskFormValues>({
    resolver: zodResolver(maintenanceTaskSchema),
    defaultValues: formValues(),
  });
  const { errors, isDirty } = form.formState;
  const [saveError, setSaveError] = useState<string | null>(null);
  const seeded = useRef<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // No single-task GET: the edit page reads its task from the list.
  const tasksQuery =
    useOpenFarmApiEndpointsMaintenanceListMaintenanceTasksEndpoint({
      query: { enabled: mode === 'edit' },
    });
  const task = (
    tasksQuery.data?.data as MaintenanceTasksResponse | undefined
  )?.items?.find((t) => t.id === id);
  const printers =
    (
      useOpenFarmApiEndpointsPrintersListFleetEndpoint().data?.data as
        | ListFleetResponse
        | undefined
    )?.printers ?? [];
  useEffect(() => {
    if (task?.id && task.id !== seeded.current) {
      seeded.current = task.id;
      form.reset(formValues(task));
    }
  }, [task, form]);
  const { ConfirmLeaveDialog, markClean } = useUnsavedChangesPrompt(isDirty);
  const printerIds = useWatch({ control: form.control, name: 'printerIds' });
  // Usage fields are in the task's unit; a blank one shows the All ticked value it follows.
  const [unit, sharedUsage] = useWatch({
    control: form.control,
    name: ['unit', 'usage'],
  });
  const unitName = UNITS[unit].label.toLowerCase();
  const enrolled = task?.printerIds ?? [];
  const added = printerIds.filter((p) => !enrolled.includes(p));

  const save = useMutation({
    mutationFn: async (v: MaintenanceTaskFormValues) => {
      if (mode === 'add')
        return (
          await openFarmApiEndpointsMaintenanceCreateMaintenanceTaskEndpoint(
            taskPayload(v),
          )
        ).data as MaintenanceTaskResponse;
      const taskId = id ?? '';
      await openFarmApiEndpointsMaintenanceEditMaintenanceTaskEndpoint(
        taskId,
        taskPayload(v),
      );
      if (added.length)
        await openFarmApiEndpointsMaintenanceEnrollPrintersEndpoint(
          taskId,
          enrollPayload(v, added),
        );
      for (const printerId of enrolled.filter((p) => !v.printerIds.includes(p)))
        await openFarmApiEndpointsMaintenanceUnenrollPrinterEndpoint(
          taskId,
          printerId,
        );
      return undefined;
    },
    onSuccess: () => {
      markClean();
      setSaveError(null);
      toast.success(mode === 'add' ? 'Task added.' : 'Task saved.');
      navigate('/maintenance');
    },
    onError: async (error) =>
      setSaveError(await extractErrorDetail(error, 'Could not save task.')),
    // A partial edit (definition saved, an enroll failed) must still show.
    onSettled: () => invalidateMaintenanceQueries(client),
  });
  const busy = save.isPending;
  const back = <BackLink to="/maintenance">Back to maintenance</BackLink>;

  if (mode === 'edit' && (!task || seeded.current !== task.id))
    return (
      <Page>
        <PageHeader above={back} title="Task" />
        {tasksQuery.isPending || task ? (
          <Skeleton className="h-64 max-w-3xl" />
        ) : tasksQuery.isError ? (
          <ErrorState
            title="Could not load task"
            onRetry={() => tasksQuery.refetch()}
          />
        ) : (
          <EmptyState
            title="Task not found"
            description="Deleted or invalid link."
            action={
              <Button
                variant="outline"
                onClick={() => navigate('/maintenance')}
              >
                Back to maintenance
              </Button>
            }
          />
        )}
      </Page>
    );

  const field = (
    name: FieldName,
    label: string,
    props: ComponentProps<typeof Input> = {},
    description?: string,
  ) => (
    <Field data-invalid={!!errors[name] || undefined}>
      <FieldLabel htmlFor={`maintenance-${name}`}>{label}</FieldLabel>
      <Input
        id={`maintenance-${name}`}
        {...props}
        {...form.register(name)}
        aria-invalid={!!errors[name] || undefined}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      {errors[name] && <FieldError>{errors[name]?.message}</FieldError>}
    </Field>
  );
  const whole = { type: 'number', min: 0, step: 1 } as const;
  const amount = UNITS[unit].whole
    ? whole
    : ({ type: 'number', min: 0, step: 'any' } as const);
  const showBaseline = mode === 'add' || added.length > 0;
  // One usage field with the unit as its suffix: the All ticked row (printerId null) or one printer's own.
  const usageField = (printerId: string | null, who: string) => {
    const error = printerId
      ? errors.overrides?.[printerId]?.usage
      : errors.usage;
    return (
      <div className="flex flex-col items-end gap-1">
        <InputGroup className="w-36">
          <InputGroupInput
            aria-label={`${who}: ${unitName}`}
            {...amount}
            placeholder={printerId ? sharedUsage || '0' : '0'}
            {...form.register(
              printerId ? (`overrides.${printerId}.usage` as const) : 'usage',
            )}
            aria-invalid={!!error || undefined}
          />
          <InputGroupAddon align="inline-end">{unitName}</InputGroupAddon>
        </InputGroup>
        {error && <FieldError>{error.message}</FieldError>}
      </div>
    );
  };
  const setPrinters = (ids: string[]) =>
    form.setValue('printerIds', ids, { shouldDirty: true });
  const selected = printers.filter((p) => printerIds.includes(p.id ?? ''));

  return (
    <Page className="flex-1">
      <PageHeader
        above={back}
        title={mode === 'add' ? 'Add task' : (task?.name ?? 'Task')}
      />
      <form
        noValidate
        ref={formRef}
        className="flex flex-1 flex-col gap-6"
        aria-busy={busy}
        onSubmit={form.handleSubmit(
          (v) => {
            if (!busy) save.mutate(v);
          },
          () =>
            requestAnimationFrame(() =>
              formRef.current
                ?.querySelector<HTMLElement>('[aria-invalid="true"]')
                ?.focus(),
            ),
        )}
      >
        {saveError && (
          <Alert variant="destructive" role="alert" className="max-w-3xl">
            <AlertTitle>Could not save task</AlertTitle>
            <AlertDescription>{saveError}</AlertDescription>
          </Alert>
        )}
        <FieldGroup className="max-w-3xl flex-1">
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Task</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {field('name', 'Name', { placeholder: 'Lubricate rods' })}
                <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
                  <Field
                    className="w-auto"
                    data-invalid={!!errors.every || undefined}
                  >
                    <FieldLabel htmlFor="maintenance-every">
                      Due every
                    </FieldLabel>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id="maintenance-every"
                        className="w-24"
                        {...amount}
                        {...form.register('every')}
                        aria-invalid={!!errors.every || undefined}
                      />
                      <ToggleGroup
                        type="single"
                        variant="outline"
                        spacing={0}
                        className="text-foreground"
                        aria-label="Unit"
                        value={unit}
                        onValueChange={(value) => {
                          if (value)
                            form.setValue('unit', value as typeof unit, {
                              shouldDirty: true,
                              shouldValidate: form.formState.isSubmitted,
                            });
                        }}
                      >
                        {Object.entries(UNITS).map(([value, { label }]) => (
                          <ToggleGroupItem key={value} value={value}>
                            {label}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </div>
                    {errors.every && (
                      <FieldError>{errors.every.message}</FieldError>
                    )}
                  </Field>
                  <Field
                    className="w-32"
                    data-invalid={!!errors.warnAtPercent || undefined}
                  >
                    <FieldLabel htmlFor="maintenance-warnAtPercent">
                      Warn at
                    </FieldLabel>
                    <InputGroup>
                      <InputGroupInput
                        id="maintenance-warnAtPercent"
                        {...whole}
                        min={1}
                        max={99}
                        {...form.register('warnAtPercent')}
                        aria-invalid={!!errors.warnAtPercent || undefined}
                      />
                      <InputGroupAddon align="inline-end">%</InputGroupAddon>
                    </InputGroup>
                    {errors.warnAtPercent && (
                      <FieldError>{errors.warnAtPercent.message}</FieldError>
                    )}
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="maintenance-notes">Notes</FieldLabel>
                  <Textarea
                    id="maintenance-notes"
                    rows={2}
                    {...form.register('notes')}
                  />
                </Field>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>Printers</CardTitle>
                    {printers.length > 0 && (
                      <Badge variant="secondary">
                        {selected.length} of {printers.length} selected
                      </Badge>
                    )}
                  </div>
                  {showBaseline && (
                    <CardDescription>
                      Blank = same as All ticked.
                    </CardDescription>
                  )}
                </div>
                {printers.length > 0 && (
                  <CardAction className="ml-auto flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setPrinters(printers.map((p) => p.id ?? ''))
                      }
                    >
                      Select all
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setPrinters([])}
                    >
                      None
                    </Button>
                  </CardAction>
                )}
              </CardHeader>
              <CardContent>
                {printers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No printers.</p>
                ) : (
                  <ul
                    aria-label="Printers"
                    className="divide-y overflow-hidden rounded-lg border"
                  >
                    {showBaseline && (
                      <li className="flex min-h-12 items-center justify-between gap-3 bg-muted/40 px-3">
                        <span className="text-[13px] font-medium">
                          All ticked
                        </span>
                        {usageField(null, 'All ticked')}
                      </li>
                    )}
                    {printers.map((p) => {
                      const id = p.id ?? '';
                      const ticked = printerIds.includes(id);
                      const wasEnrolled = enrolled.includes(id);
                      return (
                        <li
                          key={id}
                          className="flex min-h-12 items-center gap-3 px-3 hover:bg-muted/50"
                        >
                          <label
                            htmlFor={`maintenance-printer-${id}`}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 self-stretch"
                          >
                            <Checkbox
                              id={`maintenance-printer-${id}`}
                              checked={ticked}
                              onCheckedChange={(checked) => {
                                const now = form.getValues('printerIds');
                                setPrinters(
                                  checked
                                    ? [...now, id]
                                    : now.filter((x) => x !== id),
                                );
                              }}
                            />
                            <span className="min-w-0 truncate text-[13px] font-medium">
                              {p.name}{' '}
                              <span className="font-mono text-xs font-normal text-muted-foreground">
                                {p.modelCode}
                              </span>
                            </span>
                          </label>
                          {ticked && wasEnrolled && (
                            <span className="text-xs text-muted-foreground">
                              Assigned
                            </span>
                          )}
                          {ticked &&
                            !wasEnrolled &&
                            usageField(id, p.name ?? 'Printer')}
                          {!ticked && wasEnrolled && (
                            <span className="text-xs text-destructive">
                              Removed on save
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </fieldset>
        </FieldGroup>
        <FormFooter
          end={
            <>
              {isDirty && (
                <span className="text-sm text-muted-foreground">
                  Unsaved changes
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => navigate('/maintenance')}
              >
                Cancel
              </Button>
              <Button
                permission="maintenance:manage"
                type="submit"
                disabled={busy || (mode === 'edit' && !isDirty)}
              >
                {busy && <Spinner data-icon="inline-start" />}
                {busy ? 'Saving…' : mode === 'add' ? 'Add task' : 'Save'}
              </Button>
            </>
          }
        />
      </form>
      <ConfirmLeaveDialog />
    </Page>
  );
}
