import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { PermissionButton as Button } from '@/components/PermissionButton';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldGroup } from '@/components/ui/field';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { extractErrorDetail } from '@/lib/api/extractErrorDetail';
import type { MaintenanceEnrollmentResponse } from '@/lib/api/generated/endpoints.schemas';
import { useOpenFarmApiEndpointsMaintenanceRebaselineMaintenanceEndpoint } from '@/lib/api/generated/maintenance/maintenance';
import { invalidateMaintenanceQueries } from '../maintenance';
import {
  type MaintenanceUnit,
  UNITS,
  unitOf,
  usageError,
  usageStart,
} from '../maintenanceForm';

const schemaFor = (unit: MaintenanceUnit) =>
  z.object({ usage: z.string() }).superRefine((v, ctx) => {
    const message = usageError(unit, v.usage);
    if (message) ctx.addIssue({ code: 'custom', path: ['usage'], message });
  });

/** Restarts one printer's cycle from its usage so far, in the unit the task is due by. */
export function SetUsageDialog({
  target,
  onOpenChange,
}: {
  target: MaintenanceEnrollmentResponse | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const unit = target ? unitOf(target) : 'days';
  const { label, whole } = UNITS[unit];
  const form = useForm<{ usage: string }>({
    resolver: zodResolver(schemaFor(unit)),
  });
  useEffect(() => {
    if (target) {
      const used = target.used ?? 0;
      form.reset({ usage: String(whole ? Math.floor(used) : used) });
    }
  }, [target, whole, form]);

  const save = useOpenFarmApiEndpointsMaintenanceRebaselineMaintenanceEndpoint({
    mutation: {
      onSuccess: () => {
        toast.success('Usage saved.');
        invalidateMaintenanceQueries(queryClient);
        onOpenChange(false);
      },
      onError: async (error) =>
        toast.error(await extractErrorDetail(error, 'Could not save usage.')),
    },
  });

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Set usage</DialogTitle>
          <DialogDescription>
            {target?.taskName} · {target?.printerName}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((v) =>
              save.mutate({
                id: target?.id ?? '',
                data: usageStart(unit, v.usage),
              }),
            )}
            className="flex flex-col gap-4"
          >
            <FieldGroup className="gap-4">
              <FormField
                control={form.control}
                name="usage"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{label}</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        min={0}
                        step={whole ? 1 : 'any'}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <p className="text-xs text-muted-foreground">
                {label} since last service.
              </p>
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline">
                    Cancel
                  </Button>
                </DialogClose>
                <Button
                  permission="maintenance:manage"
                  type="submit"
                  disabled={save.isPending}
                >
                  {save.isPending && <Spinner data-icon="inline-start" />}
                  {save.isPending ? 'Saving…' : 'Save'}
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
