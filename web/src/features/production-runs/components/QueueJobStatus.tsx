import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import type { QueueJobRowResponse } from '@/lib/api/generated/endpoints.schemas';
import { formatDateTime } from '@/lib/formatDateTime';
import { QueueTableCell } from './QueueTableSection';

export function QueueJobStatus({
  job,
  children,
}: {
  job: QueueJobRowResponse;
  children?: ReactNode;
}) {
  const timestamp = job.endedAtUtc ?? job.startedAtUtc;
  return (
    <QueueTableCell className="flex flex-col items-start justify-center gap-1 whitespace-normal">
      <Badge
        variant={
          job.status === 'Failed'
            ? 'destructive'
            : job.status === 'Printing'
              ? 'default'
              : 'secondary'
        }
      >
        {job.status}
      </Badge>
      {timestamp && (
        <time dateTime={timestamp} className="text-xs text-muted-foreground">
          {job.endedAtUtc ? 'Ended' : 'Started'} {formatDateTime(timestamp)}
        </time>
      )}
      {children}
    </QueueTableCell>
  );
}
