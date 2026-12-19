import { useCallback, useEffect, useRef, useState } from 'react';
import {
  readerApi,
  type ReaderActionDetail,
  type ReaderActionSummary,
  type ReaderRelationsResponse
} from '../../../api/reader';

interface UseReaderActionDetailParams {
  runId: string;
  identity: string;
  accessLost: boolean;
  selectedAction: ReaderActionSummary | null;
}

/**
 * 动作详情与单向因果关系加载 Hook：
 * - 全部请求携带 requestEpochRef + AbortController 防切步、切运行、切账号迟到回调。
 */
export function useReaderActionDetail({
  runId,
  identity,
  accessLost,
  selectedAction
}: UseReaderActionDetailParams) {
  const requestEpochRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);

  const [selectedDetail, setSelectedDetail] = useState<ReaderActionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [selectedOccurrenceId, setSelectedOccurrenceId] = useState<string | null>(null);

  const [relations, setRelations] = useState<ReaderRelationsResponse | null>(null);
  const [relationsDirection, setRelationsDirection] = useState<'UPSTREAM' | 'DOWNSTREAM'>(
    'UPSTREAM'
  );
  const [relationsLoading, setRelationsLoading] = useState(false);
  const [relationsError, setRelationsError] = useState('');

  const resetActionDetail = useCallback(() => {
    requestEpochRef.current += 1;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    setSelectedDetail(null);
    setDetailError('');
    setSelectedOccurrenceId(null);
    setRelations(null);
    setRelationsError('');
    setRelationsLoading(false);
  }, []);

  useEffect(() => {
    if (accessLost || !selectedAction) {
      setSelectedDetail(null);
      return;
    }
    detailAbortRef.current?.abort();
    const ctrl = new AbortController();
    detailAbortRef.current = ctrl;
    const epoch = ++requestEpochRef.current;

    setSelectedDetail(null);
    setRelationsLoading(false);
    setDetailLoading(true);
    setDetailError('');
    setRelations(null);
    setRelationsError('');

    void (async () => {
      try {
        const detail = await readerApi.actionDetail(
          runId,
          selectedAction.actionId,
          selectedAction.revision,
          { signal: ctrl.signal }
        );
        if (epoch !== requestEpochRef.current) return;
        setSelectedDetail(detail);
        setSelectedOccurrenceId(detail.modules?.[0]?.occurrenceId ?? null);
      } catch (err) {
        if (ctrl.signal.aborted || epoch !== requestEpochRef.current) return;
        setSelectedDetail(null);
        setDetailError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === requestEpochRef.current) setDetailLoading(false);
      }
    })();

    return () => {
      ctrl.abort();
    };
  }, [
    runId,
    identity,
    accessLost,
    selectedAction?.actionId,
    selectedAction?.revision,
    selectedAction
  ]);

  const traceDirection = useCallback(
    async (direction: 'UPSTREAM' | 'DOWNSTREAM') => {
      const records = selectedDetail?.records ?? [];
      const primaryRecord =
        records.find(r =>
          direction === 'UPSTREAM'
            ? r.direction === 'INPUT'
            : r.direction === 'RESULT' || r.direction === 'OUTPUT'
        ) ?? records[0];
      if (!primaryRecord || !selectedAction) return;
      const epoch = requestEpochRef.current;
      setRelationsDirection(direction);
      setRelationsLoading(true);
      setRelationsError('');
      try {
        const res = await readerApi.relations(runId, {
          anchor: {
            recordId: primaryRecord.recordId,
            revision: primaryRecord.revision,
            blockId:
              primaryRecord.blocks?.find(b => b.sourceToolCallId)?.blockId ??
              primaryRecord.blocks?.[0]?.blockId ??
              null
          },
          direction
        });
        if (epoch !== requestEpochRef.current) return;
        setRelations(res);
      } catch (err) {
        if (epoch !== requestEpochRef.current) return;
        setRelationsError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === requestEpochRef.current) setRelationsLoading(false);
      }
    },
    [runId, selectedDetail, selectedAction]
  );

  return {
    selectedDetail,
    detailLoading,
    detailError,
    selectedOccurrenceId,
    setSelectedOccurrenceId,
    relations,
    relationsDirection,
    relationsLoading,
    relationsError,
    resetActionDetail,
    traceDirection
  };
}
