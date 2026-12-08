import { Link } from 'react-router';
import type { QueueJobRowResponse } from '@/lib/api/generated/endpoints.schemas';
import { QueueJobStatus } from './QueueJobStatus';
import { QueueTableCell } from './QueueTableSection';

/** Cells for a print the printer started itself: no units, queue slot or actions. */
export function ExternalPrintCells({
  job,
  printerName,
  queueSearch,
}: {
  job: QueueJobRowResponse;
  printerName?: string;
  queueSearch: string;
}) {
  const printerId = job.dispatchedPrinterId;
  return (
    <>
      <QueueTableCell className="flex items-center whitespace-normal">
        <Link
          to={`/jobs/${job.jobId}`}
          state={{ queueSearch }}
          className="font-medium hover:underline"
        >
          {job.partName}
        </Link>
      </QueueTableCell>
      <QueueTableCell className="flex items-center text-muted-foreground">
        —
      </QueueTableCell>
      <QueueTableCell className="flex items-center whitespace-normal">
        {printerId ? (
          <Link className="hover:underline" to={`/printers/${printerId}`}>
            {printerName ?? 'Unknown printer'}
          </Link>
        ) : (
          <span className="text-muted-foreground">Printer removed</span>
        )}
      </QueueTableCell>
      <QueueJobStatus job={job} />
      <QueueTableCell />
    </>
  );
}
