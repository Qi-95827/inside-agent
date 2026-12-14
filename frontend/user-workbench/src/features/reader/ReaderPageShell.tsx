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
import { PanelRight } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  readerApi,
  type ReaderActionDetail,
  type ReaderActionSummary,
  type ReaderOverview,
  type ReaderRecordSummary,
  type ReaderRelationEdge,
  type ReaderRelationsResponse,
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
import PayloadReaderModal from './PayloadReaderModal';
import PendingCommandBar from './PendingCommandBar';
import ExperimentLabView from './ExperimentLabView';

interface Props {
  runId: string;
  initialOverview?: ReaderOverview | null;
  liveLastRunSeq?: number | null;
  streamConnected?: boolean;
  onSwitchToClassic: () => void;
}

const TERMINAL_PHASES = new Set(['COMPLETED', 'FAILED', 'LIMITED', 'CANCELLED']);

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
  const accountEpoch = user?.id ? user.id.length + user.id.charCodeAt(0) : 0;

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
    initialTab: 'payload' | 'search' | 'compare';
  }>({ open: false, record: null, initialTab: 'payload' });

  // 切换运行或账号变化时清理所有状态与在途请求
  useEffect(() => {
    requestEpochRef.current += 1;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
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
  }, [runId, accountEpoch]);

  const overviewQuery = useQuery<ReaderOverview>({
    queryKey: ['reader', 'overview', accountEpoch, runId],
    queryFn: ({ signal }) => readerApi.overview(runId, { limit: 200 }, { signal }),
    initialData: initialOverview ?? undefined,
    enabled: Boolean(runId),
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
      accountEpoch,
      runId,
      state.activeBranch,
      overview?.evidenceVersion ?? '0'
    ],
    queryFn: ({ signal }) =>
      readerApi.actions(runId, { branch: state.activeBranch, limit: 200 }, { signal }),
    enabled: Boolean(runId)
  });

  const mechanismsQuery = useQuery<RunMechanismIndex>({
    queryKey: [
      'reader',
      'mechanisms',
      accountEpoch,
      runId,
      locale,
      overview?.evidenceVersion ?? '0'
    ],
    queryFn: ({ signal }) => readerApi.mechanisms(runId, locale, { signal }),
    enabled: Boolean(runId)
  });

  const actions = useMemo(
    () => actionsQuery.data?.items ?? overview?.actionsPage?.items ?? [],
    [actionsQuery.data, overview]
  );

  // 实时水位推进：FOLLOW 模式自动跟随最新动作；PIN 模式仅增加 unseenStepsSincePin
  useEffect(() => {
    if (liveLastRunSeq === null) return;
    if (prevLiveSeqRef.current !== null && liveLastRunSeq > prevLiveSeqRef.current) {
      dispatch({ type: 'LIVE_WATERMARK_ADVANCED' });
    }
    prevLiveSeqRef.current = liveLastRunSeq;
    void overviewQuery.refetch();
    void actionsQuery.refetch();
    void mechanismsQuery.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveLastRunSeq]);

  useEffect(() => {
    if (actions.length === 0) return;
    const latest = actions[actions.length - 1];
    dispatch({ type: 'LIVE_WATERMARK_ADVANCED', latestActionId: latest.actionId });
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
      if (actions[i].kind === 'MODEL_CALL') return actions[i];
    }
    return null;
  }, [actions, selectedActionIndex]);

  // 加载当前选中动作详情（带 epoch 与 AbortController 防竞态）
  useEffect(() => {
    if (!selectedAction) {
      setSelectedDetail(null);
      return;
    }
    detailAbortRef.current?.abort();
    const ctrl = new AbortController();
    detailAbortRef.current = ctrl;
    const epoch = ++requestEpochRef.current;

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
  }, [runId, selectedAction?.actionId, selectedAction?.revision, selectedAction]);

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
      anchor: latest ? buildAnchor(accountEpoch, runId, latest) : undefined
    });
  }, [actions, accountEpoch, runId]);

  const handlePopBack = useCallback(() => {
    dispatch({ type: 'POP_BACK' });
    setNavTab('run');
  }, []);

  const handleTraceDirection = async (direction: 'UPSTREAM' | 'DOWNSTREAM') => {
    const primaryRecord = selectedDetail?.records?.[0];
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
          blockId: primaryRecord.blocks?.[0]?.blockId ?? null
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
    const matched = actions.find(act => {
      if (act.actionId === endpoint.sourceId) return true;
      if (act.args?.sourceId === endpoint.sourceId) return true;
      if (
        endpoint.providerToolCallId &&
        act.args?.providerToolCallId === endpoint.providerToolCallId
      ) {
        return true;
      }
      if (endpoint.sourceToolCallId && act.args?.sourceToolCallId === endpoint.sourceToolCallId) {
        return true;
      }
      if (
        endpoint.sourceKind === 'MODEL_CALL' &&
        act.kind === 'MODEL_CALL' &&
        Number(act.args?.dispatchOrdinal) === endpoint.dispatchOrdinal
      ) {
        return true;
      }
      return false;
    });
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

  if (overviewQuery.isError && !overview) {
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
        onChangeTab={tab => setNavTab(tab)}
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
          <StageStepper
            stages={stages}
            activeNodeId={selectedAction?.scope?.nodeId}
            runPhase={overview?.phase || 'UNKNOWN'}
            mode={state.mode}
            unseenStepsSincePin={state.unseenStepsSincePin}
            stackLength={state.stack.length}
            streamConnected={streamConnected}
            onSelectStage={nodeId => {
              const target = actions.find(a => a.scope?.nodeId === nodeId);
              if (target) handleSelectAction(target, true);
            }}
            onSelectOutcome={() => {
              const outcome =
                actions.find(a => a.kind === 'OUTCOME') ?? actions[actions.length - 1];
              if (outcome) handleSelectAction(outcome, true);
            }}
            onFollowLive={handleFollowLive}
            onPopBack={handlePopBack}
          />

          {!isWideThreeCol && (
            <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
              <Button
                size="small"
                variant="outlined"
                startIcon={<PanelRight size={14} />}
                onClick={() => setDrawerInspectorOpen(true)}
                data-testid="open-mobile-inspector"
                sx={{ borderRadius: '10px' }}
              >
                {t('reader.inspectorTitle')}
              </Button>
            </Stack>
          )}

          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: '1fr',
                md: isWideThreeCol ? '250px 1fr 320px' : '240px 1fr'
              },
              gap: 2,
              alignItems: 'start'
            }}
          >
            {/* 左栏：动作目录 */}
            <ActionRail
              actions={actions}
              selectedActionId={selectedAction?.actionId}
              branches={overview?.branches ?? ['main']}
              activeBranch={state.activeBranch}
              onSelectBranch={branch => dispatch({ type: 'SET_BRANCH', branch })}
              onSelectAction={act => handleSelectAction(act, true)}
              onOpenMechanisms={() => setNavTab('mechanisms')}
            />

            {/* 中栏：单步因果阅读主卡 */}
            <StepCausalCard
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
              onSelectModule={occ => setSelectedOccurrenceId(occ.occurrenceId)}
              onInspectRecord={rec =>
                setPayloadModal({ open: true, record: rec, initialTab: 'payload' })
              }
              onTraceDirection={dir => void handleTraceDirection(dir)}
              onJumpToEndpoint={handleJumpToEndpoint}
              onSelectStep={act => handleSelectAction(act, true)}
              onOpenContextTab={() => {
                setMechFocusTopic(null);
                setNavTab('mechanisms');
              }}
              onOpenCompare={() => {
                const rec = selectedDetail?.records?.[0] ?? null;
                if (rec) {
                  setPayloadModal({ open: true, record: rec, initialTab: 'compare' });
                }
              }}
            />

            {/* 右栏：桌面端固定浮空玻璃检视片 */}
            {isWideThreeCol && inspectorNode}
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
          onJumpToAction={handleJumpToActionId}
          onBackToStep={() => setNavTab('run')}
        />
      )}

      {/* 完整真实交互数据阅读器弹窗 */}
      <PayloadReaderModal
        open={payloadModal.open}
        runId={runId}
        actionId={selectedAction?.actionId ?? ''}
        actionRevision={selectedAction?.revision ?? 1}
        record={payloadModal.record}
        compareLeftActionId={prevModelCallAction?.actionId ?? null}
        initialTab={payloadModal.initialTab}
        onClose={() => setPayloadModal({ open: false, record: null, initialTab: 'payload' })}
      />
    </Box>
  );
}
