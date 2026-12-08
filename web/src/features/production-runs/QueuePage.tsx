/** biome-ignore-all lint/a11y/useSemanticElements: ARIA table elements allow independently scrolling, virtualized row groups with a shared column header. */
/** biome-ignore-all lint/a11y/useFocusableInteractive: This is a static table, not an interactive grid; links and action buttons provide keyboard access. */
import { useQueryClient } from '@tanstack/react-query';
import { GripVerticalIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { DataTableSearch } from '@/components/data-table/DataTableSearch';
import {
  DataTableTabCount,
  DataTableTabsList,
  DataTableToolbar,
} from '@/components/data-table/DataTableToolbar';
import { EmptyState, ErrorState } from '@/components/empty-state/EmptyState';
import { Page } from '@/components/page/Page';
import { PageHeader } from '@/components/page-header/PageHeader';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsTrigger } from '@/components/ui/tabs';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { extractErrorDetail } from '@/lib/api/extractErrorDetail';
import type {
  ListQueueJobsResponse,
  QueueJobRowResponse,
} from '@/lib/api/generated/endpoints.schemas';
import {
  getOpenFarmApiEndpointsPrintJobsListQueueJobsEndpointQueryKey,
  useOpenFarmApiEndpointsPrintJobsListQueueJobsEndpoint,
  useOpenFarmApiEndpointsPrintJobsReorderPrintJobEndpoint,
} from '@/lib/api/generated/print-jobs/print-jobs';
import { useOpenFarmApiEndpointsPrintersListFleetEndpoint } from '@/lib/api/generated/printers/printers';
import { BackfillManager } from './components/BackfillManager';
import { ExternalPrintCells } from './components/ExternalPrintCells';
import { JobMatchingDialog } from './components/JobMatchingDialog';
import { JobSendDetail, JobSendLabel } from './components/JobSendProgress';
import {
  QueueJobActions,
  type RemoteAction,
} from './components/QueueJobActions';
import { QueueJobStatus } from './components/QueueJobStatus';
import {
  QUEUE_COLUMN_COUNT,
  QUEUE_COLUMNS,
  QUEUE_HEADERS,
  QueueTableCell,
  QueueTableSection,
} from './components/QueueTableSection';
import { TargetThumbnail } from './components/TargetPicker';
import { useProductionHub } from './hooks/useProductionHub';

const STATUSES = [
  { value: 'Queued', label: 'Queued' },
  { value: 'InProgress', label: 'In progress' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Cancelled', label: 'Cancelled' },
  { value: 'Failed', label: 'Failed' },
];
const GROUPS = ['queue', 'backfill', 'external'] as const;
type Group = (typeof GROUPS)[number];
const PAGE_PARAM = {
  queue: 'page',
  backfill: 'backfillPage',
  external: 'externalPage',
};
const SIZE_PARAM = {
  queue: 'pageSize',
  backfill: 'backfillPageSize',
  external: 'externalPageSize',
};
const DEFAULT_PAGE_SIZE = 50;
const REPLACE_FILTERS = { replace: true, preventScrollReset: true };

function readPage(params: URLSearchParams, group: Group) {
  const page = Number(params.get(PAGE_PARAM[group]));
  // Keep the API offset within the signed 32-bit range at every supported size.
  return Number.isInteger(page) && page > 0 && page * 100 <= 2_147_483_647
    ? page
    : 1;
}

function readPageSize(params: URLSearchParams, group: Group) {
  const size = Number(params.get(SIZE_PARAM[group]));
  return [10, 25, 50, 100].includes(size) ? size : DEFAULT_PAGE_SIZE;
}

function setPageParam(params: URLSearchParams, group: Group, page: number) {
  if (page === 1) params.delete(PAGE_PARAM[group]);
  else params.set(PAGE_PARAM[group], String(page));
}

function resetPages(params: URLSearchParams) {
  for (const group of GROUPS) params.delete(PAGE_PARAM[group]);
}

function setSearchParam(params: URLSearchParams, search: string) {
  if (search.trim()) params.set('q', search);
  else params.delete('q');
}

const LABELS = {
  queue: 'Finite jobs',
  backfill: 'Backfill jobs',
  external: 'Printer-started prints',
};
const DESCRIPTIONS = {
  queue: 'Fixed production quantity',
  backfill: 'Unlimited production demand',
  external: 'Started on the printer, not from OpenFarm',
};
// Prints started on the printer are never queued or cancelled.
const EXTERNAL_HIDDEN_STATUSES = ['Queued', 'Cancelled'];
/** One virtualized table, with independently paged finite and backfill sections. */
export function QueuePage() {
  const queryClient = useQueryClient();
  const finiteScrollRef = useRef<HTMLDivElement>(null);
  const backfillScrollRef = useRef<HTMLDivElement>(null);
  const externalScrollRef = useRef<HTMLDivElement>(null);
  const resetScroll = useCallback(() => {
    finiteScrollRef.current?.scrollTo?.(0, 0);
    backfillScrollRef.current?.scrollTo?.(0, 0);
    externalScrollRef.current?.scrollTo?.(0, 0);
  }, []);
  const [params, setParams] = useSearchParams();
  const { search: queueSearch } = useLocation();
  const status =
    STATUSES.find(({ value }) => value === params.get('tab'))?.value ??
    'Queued';
  const search = params.get('q') ?? '';
  const [searchDraft, setSearchDraft] = useState({
    value: search,
    applied: search,
  });
  if (searchDraft.applied !== search)
    setSearchDraft({ value: search, applied: search });
  const debouncedSearch = useDebouncedValue(searchDraft.value, 250);
  const [backfillCollapsedOverride, setBackfillCollapsedOverride] = useState<
    boolean | null
  >(null);
  const [externalCollapsedOverride, setExternalCollapsedOverride] = useState<
    boolean | null
  >(null);
  const pageSizes = {
    queue: readPageSize(params, 'queue'),
    backfill: readPageSize(params, 'backfill'),
    external: readPageSize(params, 'external'),
  };
  const pages = {
    queue: readPage(params, 'queue'),
    backfill: readPage(params, 'backfill'),
    external: readPage(params, 'external'),
  };
  const [dragged, setDragged] = useState<{
    jobId: string;
    group: Group;
  } | null>(null);
  const [pending, setPending] = useState<
    Record<string, { action: RemoteAction; status: string }>
  >({});
  useProductionHub((jobId, observedStatus) =>
    setPending((previous) => {
      if (!previous[jobId] || previous[jobId].status === observedStatus)
        return previous;
      const next = { ...previous };
      delete next[jobId];
      return next;
    }),
  );
  const queueFilters = { status, search, includeMatching: false };
  const finiteQuery = useOpenFarmApiEndpointsPrintJobsListQueueJobsEndpoint({
    ...queueFilters,
    view: 'queue',
    page: pages.queue,
    pageSize: pageSizes.queue,
  });
  const backfillQuery = useOpenFarmApiEndpointsPrintJobsListQueueJobsEndpoint({
    ...queueFilters,
    view: 'backfill',
    page: pages.backfill,
    pageSize: pageSizes.backfill,
  });
  const externalQuery = useOpenFarmApiEndpointsPrintJobsListQueueJobsEndpoint({
    ...queueFilters,
    view: 'external',
    page: pages.external,
    pageSize: pageSizes.external,
  });
  const scrollRefs = {
    queue: finiteScrollRef,
    backfill: backfillScrollRef,
    external: externalScrollRef,
  };
  const queries = {
    queue: finiteQuery,
    backfill: backfillQuery,
    external: externalQuery,
  };
  const finiteData = finiteQuery.data?.data as
    | ListQueueJobsResponse
    | undefined;
  const backfillData = backfillQuery.data?.data as
    | ListQueueJobsResponse
    | undefined;
  const externalData = externalQuery.data?.data as
    | ListQueueJobsResponse
    | undefined;
  const dataByGroup = {
    queue: finiteData,
    backfill: backfillData,
    external: externalData,
  };
  const backfillCollapsed =
    backfillCollapsedOverride ?? (backfillData?.totalCount ?? 0) === 0;
  const externalCollapsed =
    externalCollapsedOverride ?? (externalData?.totalCount ?? 0) === 0;
  const showExternal = !EXTERNAL_HIDDEN_STATUSES.includes(status);
  const sectionGroups = GROUPS.filter(
    (group) => group !== 'external' || showExternal,
  );
  const printers =
    useOpenFarmApiEndpointsPrintersListFleetEndpoint().data?.data?.printers ??
    [];
  const canReorder =
    status === 'Queued' && !search.trim() && !searchDraft.value.trim();
  const reorder = useOpenFarmApiEndpointsPrintJobsReorderPrintJobEndpoint({
    mutation: {
      onSuccess: () =>
        queryClient.invalidateQueries({
          queryKey:
            getOpenFarmApiEndpointsPrintJobsListQueueJobsEndpointQueryKey(),
        }),
      onError: async (error) =>
        toast.error(await extractErrorDetail(error, 'Could not reorder job.')),
    },
  });

  const finiteTotal = finiteQuery.isFetching
    ? undefined
    : finiteData?.totalCount;
  const backfillTotal = backfillQuery.isFetching
    ? undefined
    : backfillData?.totalCount;
  const externalTotal = externalQuery.isFetching
    ? undefined
    : externalData?.totalCount;

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (debouncedSearch === searchDraft.value && debouncedSearch !== search) {
      setSearchParam(next, debouncedSearch);
      resetPages(next);
      resetScroll();
    } else {
      // A removal or live transition can invalidate the last page in a section.
      const totals = {
        queue: finiteTotal,
        backfill: backfillTotal,
        external: externalTotal,
      };
      for (const group of GROUPS) {
        const total = totals[group];
        if (total === undefined) continue;
        const last = Math.max(
          1,
          Math.ceil(total / readPageSize(params, group)),
        );
        if (readPage(params, group) > last) setPageParam(next, group, last);
      }
    }
    if (next.toString() !== params.toString()) setParams(next, REPLACE_FILTERS);
  }, [
    params,
    setParams,
    search,
    searchDraft.value,
    debouncedSearch,
    finiteTotal,
    backfillTotal,
    externalTotal,
    resetScroll,
  ]);

  function changeTab(nextStatus: string) {
    const next = new URLSearchParams(params);
    if (nextStatus === 'Queued') next.delete('tab');
    else next.set('tab', nextStatus);
    setSearchParam(next, searchDraft.value);
    resetPages(next);
    setDragged(null);
    setParams(next, REPLACE_FILTERS);
    resetScroll();
  }

  function changePage(group: Group, page: number, size?: number) {
    const next = new URLSearchParams(params);
    setPageParam(next, group, page);
    if (size === DEFAULT_PAGE_SIZE) next.delete(SIZE_PARAM[group]);
    else if (size !== undefined) next.set(SIZE_PARAM[group], String(size));
    setParams(next, REPLACE_FILTERS);
    scrollRefs[group].current?.scrollTo?.(0, 0);
  }
  function count(value: string) {
    if (
      finiteQuery.isError ||
      backfillQuery.isError ||
      externalQuery.isError ||
      !finiteQuery.data ||
      !backfillData ||
      !externalData
    )
      return undefined;
    const statuses = value === 'InProgress' ? ['Printing', 'Paused'] : [value];
    return GROUPS.reduce(
      (total, group) =>
        total +
        statuses.reduce(
          (sum, s) => sum + (dataByGroup[group]?.statusCounts?.[s] ?? 0),
          0,
        ),
      0,
    );
  }
  function move(jobId: string, afterJobId: string | null) {
    if (canReorder && !reorder.isPending)
      reorder.mutate({ id: jobId, data: { afterJobId } });
  }
  function pendingAction(job: QueueJobRowResponse) {
    const request = pending[job.jobId ?? ''];
    return request?.status === job.status ? request.action : null;
  }

  return (
    <Page className="min-h-0 flex-1">
      <PageHeader
        title="Queue"
        action={<BackfillManager />}
        description="Finite, backfill and printer-started jobs · status updates live."
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <Tabs
          className="min-h-0 flex-1 gap-4"
          value={status}
          onValueChange={changeTab}
        >
          <DataTableToolbar
            search={
              <DataTableSearch
                label="Search jobs by part name"
                placeholder="Search jobs by part name…"
                value={searchDraft.value}
                onValueChange={(value) => {
                  setSearchDraft({ value, applied: search });
                  setDragged(null);
                }}
              />
            }
          >
            <DataTableTabsList aria-label="Job status">
              {STATUSES.map(({ value, label }) => (
                <TabsTrigger key={value} value={value}>
                  {label}
                  <DataTableTabCount count={count(value)} />
                </TabsTrigger>
              ))}
            </DataTableTabsList>
          </DataTableToolbar>
          <TabsContent
            value={status}
            className="flex min-h-0 flex-1 flex-col gap-4"
          >
            <div className="flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden rounded-md border">
              <div
                role="table"
                aria-label="Queue"
                aria-colcount={QUEUE_COLUMN_COUNT}
                className="flex min-h-0 min-w-[900px] flex-1 flex-col text-sm"
              >
                <div role="rowgroup" className="shrink-0 bg-muted">
                  <div
                    role="row"
                    className="grid h-10"
                    style={{ gridTemplateColumns: QUEUE_COLUMNS }}
                  >
                    {QUEUE_HEADERS.map((label) => (
                      <div
                        role="columnheader"
                        key={label}
                        className="flex items-center px-2 font-medium"
                      >
                        {label}
                      </div>
                    ))}
                  </div>
                </div>
                <div
                  className="grid min-h-0 flex-1"
                  style={{
                    gridTemplateRows: [
                      'minmax(0,5fr)',
                      backfillCollapsed ? 'auto' : 'minmax(0,3fr)',
                      ...(showExternal
                        ? [externalCollapsed ? 'auto' : 'minmax(0,3fr)']
                        : []),
                    ].join(' '),
                  }}
                >
                  {sectionGroups.map((group) => {
                    const query = queries[group];
                    const data = dataByGroup[group];
                    return (
                      <QueueTableSection
                        key={group}
                        label={LABELS[group]}
                        collapsed={
                          group === 'backfill'
                            ? backfillCollapsed
                            : group === 'external' && externalCollapsed
                        }
                        onToggle={
                          group === 'backfill'
                            ? () =>
                                setBackfillCollapsedOverride(!backfillCollapsed)
                            : group === 'external'
                              ? () =>
                                  setExternalCollapsedOverride(
                                    !externalCollapsed,
                                  )
                              : undefined
                        }
                        description={DESCRIPTIONS[group]}
                        jobs={data?.items ?? []}
                        totalCount={data?.totalCount ?? 0}
                        page={pages[group]}
                        pageSize={pageSizes[group]}
                        onPageSizeChange={(size) => changePage(group, 1, size)}
                        isFetching={query.isFetching}
                        isError={query.isError}
                        isLoading={query.isLoading}
                        scrollRef={scrollRefs[group]}
                        onPageChange={(page) => changePage(group, page)}
                        feedback={
                          query.isLoading ? (
                            <Skeleton className="h-32 w-full" />
                          ) : query.isError ? (
                            <ErrorState
                              bordered={false}
                              size="sm"
                              title={`Could not load ${LABELS[group].toLowerCase()}`}
                              onRetry={() => query.refetch()}
                            />
                          ) : (
                            <EmptyState
                              bordered={false}
                              size="sm"
                              title={
                                search
                                  ? 'No jobs match search'
                                  : `No ${LABELS[group].toLowerCase()}`
                              }
                              description={
                                group === 'external'
                                  ? 'Prints started on the printer appear here.'
                                  : 'Try another status or send a Part or Assembly to queue.'
                              }
                            />
                          )
                        }
                        rowProps={(job) => ({
                          draggable:
                            canReorder &&
                            job.status === 'Queued' &&
                            !job.dispatchedPrinterId &&
                            !reorder.isPending,
                          onDragStart: () =>
                            job.jobId &&
                            setDragged({ jobId: job.jobId, group }),
                          onDragEnd: () => setDragged(null),
                          onDragOver: (event) => {
                            if (
                              job.status === 'Queued' &&
                              !job.dispatchedPrinterId &&
                              dragged?.group === group &&
                              canReorder
                            )
                              event.preventDefault();
                          },
                          onDrop: (event) => {
                            event.preventDefault();
                            if (
                              job.jobId &&
                              !job.dispatchedPrinterId &&
                              dragged?.group === group &&
                              dragged.jobId !== job.jobId
                            )
                              move(dragged.jobId, job.jobId);
                            setDragged(null);
                          },
                        })}
                        renderRow={(job) => {
                          const request = pendingAction(job);
                          const printerId =
                            job.dispatchedPrinterId ?? job.pinnedPrinterId;
                          const printer = printers.find(
                            (p) => p.id === printerId,
                          );
                          if (job.source === 'External')
                            return (
                              <ExternalPrintCells
                                job={job}
                                printerName={printer?.name}
                                queueSearch={queueSearch}
                              />
                            );
                          return (
                            <>
                              <QueueTableCell className="flex items-center gap-2 whitespace-normal">
                                {canReorder && !job.dispatchedPrinterId && (
                                  <GripVerticalIcon
                                    aria-hidden
                                    className="size-4 shrink-0 text-muted-foreground"
                                  />
                                )}
                                <TargetThumbnail
                                  kind="Part"
                                  thumbnailBase64={job.thumbnailBase64}
                                />
                                <div className="min-w-0">
                                  <Link
                                    to={`/jobs/${job.jobId}`}
                                    state={{ queueSearch }}
                                    className="font-medium hover:underline"
                                  >
                                    {job.partName}
                                  </Link>
                                  {job.productionRunId && (
                                    <Link
                                      to={`/production-runs/${job.productionRunId}`}
                                      className="mt-0.5 block text-xs text-muted-foreground hover:underline"
                                    >
                                      {job.runDisplayLabel}
                                    </Link>
                                  )}
                                </div>
                              </QueueTableCell>
                              <QueueTableCell className="flex items-center tabular-nums">
                                {job.plateQuantity ?? '—'}
                              </QueueTableCell>
                              <QueueTableCell className="flex flex-col items-start justify-center gap-0.5 whitespace-normal">
                                {printerId ? (
                                  <Link
                                    className="hover:underline"
                                    to={`/printers/${printerId}`}
                                  >
                                    {printer?.name ?? 'Unknown printer'}
                                  </Link>
                                ) : (
                                  <span className="text-muted-foreground">
                                    {job.status === 'Queued'
                                      ? 'Automatic assignment'
                                      : 'No printer recorded'}
                                  </span>
                                )}
                                {job.pinnedPrinterId &&
                                  !job.dispatchedPrinterId && (
                                    <span className="text-xs text-muted-foreground">
                                      Pinned
                                    </span>
                                  )}
                                <JobMatchingDialog jobId={job.jobId ?? ''} />
                                {job.lastBlockReason && (
                                  <span
                                    className="line-clamp-2 text-status-attention text-xs"
                                    title={job.lastBlockReason}
                                  >
                                    Last attempt failed: {job.lastBlockReason}
                                  </span>
                                )}
                              </QueueTableCell>
                              <QueueJobStatus job={job}>
                                {job.status === 'Queued' && (
                                  <>
                                    <span className="text-xs text-muted-foreground empty:hidden">
                                      <JobSendLabel
                                        jobId={job.jobId ?? ''}
                                        fallback={
                                          job.phase === 'Starting' ||
                                          job.dispatchedPrinterId
                                            ? job.lastBlockReason
                                              ? 'Waiting for printer to start'
                                              : 'Dispatching…'
                                            : ''
                                        }
                                      />
                                    </span>
                                    <JobSendDetail jobId={job.jobId ?? ''} />
                                  </>
                                )}
                                {request && (
                                  <span
                                    role="status"
                                    className="text-xs text-muted-foreground"
                                  >
                                    {request === 'pause'
                                      ? 'Pause'
                                      : request === 'resume'
                                        ? 'Resume'
                                        : 'Cancel'}{' '}
                                    requested…
                                  </span>
                                )}
                              </QueueJobStatus>
                              <QueueTableCell className="flex items-center justify-end">
                                <QueueJobActions
                                  job={job}
                                  printers={printers}
                                  onMoveToTop={
                                    canReorder && !reorder.isPending
                                      ? () => job.jobId && move(job.jobId, null)
                                      : undefined
                                  }
                                  pending={request}
                                  onPendingChange={(action) =>
                                    job.jobId &&
                                    setPending((previous) => ({
                                      ...previous,
                                      [job.jobId ?? '']: {
                                        action,
                                        status: job.status ?? '',
                                      },
                                    }))
                                  }
                                />
                              </QueueTableCell>
                            </>
                          );
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </Page>
  );
}
