import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readerApi, type ReaderOverview, type RunMechanismIndex } from '../../../api/reader';

const TERMINAL_PHASES = new Set([
  'COMPLETED',
  'FAILED',
  'LIMITED',
  'CANCELLED',
  'BLOCKED',
  'INTERRUPTED'
]);

interface UseReaderQueriesParams {
  runId: string;
  identity: string;
  accountEpoch: number;
  locale: string;
  activeBranch: string;
  accessLost: boolean;
  initialOverview: ReaderOverview | null;
  liveLastRunSeq: number | null;
  streamConnected: boolean;
  t: (key: string) => string;
  onWatermarkAdvance: () => void;
}

/** 封装阅读器概览、全量分页动作与机制索引查询（含实时水位刷新与断流降级轮询）。 */
export function useReaderQueries({
  runId,
  identity,
  accountEpoch,
  locale,
  activeBranch,
  accessLost,
  initialOverview,
  liveLastRunSeq,
  streamConnected,
  t,
  onWatermarkAdvance
}: UseReaderQueriesParams) {
  const prevLiveSeqRef = useRef<number | null>(liveLastRunSeq);

  const overviewQuery = useQuery<ReaderOverview>({
    queryKey: ['reader', 'overview', identity, accountEpoch, runId],
    queryFn: ({ signal }) => readerApi.overview(runId, { limit: 200 }, { signal }),
    initialData: initialOverview ?? undefined,
    enabled: !accessLost && Boolean(runId),
    refetchInterval: query => {
      const phase = query.state.data?.phase;
      if (!phase || TERMINAL_PHASES.has(phase)) return false;
      return streamConnected ? 8000 : 2500;
    }
  });
  const overview = overviewQuery.data ?? null;

  const actionsQuery = useQuery({
    queryKey: [
      'reader',
      'actions',
      identity,
      accountEpoch,
      runId,
      overview?.lastRunSeq,
      overview?.evidenceVersion ?? '0'
    ],
    queryFn: async ({ signal }) => {
      const first =
        overview?.actionsPage && !overview.actionsPage.prev
          ? overview.actionsPage
          : await readerApi.actions(runId, { limit: 200 }, { signal });
      const items = first.items.slice();
      let cursor = first.next;
      const seen = new Set<string>();
      while (cursor && !signal.aborted) {
        if (seen.has(cursor)) throw new Error(t('reader.overviewUnavailable'));
        seen.add(cursor);
        const page = await readerApi.actions(runId, { limit: 200, cursor }, { signal });
        if (
          page.snapshot?.lastRunSeq !== first.snapshot?.lastRunSeq ||
          page.snapshot?.evidenceVersion !== first.snapshot?.evidenceVersion
        )
          throw new Error(t('reader.overviewUnavailable'));
        items.push(...page.items);
        cursor = page.next;
      }
      return { ...first, items, next: null };
    },
    enabled: !accessLost && Boolean(runId)
  });

  const mechanismsQuery = useQuery<RunMechanismIndex>({
    queryKey: [
      'reader',
      'mechanisms',
      identity,
      accountEpoch,
      runId,
      locale,
      overview?.evidenceVersion ?? '0'
    ],
    queryFn: ({ signal }) => readerApi.mechanisms(runId, locale, { signal }),
    enabled: !accessLost && Boolean(runId)
  });

  useEffect(() => {
    if (accessLost || liveLastRunSeq === null) return;
    if (prevLiveSeqRef.current !== null && liveLastRunSeq > prevLiveSeqRef.current) {
      onWatermarkAdvance();
    }
    prevLiveSeqRef.current = liveLastRunSeq;
    void overviewQuery.refetch();
    void mechanismsQuery.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveLastRunSeq]);

  const allActions = actionsQuery.data?.items ?? overview?.actionsPage?.items;
  const branches = useMemo(
    () => Array.from(new Set(['main', ...(allActions ?? []).map(x => x.scope.branchId || 'main')])),
    [allActions]
  );
  const actions = useMemo(
    () =>
      activeBranch === 'main'
        ? (allActions ?? [])
        : (allActions ?? []).filter(x => x.scope.branchId === activeBranch),
    [activeBranch, allActions]
  );

  return { overviewQuery, overview, actionsQuery, mechanismsQuery, branches, actions };
}
