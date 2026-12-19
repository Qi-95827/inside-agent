import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readerApi, type ReaderActionDetail, type ReaderActionSummary } from '../../../api/reader';
import { matchEndpointAction } from './readerShellHelpers';

interface ResultTrailState {
  active: boolean;
  loading: boolean;
  error: string;
  anchorActionId: string | null;
  actionIds: string[];
  onlyTrail: boolean;
}

const INITIAL_TRAIL_STATE: ResultTrailState = {
  active: false,
  loading: false,
  error: '',
  anchorActionId: null,
  actionIds: [],
  onlyTrail: false
};

interface UseResultTrailParams {
  runId: string;
  actions: ReaderActionSummary[];
  selectedAction: ReaderActionSummary | null;
  selectedDetail: ReaderActionDetail | null;
  t: (key: string) => string;
  onPin: () => void;
  onJumpToActionId: (actionId: string) => void;
}

/**
 * 「跟着这份结果」跨轮真实数据追踪 Hook：
 * - 并发调用 UPSTREAM/DOWNSTREAM relations 接口，严格只消费 confirmed 验证边；
 * - 独立 trailEpochRef + trailAbortRef 防快速切换、切运行/账号、撤权及卸载迟到回调。
 */
export function useResultTrail({
  runId,
  actions,
  selectedAction,
  selectedDetail,
  t,
  onPin,
  onJumpToActionId
}: UseResultTrailParams) {
  const [resultTrail, setResultTrail] = useState<ResultTrailState>(INITIAL_TRAIL_STATE);
  const trailEpochRef = useRef(0);
  const trailAbortRef = useRef<AbortController | null>(null);

  const clearResultTrail = useCallback(() => {
    trailEpochRef.current += 1;
    trailAbortRef.current?.abort();
    trailAbortRef.current = null;
    setResultTrail(INITIAL_TRAIL_STATE);
  }, []);

  useEffect(() => {
    return () => {
      trailEpochRef.current += 1;
      trailAbortRef.current?.abort();
      trailAbortRef.current = null;
    };
  }, []);

  const followResultTrail = useCallback(async () => {
    onPin();
    const records = selectedDetail?.records ?? [];
    const primaryRecord =
      records.find(r => r.direction === 'RESULT' || r.direction === 'OUTPUT') ?? records[0];
    if (!primaryRecord || !selectedAction) return;

    trailAbortRef.current?.abort();
    const ctrl = new AbortController();
    trailAbortRef.current = ctrl;
    const epoch = ++trailEpochRef.current;

    const anchorActionId = selectedAction.actionId;
    const blockId =
      primaryRecord.blocks?.find(b => b.sourceToolCallId)?.blockId ??
      primaryRecord.blocks?.[0]?.blockId ??
      null;

    setResultTrail({
      active: true,
      loading: true,
      error: '',
      anchorActionId,
      actionIds: [anchorActionId],
      onlyTrail: false
    });

    try {
      const anchor = {
        recordId: primaryRecord.recordId,
        revision: primaryRecord.revision,
        blockId
      };
      const [upRes, downRes] = await Promise.all([
        readerApi.relations(runId, { anchor, direction: 'UPSTREAM' }, { signal: ctrl.signal }),
        readerApi.relations(runId, { anchor, direction: 'DOWNSTREAM' }, { signal: ctrl.signal })
      ]);
      if (epoch !== trailEpochRef.current || ctrl.signal.aborted) return;

      const hitIds = new Set<string>([anchorActionId]);
      for (const edge of [...(upRes.confirmed ?? []), ...(downRes.confirmed ?? [])]) {
        const fromAct = matchEndpointAction(actions, edge.from);
        const toAct = matchEndpointAction(actions, edge.to);
        if (fromAct) hitIds.add(fromAct.actionId);
        if (toAct) hitIds.add(toAct.actionId);
      }
      const ordered = actions.map(a => a.actionId).filter(id => hitIds.has(id));
      setResultTrail({
        active: true,
        loading: false,
        error: '',
        anchorActionId,
        actionIds: ordered.length > 0 ? ordered : [anchorActionId],
        onlyTrail: false
      });
    } catch {
      if (epoch !== trailEpochRef.current || ctrl.signal.aborted) return;
      setResultTrail({
        active: true,
        loading: false,
        error: t('reader.trail.error'),
        anchorActionId,
        actionIds: [anchorActionId],
        onlyTrail: false
      });
    }
  }, [runId, selectedDetail, selectedAction, actions, t, onPin]);

  const trailIdSet = useMemo(
    () =>
      resultTrail.active && resultTrail.actionIds.length > 1
        ? new Set(resultTrail.actionIds)
        : undefined,
    [resultTrail.active, resultTrail.actionIds]
  );

  const navigateTrailStep = useCallback(
    (delta: -1 | 1) => {
      if (resultTrail.actionIds.length <= 1) return;
      const curIdx = selectedAction ? resultTrail.actionIds.indexOf(selectedAction.actionId) : -1;
      const nextIdx = curIdx + delta;
      if (nextIdx >= 0 && nextIdx < resultTrail.actionIds.length) {
        onJumpToActionId(resultTrail.actionIds[nextIdx]);
      }
    },
    [resultTrail.actionIds, selectedAction, onJumpToActionId]
  );

  const toggleOnlyTrail = useCallback(() => {
    setResultTrail(prev => ({ ...prev, onlyTrail: !prev.onlyTrail }));
  }, []);

  return {
    resultTrail,
    trailIdSet,
    clearResultTrail,
    followResultTrail,
    navigateTrailStep,
    toggleOnlyTrail
  };
}
