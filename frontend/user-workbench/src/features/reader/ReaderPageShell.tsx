import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Drawer,
  Stack,
  Typography,
  useMediaQuery
} from '@mui/material';
import { Eye, PanelRight } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  readerApi,
  type ReaderActionDetail,
  type ReaderActionSummary,
  type ReaderOverview,
  type ReaderRecordSummary,
  type ReaderRelationEdge,
  type ReaderRelationsResponse,
  type TeachingCard,
  type TeachingFocus,
  type RunMechanismIndex
} from '../../api/reader';
import { initialReaderState, readerReducer, type ReadingAnchor } from './readerReducer';
import { useAuth } from '../auth/AuthGate';
import { useI18n } from '../../i18n/I18nProvider';
import ReaderTopIsland, { type ReaderNavTab } from './ReaderTopIsland';
import StageStepper from './StageStepper';
import ActionRail from './ActionRail';
import StepCausalCard from './StepCausalCard';
import ReaderInspectorPane from './ReaderInspectorPane';
import MechanismIndexView from './MechanismIndexView';
import PayloadReaderModal, { type PayloadReaderViewMode } from './PayloadReaderModal';
import PendingCommandBar from './PendingCommandBar';
import ExperimentLabView from './ExperimentLabView';
import ResultTrailBar from './ResultTrailBar';
import TeachingContrastPanel, { type TeachingMaterialOpenRequest } from './TeachingContrastPanel';

interface Props {
  runId: string;
  initialOverview?: ReaderOverview | null;
  liveLastRunSeq?: number | null;
  streamConnected?: boolean;
  onSwitchToClassic: () => void;
}

const TERMINAL_PHASES = new Set([
  'COMPLETED',
  'FAILED',
  'LIMITED',
  'CANCELLED',
  'BLOCKED',
  'INTERRUPTED'
]);

function buildAnchor(
  accountEpoch: number,
  runId: string,
  action: ReaderActionSummary,
  view: ReadingAnchor['view'] = 'STEP',
  fieldRecord?: { recordId: string; revision: number; blockId?: string | null } | null
): ReadingAnchor {
  return {
    accountEpoch,
    runId,
    scope: action.scope,
    actionId: action.actionId,
    actionRevision: action.revision,
    field: fieldRecord
      ? {
          recordId: fieldRecord.recordId,
          revision: fieldRecord.revision,
          blockId: fieldRecord.blockId ?? null
        }
      : null,
    view,
    source: action.kind,
    focusKey: `${action.actionId}:${fieldRecord?.blockId ?? 'root'}`,
    offset: 0
  };
}

/**
 * InsideAgent 2.0 因果阅读器主壳层（对齐 Figma F03–F09 与 04 §1–4）：
 *
 * <p>核心不变量：
 * - FOLLOW / PIN 严格解耦：主动选步、看模块、追源、对比、实验时固定阅读位，新实时事件不夺回焦点；
 * - SSE 断流降级轮询兜底：运行处于非终态且 SSE 断开时自动每 2.5s 刷新，终态立即停止；
 * - 全部异步详情与关系请求携带 epoch + AbortController，切步/切运行/切账号立即作废旧结果；
 * - ≥1280px 三栏并排（左侧目录 / 中间因果卡 / 右侧浮空检视）；<1280px 检视收口至 Drawer。
 */
export default function ReaderPageShell({
  runId,
  initialOverview = null,
  liveLastRunSeq = null,
  streamConnected = true,
  onSwitchToClassic
}: Props) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const auth = useAuth() as { user?: { id?: string; username?: string } } | null;
  const user = auth?.user ?? null;
  const identity = user?.id ?? user?.username ?? '';
  const accountEpoch = useMemo(
    () => identity.split('').reduce((v, ch) => (Math.imul(v, 31) + ch.charCodeAt(0)) | 0, 0),
    [identity]
  );

  const isWideThreeCol = useMediaQuery('(min-width: 1280px)');
  const [navTab, setNavTab] = useState<ReaderNavTab>('run');
  const [mechFocusTopic, setMechFocusTopic] = useState<string | null>(null);
  const [drawerInspectorOpen, setDrawerInspectorOpen] = useState(false);
  const [pendingDrawerOpen, setPendingDrawerOpen] = useState(false);

  const [state, dispatch] = useReducer(readerReducer, undefined, () =>
    initialReaderState(runId, accountEpoch)
  );
  const requestEpochRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  const prevLiveSeqRef = useRef<number | null>(liveLastRunSeq);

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

  const [payloadModal, setPayloadModal] = useState<{
    open: boolean;
    record: ReaderRecordSummary | null;
    blockId?: string;
    initialTab: 'payload' | 'search' | 'compare';
    preferredViewMode?: PayloadReaderViewMode;
    actionId?: string;
    actionRevision?: number;
  }>({ open: false, record: null, initialTab: 'payload' });

  const [experimentPreset, setExperimentPreset] = useState<'E01' | 'E02'>('E01');
  const [contrastOpen, setContrastOpen] = useState(false);
  const [contrastFocus, setContrastFocus] = useState<TeachingFocus>({ kind: 'OUTCOME' });
  const [contrastSession, setContrastSession] = useState(0);
  const [activeTeachingCard, setActiveTeachingCard] = useState<TeachingCard | null>(null);
  const [teachingAssisted, setTeachingAssisted] = useState<Set<string>>(() => new Set());
  const contrastLauncherRef = useRef<HTMLButtonElement | null>(null);
  // 只有从对照卡上的实验入口离开时才记录返回目标；返回时恢复同一动作的 S05，而不是旧的总览焦点。
  const contrastReturnFocusRef = useRef<TeachingFocus | null>(null);
  const inspectorDismissedRef = useRef(false);

  // 「跟着这份结果」跨轮真实数据追踪状态与独立生命周期守卫
  const [resultTrail, setResultTrail] = useState<{
    active: boolean;
    loading: boolean;
    error: string;
    anchorActionId: string | null;
    actionIds: string[];
    onlyTrail: boolean;
  }>({
    active: false,
    loading: false,
    error: '',
    anchorActionId: null,
    actionIds: [],
    onlyTrail: false
  });
  const trailEpochRef = useRef(0);
  const trailAbortRef = useRef<AbortController | null>(null);

  const clearResultTrail = useCallback(() => {
    trailEpochRef.current += 1;
    trailAbortRef.current?.abort();
    trailAbortRef.current = null;
    setResultTrail({
      active: false,
      loading: false,
      error: '',
      anchorActionId: null,
      actionIds: [],
      onlyTrail: false
    });
  }, []);

  useEffect(() => {
    return () => {
      trailEpochRef.current += 1;
      trailAbortRef.current?.abort();
      trailAbortRef.current = null;
    };
  }, []);

  const [accessLost, setAccessLost] = useState(false);
  useEffect(() => {
    setAccessLost(false);
    const revoke = (event: Event) => {
      if ((event as CustomEvent).detail !== encodeURIComponent(runId)) return;
      setAccessLost(true);
      requestEpochRef.current += 1;
      detailAbortRef.current?.abort();
      clearResultTrail();
      setSelectedDetail(null);
      setRelations(null);
      setPayloadModal({ open: false, record: null, initialTab: 'payload' });
      setExperimentPreset('E01');
      setContrastOpen(false);
      setActiveTeachingCard(null);
      contrastReturnFocusRef.current = null;
      inspectorDismissedRef.current = false;
      setTeachingAssisted(new Set());
      dispatch({ type: 'RESET_FOR_RUN', runId, accountEpoch });
      queryClient.removeQueries({
        predicate: q =>
          q.queryKey[0] === 'reader' && q.queryKey[2] === identity && q.queryKey[4] === runId
      });
    };
    window.addEventListener('reader-access-lost', revoke);
    return () => window.removeEventListener('reader-access-lost', revoke);
  }, [identity, accountEpoch, runId, queryClient, clearResultTrail]);

  // 切换运行或账号变化时清理所有状态与在途请求
  useEffect(() => {
    requestEpochRef.current += 1;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    clearResultTrail();
    dispatch({ type: 'RESET_FOR_RUN', runId, accountEpoch });
    setNavTab('run');
    setMechFocusTopic(null);
    setDrawerInspectorOpen(false);
    setPendingDrawerOpen(false);
    setSelectedDetail(null);
    setDetailError('');
    setSelectedOccurrenceId(null);
    setRelations(null);
    setRelationsError('');
    setPayloadModal({ open: false, record: null, initialTab: 'payload' });
    setExperimentPreset('E01');
    setContrastOpen(false);
    setActiveTeachingCard(null);
    contrastReturnFocusRef.current = null;
    inspectorDismissedRef.current = false;
    setContrastFocus({ kind: 'OUTCOME' });
    setTeachingAssisted(new Set());
  }, [runId, accountEpoch, identity, clearResultTrail]);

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

  const allActions = actionsQuery.data?.items ?? overview?.actionsPage?.items;
  const branches = useMemo(
    () => Array.from(new Set(['main', ...(allActions ?? []).map(x => x.scope.branchId || 'main')])),
    [allActions]
  );
  const actions = useMemo(
    () =>
      state.activeBranch === 'main'
        ? (allActions ?? [])
        : (allActions ?? []).filter(x => x.scope.branchId === state.activeBranch),
    [state.activeBranch, allActions]
  );

  // 实时水位推进：FOLLOW 模式自动跟随最新动作；PIN 模式仅增加 unseenStepsSincePin
  useEffect(() => {
    if (accessLost || liveLastRunSeq === null) return;
    if (prevLiveSeqRef.current !== null && liveLastRunSeq > prevLiveSeqRef.current) {
      dispatch({ type: 'LIVE_WATERMARK_ADVANCED' });
    }
    prevLiveSeqRef.current = liveLastRunSeq;
    void overviewQuery.refetch();

    void mechanismsQuery.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveLastRunSeq]);

  useEffect(() => {
    if (actions.length === 0) return;
    const latest = actions[actions.length - 1];
    if (state.mode === 'FOLLOW' && !state.current) {
      dispatch({
        type: 'FOLLOW_LIVE',
        anchor: buildAnchor(accountEpoch, runId, latest)
      });
    } else if (state.mode === 'FOLLOW' && state.current?.actionId !== latest.actionId) {
      dispatch({
        type: 'FOLLOW_LIVE',
        anchor: buildAnchor(accountEpoch, runId, latest)
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions]);

  const selectedActionId = state.current?.actionId ?? actions[actions.length - 1]?.actionId ?? null;

  const selectedActionIndex = useMemo(
    () => actions.findIndex(a => a.actionId === selectedActionId),
    [actions, selectedActionId]
  );

  const selectedAction =
    selectedActionIndex >= 0 ? actions[selectedActionIndex] : (actions[actions.length - 1] ?? null);

  const previousAction = selectedActionIndex > 0 ? actions[selectedActionIndex - 1] : null;
  const nextAction =
    selectedActionIndex >= 0 && selectedActionIndex < actions.length - 1
      ? actions[selectedActionIndex + 1]
      : null;

  const prevModelCallAction = useMemo(() => {
    if (selectedActionIndex <= 0) return null;
    for (let i = selectedActionIndex - 1; i >= 0; i -= 1) {
      const a = actions[i],
        s = selectedAction?.scope;
      if (
        a.kind === 'MODEL_CALL' &&
        s &&
        a.scope.agentId === s.agentId &&
        a.scope.branchId === s.branchId &&
        a.scope.nodeId === s.nodeId &&
        a.scope.attemptId === s.attemptId
      )
        return a;
    }
    return null;
  }, [actions, selectedActionIndex, selectedAction]);

  // 加载当前选中动作详情（带 epoch 与 AbortController 防竞态）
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
        if (epoch === requestEpochRef.current) {
          setDetailLoading(false);
        }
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

  const handleSelectAction = useCallback(
    (action: ReaderActionSummary, pushToStack = true) => {
      setNavTab('run');
      dispatch({
        type: 'SELECT_ACTION',
        anchor: buildAnchor(accountEpoch, runId, action),
        pushToStack
      });
    },
    [accountEpoch, runId]
  );

  const handleFollowLive = useCallback(() => {
    const latest = actions[actions.length - 1];
    dispatch({
      type: 'FOLLOW_LIVE',
      pushCurrent: true,
      anchor: latest ? buildAnchor(accountEpoch, runId, latest) : undefined
    });
  }, [actions, accountEpoch, runId]);

  const handlePopBack = useCallback(() => {
    dispatch({ type: 'POP_BACK' });
    setNavTab('run');
  }, []);

  const pin = () => {
    if (selectedAction && state.mode === 'FOLLOW') handleSelectAction(selectedAction, false);
  };
  const handleTraceDirection = async (direction: 'UPSTREAM' | 'DOWNSTREAM') => {
    pin();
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
      if (epoch === requestEpochRef.current) {
        setRelationsLoading(false);
      }
    }
  };

  // 修复 A2 遗留 P1：严格按方向取跳转目标（UPSTREAM -> edge.from，DOWNSTREAM -> edge.to）
  const handleJumpToEndpoint = (direction: 'UPSTREAM' | 'DOWNSTREAM', edge: ReaderRelationEdge) => {
    const endpoint = direction === 'UPSTREAM' ? edge.from : edge.to;
    const matched = actions.find(
      act =>
        act.actionId === endpoint.sourceId ||
        (endpoint.sourceKind === 'MODEL_CALL' &&
          act.kind === 'MODEL_CALL' &&
          act.args.modelCallId === endpoint.sourceId &&
          act.args.dispatchOrdinal === endpoint.dispatchOrdinal) ||
        (endpoint.sourceKind === 'TOOL_CALL' &&
          act.kind === 'TOOL_EXECUTION' &&
          act.args.toolCallId === endpoint.sourceId)
    );
    if (matched) {
      handleSelectAction(matched, true);
    }
  };

  const handleJumpToActionId = useCallback(
    (actionId: string) => {
      const target = actions.find(a => a.actionId === actionId);
      if (target) {
        handleSelectAction(target, true);
      }
    },
    [actions, handleSelectAction]
  );

  const selectedOccurrence = useMemo(() => {
    const list = selectedDetail?.modules ?? [];
    if (list.length === 0) return null;
    return list.find(m => m.occurrenceId === selectedOccurrenceId) ?? list[0];
  }, [selectedDetail, selectedOccurrenceId]);

  const activeMechanismDef = useMemo(() => {
    if (!selectedOccurrence || !mechanismsQuery.data) return null;
    return (
      mechanismsQuery.data.items.find(i => i.definition.moduleKey === selectedOccurrence.moduleKey)
        ?.definition ?? null
    );
  }, [selectedOccurrence, mechanismsQuery.data]);

  const handleRefreshAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['reader'] });
  }, [queryClient]);

  const launcherFocus: TeachingFocus =
    selectedAction && selectedAction.kind !== 'OUTCOME'
      ? { kind: 'ACTION', actionId: selectedAction.actionId }
      : { kind: 'OUTCOME' };

  const openContrast = (focus: TeachingFocus) => {
    pin();
    contrastReturnFocusRef.current = null;
    setContrastFocus(focus);
    setContrastSession(value => value + 1);
    setContrastOpen(true);
    if (isWideThreeCol && !inspectorDismissedRef.current) {
      setDrawerInspectorOpen(true);
    }
  };

  const closeContrast = useCallback(() => {
    contrastReturnFocusRef.current = null;
    setContrastOpen(false);
    setActiveTeachingCard(null);
    window.requestAnimationFrame(() => contrastLauncherRef.current?.focus());
  }, []);

  const handleActiveCardChange = useCallback((card: TeachingCard | null) => {
    setActiveTeachingCard(card);
  }, []);

  // 「跟着这份结果」：并发查询上下游已验证边（仅使用 confirmed），绝不按文本相似猜边。
  const handleFollowResultTrail = useCallback(async () => {
    pin();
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
      const matchAction = (endpoint: ReaderRelationEdge['from']) =>
        actions.find(
          act =>
            act.actionId === endpoint.sourceId ||
            (endpoint.sourceKind === 'MODEL_CALL' &&
              act.kind === 'MODEL_CALL' &&
              act.args.modelCallId === endpoint.sourceId &&
              act.args.dispatchOrdinal === endpoint.dispatchOrdinal) ||
            (endpoint.sourceKind === 'TOOL_CALL' &&
              act.kind === 'TOOL_EXECUTION' &&
              act.args.toolCallId === endpoint.sourceId)
        );
      for (const edge of [...(upRes.confirmed ?? []), ...(downRes.confirmed ?? [])]) {
        const fromAct = matchAction(edge.from);
        const toAct = matchAction(edge.to);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, selectedDetail, selectedAction, actions, t]);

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
        handleJumpToActionId(resultTrail.actionIds[nextIdx]);
      }
    },
    [resultTrail.actionIds, selectedAction, handleJumpToActionId]
  );

  const handleOpenTeachingMaterial = (request: TeachingMaterialOpenRequest) => {
    pin();
    const placeholder: ReaderRecordSummary = {
      recordId: request.recordId,
      revision: request.revision,
      sourceKind: '',
      sourceId: '',
      dispatchOrdinal: 0,
      direction: request.direction ?? '',
      representation: '',
      format: '',
      captureState: '',
      maskVersion: '',
      storedBytes: '0',
      blocks: []
    };
    setPayloadModal({
      open: true,
      record: placeholder,
      blockId: request.blockId ?? undefined,
      initialTab: 'payload',
      preferredViewMode: request.preferredViewMode,
      actionId: request.actionId,
      actionRevision: request.actionRevision
    });
  };

  const handleTeachingAssisted = useCallback((key: string) => {
    setTeachingAssisted(previous => {
      if (previous.has(key)) return previous;
      const next = new Set(previous);
      next.add(key);
      return next;
    });
  }, []);

  const handleTeachingReauthorize = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['reader'] });
  }, [queryClient]);

  const handleContrastAction = useCallback(
    (actionId: string) => {
      setContrastOpen(false);
      handleJumpToActionId(actionId);
      window.requestAnimationFrame(() => contrastLauncherRef.current?.focus());
    },
    [handleJumpToActionId]
  );

  if (overviewQuery.isLoading && !overview) {
    return (
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ height: '100%', alignItems: 'center', justifyContent: 'center', p: 4 }}
      >
        <CircularProgress size={20} />
        <Typography variant="body2" color="text.secondary">
          {t('reader.loadingOverview')}
        </Typography>
      </Stack>
    );
  }

  if (
    accessLost ||
    overviewQuery.isError ||
    actionsQuery.isError ||
    (mechanismsQuery.isError && !mechanismsQuery.data && !overview)
  ) {
    return (
      <Box sx={{ maxWidth: 680, mx: 'auto', p: 3 }}>
        <Alert
          severity="warning"
          action={
            <Button size="small" color="inherit" onClick={onSwitchToClassic}>
              {t('reader.switchToClassic')}
            </Button>
          }
        >
          {t('reader.overviewUnavailable')}
        </Alert>
      </Box>
    );
  }

  const workspaceSummary = overview?.workspaceScope?.fileScopes?.length
    ? `${overview.workspaceScope.writeEnabled ? t('reader.scopeWritable') : t('reader.scopeReadonly')} · ${overview.workspaceScope.fileScopes.join(', ')}`
    : t('reader.scopeDefault');

  const stages = overview?.capabilities?.planStages ?? [];
  const pendingItems = overview?.pending ?? [];

  const inspectorNode = (
    <ReaderInspectorPane
      action={selectedAction}
      detail={selectedDetail}
      selectedOccurrence={selectedOccurrence}
      mechanismDef={activeMechanismDef}
      teachingCard={contrastOpen ? activeTeachingCard : null}
      onOpenMechanisms={topicKey => {
        setMechFocusTopic(topicKey ?? null);
        setNavTab('mechanisms');
        setDrawerInspectorOpen(false);
      }}
      onInspectRecord={rec => {
        setPayloadModal({ open: true, record: rec, initialTab: 'payload' });
        setDrawerInspectorOpen(false);
      }}
    />
  );

  return (
    <Box
      data-testid="reader-page-shell"
      sx={{
        maxWidth: 1440,
        width: '100%',
        minWidth: 0,
        mx: 'auto',
        px: { xs: 1.5, sm: 2.5 },
        py: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: 2
      }}
    >
      {/* 1. 顶部液态玻璃任务岛 */}
      <ReaderTopIsland
        goal={overview?.goal || ''}
        phase={overview?.phase || 'UNKNOWN'}
        workspaceSummary={workspaceSummary}
        navTab={navTab}
        onChangeTab={tab => {
          contrastReturnFocusRef.current = null;
          setContrastOpen(false);
          setActiveTeachingCard(null);
          if (tab !== 'run') pin();
          setNavTab(tab);
        }}
        pendingCount={pendingItems.length}
        onOpenPending={() => setPendingDrawerOpen(v => !v)}
        onSwitchToClassic={onSwitchToClassic}
      />

      {/* 2. 真实运行控制与待办面板（非终态或存在待办时可展开） */}
      {(pendingDrawerOpen || pendingItems.length > 0) && overview && (
        <PendingCommandBar
          runId={runId}
          phase={overview.phase}
          lastRunSeq={overview.lastRunSeq}
          pending={pendingItems}
          onRefreshOverview={handleRefreshAll}
        />
      )}

      {/* 3. 主视图分流：运行 / 实验 / 机制索引 */}
      {navTab === 'run' && (
        <>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1.5,
              flexWrap: 'wrap',
              '& > :first-of-type': { flex: '1 1 auto', minWidth: 0 }
            }}
          >
            <StageStepper
              stages={stages}
              activeNodeId={selectedAction?.scope?.nodeId}
              runPhase={overview?.phase || 'UNKNOWN'}
              mode={state.mode}
              unseenStepsSincePin={state.unseenStepsSincePin}
              stackLength={state.stack.length}
              streamConnected={streamConnected}
              onSelectStage={nodeId => {
                setContrastOpen(false);
                const target = actions.find(a => a.scope?.nodeId === nodeId);
                if (target) handleSelectAction(target, true);
              }}
              onSelectOutcome={() => {
                setContrastOpen(false);
                const outcome =
                  actions.find(a => a.kind === 'OUTCOME') ?? actions[actions.length - 1];
                if (outcome) handleSelectAction(outcome, true);
              }}
              onFollowLive={handleFollowLive}
              onPopBack={handlePopBack}
            />

            {!drawerInspectorOpen && (
              <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<PanelRight size={14} />}
                  onClick={() => {
                    pin();
                    setDrawerInspectorOpen(true);
                  }}
                  data-testid="open-mobile-inspector"
                  sx={{ borderRadius: '10px' }}
                >
                  {t('reader.inspectorTitle')}
                </Button>
              </Stack>
            )}
          </Box>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: 'minmax(0,1fr)',
                md:
                  isWideThreeCol && drawerInspectorOpen
                    ? '235px minmax(0,1fr) 300px'
                    : 'minmax(248px, 23%) minmax(0,1fr)'
              },
              gap: 2,
              alignItems: 'start'
            }}
          >
            {/* 左栏：动作目录 */}
            <ActionRail
              actions={actions}
              selectedActionId={selectedAction?.actionId}
              branches={branches}
              activeBranch={state.activeBranch}
              trailActionIds={trailIdSet}
              trailFilterOnly={resultTrail.active && resultTrail.onlyTrail}
              onSelectBranch={branch => {
                setContrastOpen(false);
                setActiveTeachingCard(null);
                dispatch({ type: 'SET_BRANCH', branch });
              }}
              onSelectAction={act => {
                setContrastOpen(false);
                setActiveTeachingCard(null);
                handleSelectAction(act, true);
              }}
              onOpenMechanisms={() => {
                pin();
                setContrastOpen(false);
                setActiveTeachingCard(null);
                setMechFocusTopic(null);
                setNavTab('mechanisms');
              }}
            />

            {/* 中栏：单步因果阅读主卡 / 2.2 可选教学对照 */}
            <Box sx={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              {resultTrail.active && (
                <ResultTrailBar
                  loading={resultTrail.loading}
                  error={resultTrail.error}
                  actionIds={resultTrail.actionIds}
                  selectedActionId={selectedAction?.actionId}
                  onlyTrail={resultTrail.onlyTrail}
                  onPrev={() => navigateTrailStep(-1)}
                  onNext={() => navigateTrailStep(1)}
                  onToggleFilter={() =>
                    setResultTrail(prev => ({ ...prev, onlyTrail: !prev.onlyTrail }))
                  }
                  onClear={clearResultTrail}
                />
              )}
              {overview?.capabilities?.teachingContrastV1 && (
                <Stack
                  direction="row"
                  spacing={1}
                  useFlexGap
                  sx={{ flexWrap: 'wrap', gap: 1 }}
                  data-testid="teaching-launcher"
                >
                  <Button
                    ref={contrastLauncherRef}
                    variant={contrastOpen ? 'contained' : 'outlined'}
                    size="small"
                    startIcon={<Eye size={15} />}
                    aria-expanded={contrastOpen}
                    onClick={() => openContrast(launcherFocus)}
                    data-testid="teaching-open"
                    sx={{ minHeight: 44, borderRadius: '10px' }}
                  >
                    {t(
                      launcherFocus.kind === 'OUTCOME'
                        ? 'teaching.ui.openContrast'
                        : 'teaching.ui.openCurrentContrast'
                    )}
                  </Button>
                  {launcherFocus.kind !== 'OUTCOME' && (
                    <Button
                      variant="text"
                      size="small"
                      onClick={() => openContrast({ kind: 'OUTCOME' })}
                      data-testid="teaching-open-outcome"
                      sx={{ minHeight: 44, borderRadius: '10px' }}
                    >
                      {t('teaching.ui.openOutcome')}
                    </Button>
                  )}
                </Stack>
              )}
              {contrastOpen && overview?.capabilities?.teachingContrastV1 ? (
                <TeachingContrastPanel
                  key={`${contrastFocus.kind}:${contrastFocus.kind === 'ACTION' ? contrastFocus.actionId : contrastFocus.kind === 'BRANCH' ? contrastFocus.branchId : ''}:${contrastSession}`}
                  runId={runId}
                  identity={identity}
                  accountEpoch={accountEpoch}
                  initialFocus={contrastFocus}
                  selectedAction={selectedAction}
                  activeBranch={state.activeBranch}
                  modalOpen={payloadModal.open}
                  canCompareRound={Boolean(prevModelCallAction)}
                  onOpenCompareRound={() => {
                    pin();
                    const rec =
                      selectedDetail?.records?.find(r => r.direction === 'INPUT') ??
                      selectedDetail?.records?.[0] ??
                      null;
                    if (rec) {
                      setPayloadModal({ open: true, record: rec, initialTab: 'compare' });
                    }
                  }}
                  assistedKeys={teachingAssisted}
                  onAssisted={handleTeachingAssisted}
                  onClose={closeContrast}
                  onOpenMaterial={handleOpenTeachingMaterial}
                  onOpenAction={handleContrastAction}
                  onReauthorize={handleTeachingReauthorize}
                  onActiveCardChange={handleActiveCardChange}
                  onExperiment={(experiment, actionId) => {
                    contrastReturnFocusRef.current = { kind: 'ACTION', actionId };
                    setExperimentPreset(experiment === 'E02' ? 'E02' : 'E01');
                    setContrastOpen(false);
                    setActiveTeachingCard(null);
                    handleJumpToActionId(actionId);
                    setNavTab('experiments');
                  }}
                />
              ) : (
                <StepCausalCard
                  key={selectedAction?.actionId}
                  template={overview?.capabilities?.lessonTemplateId ?? undefined}
                  actions={actions}
                  context={
                    mechanismsQuery.data?.items
                      .flatMap(item => item.occurrences ?? [])
                      .find(
                        o =>
                          selectedAction?.kind === 'MODEL_CALL' &&
                          o.actionId === selectedActionId &&
                          o.contextDetails &&
                          Object.keys(o.contextDetails).length
                      )?.contextDetails
                  }
                  onExperiment={() => {
                    pin();
                    setNavTab('experiments');
                  }}
                  action={selectedAction}
                  detail={selectedDetail}
                  loading={detailLoading}
                  error={detailError}
                  selectedOccurrenceId={selectedOccurrence?.occurrenceId ?? null}
                  relations={relations}
                  relationsDirection={relationsDirection}
                  relationsLoading={relationsLoading}
                  relationsError={relationsError}
                  previousAction={previousAction}
                  nextAction={nextAction}
                  canCompareRound={Boolean(prevModelCallAction)}
                  onSelectModule={occ => {
                    pin();
                    setSelectedOccurrenceId(occ.occurrenceId);
                    setDrawerInspectorOpen(true);
                  }}
                  onInspectRecord={(rec, blockId) => {
                    pin();
                    setPayloadModal({ open: true, record: rec, blockId, initialTab: 'payload' });
                  }}
                  onTraceDirection={dir => void handleTraceDirection(dir)}
                  onJumpToEndpoint={handleJumpToEndpoint}
                  onSelectStep={act => handleSelectAction(act, true)}
                  onOpenCompare={() => {
                    pin();
                    const rec = selectedDetail?.records?.find(r => r.direction === 'INPUT') ?? null;
                    if (rec) {
                      setPayloadModal({ open: true, record: rec, initialTab: 'compare' });
                    }
                  }}
                  onFollowResultTrail={() => void handleFollowResultTrail()}
                  resultTrailLoading={resultTrail.loading}
                />
              )}
            </Box>

            {/* 右栏：桌面端固定浮空玻璃检视片 */}
            {isWideThreeCol && drawerInspectorOpen && (
              <Box sx={{ minWidth: 0 }}>
                <Button
                  onClick={() => {
                    inspectorDismissedRef.current = true;
                    setDrawerInspectorOpen(false);
                  }}
                >
                  {t('common.close')}
                </Button>
                {inspectorNode}
              </Box>
            )}
          </Box>

          <Drawer
            anchor="right"
            open={!isWideThreeCol && drawerInspectorOpen}
            onClose={() => setDrawerInspectorOpen(false)}
            sx={{ zIndex: theme => theme.zIndex.modal + 10 }}
            slotProps={{
              paper: {
                sx: {
                  width: { xs: '90vw', sm: 360 },
                  p: 1.5,
                  bgcolor: 'var(--wb-canvas)',
                  backgroundImage: 'none'
                }
              }
            }}
          >
            <Box data-testid="reader-inspector">
              <Button
                size="small"
                variant="text"
                onClick={() => setDrawerInspectorOpen(false)}
                data-testid="reader-close-drawer-btn"
                sx={{ mb: 1 }}
              >
                {t('common.close')}
              </Button>
              {inspectorNode}
            </Box>
          </Drawer>
        </>
      )}

      {navTab === 'mechanisms' && (
        <MechanismIndexView
          actions={actions}
          currentId={selectedActionId}
          index={mechanismsQuery.data ?? null}
          loading={mechanismsQuery.isLoading}
          initialTopicKey={mechFocusTopic}
          onJumpToAction={handleJumpToActionId}
          onBackToStep={() => setNavTab('run')}
        />
      )}

      {navTab === 'experiments' && (
        <ExperimentLabView
          runId={runId}
          actions={actions}
          selectedActionId={selectedAction?.actionId}
          initialPresetKind={experimentPreset}
          onJumpToAction={handleJumpToActionId}
          onBackToStep={() => {
            const returnFocus = contrastReturnFocusRef.current;
            contrastReturnFocusRef.current = null;
            setNavTab('run');
            if (returnFocus) {
              setContrastFocus(returnFocus);
              setContrastSession(value => value + 1);
              setContrastOpen(true);
            }
          }}
        />
      )}

      {/* 完整真实交互数据阅读器弹窗 */}
      <PayloadReaderModal
        open={payloadModal.open}
        runId={runId}
        actionId={payloadModal.actionId ?? selectedAction?.actionId ?? ''}
        actionRevision={payloadModal.actionRevision ?? selectedAction?.revision ?? 1}
        record={payloadModal.record}
        compareLeftActionId={prevModelCallAction?.actionId ?? null}
        initialBlockId={payloadModal.blockId}
        initialTab={payloadModal.initialTab}
        preferredViewMode={payloadModal.preferredViewMode}
        onClose={() => setPayloadModal({ open: false, record: null, initialTab: 'payload' })}
      />
    </Box>
  );
}
