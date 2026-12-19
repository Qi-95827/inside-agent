import { useCallback, useEffect, useRef, useState } from 'react';
import {
  readerApi,
  type CompareResponse,
  type ReaderContentSlice,
  type ReaderRecordMeta,
  type ReaderRecordSummary,
  type SearchResponse
} from '../../../api/reader';

const SLICE_PAGE_BYTES = 32 * 1024;

interface UsePayloadRecordDataParams {
  open: boolean;
  runId: string;
  actionId: string;
  actionRevision: number;
  record: ReaderRecordSummary | null;
  compareLeftActionId?: string | null;
  activeTab: 'payload' | 'search' | 'compare';
  onResetView: () => void;
}

/**
 * 载荷模态框异步数据 Hook：
 * - 统一管理 meta / 分片 / 检索 / 对比与 copy 提示定时器；
 * - 全部请求与剪贴板回调严格受单调递增 epochRef + AbortController 保护。
 */
export function usePayloadRecordData({
  open,
  runId,
  actionId,
  actionRevision,
  record,
  compareLeftActionId,
  activeTab,
  onResetView
}: UsePayloadRecordDataParams) {
  const [meta, setMeta] = useState<ReaderRecordMeta | null>(null);
  const [slices, setSlices] = useState<ReaderContentSlice[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [searchLiteral, setSearchLiteral] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchRes, setSearchRes] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState('');

  const [hideUnchanged, setHideUnchanged] = useState(false);
  const [compareBusy, setCompareBusy] = useState(false);
  const [compareRes, setCompareRes] = useState<CompareResponse | null>(null);
  const [compareError, setCompareError] = useState('');

  const [copyFeedback, setCopyFeedback] = useState<'parsed' | 'raw' | 'failed' | null>(null);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const sliceAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const compareAbortRef = useRef<AbortController | null>(null);
  const copyNoticeTimerRef = useRef<number | null>(null);

  const clearCopyTimer = useCallback(() => {
    if (copyNoticeTimerRef.current !== null) {
      window.clearTimeout(copyNoticeTimerRef.current);
      copyNoticeTimerRef.current = null;
    }
  }, []);

  const cleanupAndReset = useCallback(() => {
    epochRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    sliceAbortRef.current?.abort();
    sliceAbortRef.current = null;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    compareAbortRef.current?.abort();
    compareAbortRef.current = null;
    clearCopyTimer();
    setCopyFeedback(null);
    setMeta(null);
    setSlices([]);
    setLoading(false);
    setError('');
    setSearchBusy(false);
    setSearchRes(null);
    setSearchError('');
    setCompareBusy(false);
    setCompareRes(null);
    setCompareError('');
  }, [clearCopyTimer]);

  useEffect(() => {
    if (!open || !record) {
      cleanupAndReset();
      return;
    }
    onResetView();
    const epoch = ++epochRef.current;
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    setError('');
    setSlices([]);
    void (async () => {
      try {
        const metaRes = await readerApi.recordMeta(
          runId,
          record.recordId,
          { revision: record.revision, limit: 100 },
          { signal: ctrl.signal }
        );
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setMeta(metaRes);
        if (metaRes.captureState === 'TOMBSTONED' || metaRes.captureState === 'WRITING') {
          setLoading(false);
          return;
        }
        const firstSlice = await readerApi.recordContent(
          runId,
          record.recordId,
          { revision: record.revision, startByte: '0', maxBytes: SLICE_PAGE_BYTES },
          { signal: ctrl.signal }
        );
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setSlices([firstSlice]);
      } catch (err) {
        if (ctrl.signal.aborted || epoch !== epochRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === epochRef.current && !ctrl.signal.aborted) setLoading(false);
      }
    })();

    return () => {
      cleanupAndReset();
    };
  }, [open, runId, record, cleanupAndReset, onResetView]);

  const loadNextSlice = useCallback(async () => {
    if (!record || slices.length === 0) return;
    const last = slices[slices.length - 1];
    if (last.atStoredEnd) return;
    const epoch = epochRef.current;
    sliceAbortRef.current?.abort();
    const ctrl = new AbortController();
    sliceAbortRef.current = ctrl;
    setLoading(true);
    try {
      const nextSlice = await readerApi.recordContent(
        runId,
        record.recordId,
        {
          revision: record.revision,
          startByte: last.endByte,
          maxBytes: SLICE_PAGE_BYTES,
          cursor: last.nextCursor ?? undefined
        },
        { signal: ctrl.signal }
      );
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      setSlices(prev => [...prev, nextSlice]);
    } catch (err) {
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (epoch === epochRef.current && !ctrl.signal.aborted) setLoading(false);
    }
  }, [record, runId, slices]);

  const runSearch = useCallback(
    async (cursor?: string | null) => {
      if (!record || !searchLiteral.trim()) return;
      const epoch = epochRef.current;
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearchBusy(true);
      setSearchError('');
      try {
        const res = await readerApi.search(
          runId,
          {
            recordId: record.recordId,
            revision: record.revision,
            literal: searchLiteral,
            cursor: cursor ?? null,
            limit: 50
          },
          { signal: ctrl.signal }
        );
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setSearchRes(prev =>
          cursor && prev
            ? {
                ...res,
                hits: [...prev.hits, ...res.hits],
                scannedRanges: [...prev.scannedRanges, ...res.scannedRanges]
              }
            : res
        );
      } catch (err) {
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setSearchError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === epochRef.current && !ctrl.signal.aborted) setSearchBusy(false);
      }
    },
    [record, runId, searchLiteral]
  );

  const runCompare = useCallback(
    async (onlyChanged: boolean) => {
      if (!compareLeftActionId) return;
      const epoch = epochRef.current;
      compareAbortRef.current?.abort();
      const ctrl = new AbortController();
      compareAbortRef.current = ctrl;
      setCompareBusy(true);
      setCompareError('');
      try {
        const res = await readerApi.compare(
          runId,
          {
            left: { actionId: compareLeftActionId },
            right: { actionId, revision: actionRevision },
            hideUnchanged: onlyChanged
          },
          { signal: ctrl.signal }
        );
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setCompareRes(res);
      } catch (err) {
        if (epoch !== epochRef.current || ctrl.signal.aborted) return;
        setCompareError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === epochRef.current && !ctrl.signal.aborted) setCompareBusy(false);
      }
    },
    [runId, compareLeftActionId, actionId, actionRevision]
  );

  useEffect(() => {
    if (open && activeTab === 'compare' && compareLeftActionId && !compareRes) {
      void runCompare(hideUnchanged);
    }
  }, [open, activeTab, compareLeftActionId, compareRes, hideUnchanged, runCompare]);

  const copyPayload = useCallback(
    async (kind: 'parsed' | 'raw', payload: string) => {
      const epoch = epochRef.current;
      clearCopyTimer();
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(payload);
        } else {
          throw new Error('clipboard_unavailable');
        }
        if (epoch !== epochRef.current) return;
        setCopyFeedback(kind);
      } catch {
        if (epoch !== epochRef.current) return;
        setCopyFeedback('failed');
      }
      if (epoch !== epochRef.current) return;
      copyNoticeTimerRef.current = window.setTimeout(() => {
        if (epoch !== epochRef.current) return;
        setCopyFeedback(null);
        copyNoticeTimerRef.current = null;
      }, 2000);
    },
    [clearCopyTimer]
  );

  return {
    meta,
    slices,
    loading,
    error,
    searchLiteral,
    setSearchLiteral,
    searchBusy,
    searchRes,
    searchError,
    hideUnchanged,
    setHideUnchanged,
    compareBusy,
    compareRes,
    compareError,
    copyFeedback,
    loadNextSlice,
    runSearch,
    runCompare,
    copyPayload
  };
}
