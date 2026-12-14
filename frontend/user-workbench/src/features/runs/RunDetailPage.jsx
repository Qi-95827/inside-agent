import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Drawer,
  Stack,
  Typography,
  useMediaQuery
} from '@mui/material';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import RunHeader from './RunHeader';
import LegacySampleRetiredView from './LegacySampleRetiredView';
import RunFlowGraph from '../workflows/RunFlowGraph';
import HandoffEdgeDrawer from './HandoffEdgeDrawer';
import HandoffEdgePanel from './HandoffEdgePanel';
import ToolApprovalDrawer from './ToolApprovalDrawer';
import RunReplayPanel from './RunReplayPanel';
import RunOutputsPanel from './RunOutputsPanel';
import RunListView from './RunListView';
import NodeInspector from './NodeInspector';
import FloatingGlassInspector from './FloatingGlassInspector';
import MicroscopeOverlay from './MicroscopeOverlay';
import { DESKTOP_MEDIA_QUERY } from '../../theme/breakpoints';
import RunDiagnosticsDrawer from './RunDiagnosticsDrawer';
import ExecutionTimelinePanel from '../checkpoints/ExecutionTimelinePanel';
import CheckpointTimeTravelPanel from '../checkpoints/CheckpointTimeTravelPanel';
import RunCompareDiffView from '../checkpoints/RunCompareDiffView';
import ExternalTraceSection from './ExternalTraceSection';
import ToolGatewayPanel from './glassbox/ToolGatewayPanel';
import ContextMicroscopePanel from './glassbox/ContextMicroscopePanel';
import AssemblyBlueprintPanel from './glassbox/AssemblyBlueprintPanel';
import CacheBillingPanel from './glassbox/CacheBillingPanel';
import SkillJitLedger from './glassbox/SkillJitLedger';
import SubagentLedgerPanel from './glassbox/SubagentLedgerPanel';
import HandoffEnvelopePanel from './glassbox/HandoffEnvelopePanel';
import ReActSwimlane from './glassbox/ReActSwimlane';
import HandoffEdgeMicroscopePanel from './HandoffEdgeMicroscopePanel';
import { latestAssemblyAttempt } from './glassbox/assemblyAttempt';
import RunShareMenu from './RunShareMenu';
import RunDiagnosticsBanner from './RunDiagnosticsBanner';
import RunSimpleSummaryBar from './RunSimpleSummaryBar';
import RunRoundsBar from './RunRoundsBar';
import {
  ensureValidTab,
  highestRunViewMode,
  isTabVisible,
  minimumModeForTab,
  normalizeRunViewMode,
  readRunViewMode,
  resolveBreakpointPolicy,
  resolveDeepLinkMode,
  visibleTabsForMode,
  writeRunViewMode
} from './runViewMode';
import EmptyState from '../../components/EmptyState';
import ErrorBoundary from '../../components/ErrorBoundary';
import SplitPane from '../../components/SplitPane';
import { useToast } from '../../components/ToastProvider';
import { useNodeDetail, useRunEvents, useRunExecution } from '../../hooks/useRunExecution';
import { pendingApprovalNodeIds } from './pendingApprovals';
import { runsApi, reportUrl } from '../../api/runs';
import { readerApi } from '../../api/reader';
import { tasksApi } from '../../api/tasks';

const ReaderPageShell = lazy(() => import('../reader/ReaderPageShell'));
import {
  eventNameLabel,
  modelKey,
  modelLabel,
  nodeTitle,
  statusLabel
} from '../../constants/labels';
import { oneLine, shortId } from '../../utils/format';
import { usePageChrome } from '../../layout/pageChrome';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import { translate } from '../../i18n';
import { useAuth } from '../auth/AuthGate';

const EMPTY_LIST = [];

/** L1 六环 → 统一显微镜原语：01/02 装配与记忆、03 上下文、04 模型、05 门检、06 时间轨。 */
const KERNEL_RING_PRIMITIVE = {
  '01': 'P4',
  '02': 'P4',
  '03': 'P2',
  '04': 'P3',
  '05': 'P1',
  '06': 'P6'
};

/** P3 缓存双账单：只在真实 Token 汇总上做加法；厂商缓存未上报时保持诚实空态。 */
function MicroscopeP3Panel({ models }) {
  const { t } = useI18n();
  const input = models.reduce((sum, call) => sum + (Number(call.inputTokens) || 0), 0);
  const output = models.reduce((sum, call) => sum + (Number(call.outputTokens) || 0), 0);
  return (
    <Stack spacing={1.25} data-testid="microscope-p3">
      <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
        <Chip
          size="small"
          data-testid="microscope-p3-tokens"
          label={t('microPrimitive.tokenSummary', {
            input,
            output,
            total: input + output,
            count: models.length
          })}
        />
      </Stack>
      <CacheBillingPanel models={models} />
    </Stack>
  );
}

/**
 * P5 交接/修订对象面板：按来源呈现真实对象数据。
 *
 * <p>修订回边必须显示各自唯一边标识与起止节点；两条不同回边绝不能落入同一空态。
 */
function MicroscopeP5Panel({
  runId,
  sourceKind,
  revisionEdge,
  handoffEdge,
  nodes,
  attempts,
  inbound,
  outbound,
  openedSkillIds = null,
  subagentLedger = null
}) {
  const { t, locale } = useI18n();
  const labelOf = id => {
    const found = (nodes ?? []).find(item => item.id === id);
    return nodeTitle(found, id || t('microPrimitive.notRecorded'), locale);
  };
  const notRecorded = t('microPrimitive.notRecorded');
  if (sourceKind === 'revision_edge' && revisionEdge) {
    const fromId = revisionEdge.fromNodeId ?? revisionEdge.reviewerNodeId;
    const toId = revisionEdge.toNodeId ?? revisionEdge.targetNodeId;
    const identity = revisionEdge.id ?? `revision:${fromId ?? ''}:${toId ?? ''}`;
    return (
      <Stack spacing={1.5} data-testid="microscope-p5-revision">
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Chip size="small" color="warning" label={identity} />
          <Chip
            size="small"
            label={t('microPrimitive.revisionMax', {
              count: revisionEdge.revisionCount ?? 0,
              max: revisionEdge.maxRevisions ?? notRecorded
            })}
          />
        </Stack>
        <Typography variant="body2">
          {t('microPrimitive.revisionFrom', {
            label: labelOf(fromId),
            id: fromId ?? notRecorded
          })}
        </Typography>
        <Typography variant="body2">
          {t('microPrimitive.revisionTo', {
            label: labelOf(toId),
            id: toId ?? notRecorded
          })}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t('microPrimitive.revisionAttempts', { count: attempts.length })}
        </Typography>
        <ReActSwimlane attempts={attempts} />
      </Stack>
    );
  }
  if (sourceKind === 'handoff_edge' && handoffEdge) {
    return (
      <HandoffEdgeMicroscopePanel
        runId={runId}
        fromNodeId={handoffEdge.fromNodeId ?? null}
        toNodeId={handoffEdge.toNodeId ?? null}
        fromLabel={labelOf(handoffEdge.fromNodeId)}
        toLabel={labelOf(handoffEdge.toNodeId)}
        receiverKind={handoffEdge.receiverKind ?? null}
        receiverId={handoffEdge.receiverId ?? null}
      />
    );
  }
  return (
    <Stack spacing={1.5} data-testid="microscope-p5-default">
      <HandoffEnvelopePanel inbound={inbound} outbound={outbound} defaultExpandBody />
      <ReActSwimlane attempts={attempts} />
      <SkillJitLedger attempts={attempts} openedSkillIds={openedSkillIds} />
      <SubagentLedgerPanel ledger={subagentLedger} />
      <Typography variant="caption" color="text.secondary" data-testid="microscope-p5-m4">
        {t('microPrimitive.m4Slots')}
      </Typography>
    </Stack>
  );
}

/**
 * 运行详情入口：`sample_*` 旧 1.x 标本深链与真实运行严格分流。
 *
 * <p>分流放在最外层组件：旧标本深链只渲染安全下线提示页，不请求 `/api/samples`，
 * 也不挂载任何运行查询/SSE/写操作 Hook；真实运行仍由 {@link RunDetailInner} 完整承载。
 */
export default function RunDetailPage() {
  const { runId } = useParams();
  if (runId?.startsWith('sample_')) return <LegacySampleRetiredView sampleId={runId} />;
  return <RunDetailInner />;
}

/** 运行详情：三档视角 + 流程 / 回放 / 时间轴 / 对照 / 交付 / 列表六视图 + 右侧节点抽屉。 */
function RunDetailInner() {
  const { t, locale } = useI18n();
  const { runId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const auth = useAuth();
  // 只有管理员会话能调用 `/api/monitoring/**`；普通用户绝不发诊断请求。
  const canUseDiagnostics = auth?.user?.role === 'ADMIN';
  const [tab, setTab] = useState('flow');
  // 视角偏好持久化；深链升档只写内存态，绝不覆盖这里。
  const [preferredMode, setPreferredMode] = useState(() => readRunViewMode());
  const [deepLinkOverrideMode, setDeepLinkOverrideMode] = useState(null);
  const effectiveMode = deepLinkOverrideMode ?? preferredMode;
  const [selectedId, setSelectedId] = useState(null);
  const [selectedEdge, setSelectedEdge] = useState(null);
  const [selectedRevisionEdge, setSelectedRevisionEdge] = useState(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [microscopeOpen, setMicroscopeOpen] = useState(false);
  const [microscopeTab, setMicroscopeTab] = useState('P1');
  const [microscopeSource, setMicroscopeSource] = useState({
    sourceKind: null,
    sourceId: null,
    revisionEdge: null,
    handoffEdge: null,
    toolCallId: null,
    modelCallId: null,
    canvasViewport: null,
    kernelRing: null
  });
  const [kernelRingNotice, setKernelRingNotice] = useState('');
  const microscopeTriggerRef = useRef(null);
  // 记录显微镜打开时所属运行：跨运行切换后的关闭回调绝不能把旧运行的选中节点还原到新运行。
  const microscopeRunRef = useRef(runId);
  const canvasViewportRef = useRef(null);
  const [canvasRestore, setCanvasRestore] = useState(null);

  /** 任何入口都记录真实触发元素、来源对象与画布视口；P1–P6 只由页面唯一宿主渲染。 */
  const openRunMicroscope = useCallback(
    request => {
      const options = typeof request === 'string' ? { tab: request } : (request ?? {});
      const active =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      microscopeTriggerRef.current = options.triggerEl ?? active;
      microscopeRunRef.current = runId;
      setMicroscopeSource({
        sourceKind: options.sourceKind ?? (selectedId ? 'node' : 'run'),
        sourceId: options.sourceId ?? selectedId ?? runId ?? null,
        revisionEdge: options.revisionEdge ?? null,
        handoffEdge: options.handoffEdge ?? null,
        toolCallId: options.toolCallId ?? null,
        modelCallId: options.modelCallId ?? null,
        canvasViewport: canvasViewportRef.current,
        kernelRing: options.kernelRing ?? null
      });
      setMicroscopeTab(options.tab ?? 'P1');
      setMicroscopeOpen(true);
    },
    [runId, selectedId]
  );
  const [busyAction, setBusyAction] = useState(false);
  // 诊断抽屉打开态绑定到发起它的 runId：跨运行切换首帧即判定关闭，绝不对新运行发出瞬态诊断请求。
  const [diagnosticsRunId, setDiagnosticsRunId] = useState(null);
  const diagnosticsOpen = Boolean(runId && diagnosticsRunId === runId);
  const [glassboxRequest, setGlassboxRequest] = useState(null);
  // 深链来源快照：进入 ?nodeId=&glassbox= 前记下原 Tab、选中态、滚动位置与触发控件，后退时整体归还。
  const deepLinkOriginRef = useRef(null);
  /** 生命周期定焦只对每个运行执行一次，用户后续手动切换不再被 SSE 刷新夺回。 */
  const lifecycleFocusRef = useRef('');
  // 深链一旦消费过，本次运行的定焦就永远让位；后退移除查询参数也不能再被生命周期切换抢回。
  const deepLinkFocusOwnedRef = useRef(false);
  const previousRequestedNodeRef = useRef(null);
  // 打开诊断抽屉时的页内触发元素：从抽屉内点「查看节点结论」再后退时，抽屉已卸载，可优先还焦给它。
  const diagnosticsTriggerRef = useRef(null);
  const openDiagnosticsDrawer = useCallback(() => {
    const active = document.activeElement;
    diagnosticsTriggerRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    setDiagnosticsRunId(runId);
  }, [runId]);
  // 交接透视：保存被点开的边端点，抽屉自己负责取 occurrences 与三列。
  const [handoffEdge, setHandoffEdge] = useState(null);

  // 窄屏检查器抽屉的打开来源，与交接抽屉同一套「先记录、提交后归还」模式。
  // 必须定义在 `selectNode` 之前：`useCallback` 是 const 声明，先使用后定义会触发 TDZ。
  const inspectorTriggerRef = useRef(null);

  /**
   * 记录「是谁打开了检查器」。
   *
   * <p>窄屏 `<Drawer>` 关闭后必须把键盘焦点还回去：先记下当时的 `document.activeElement`，
   * 等抽屉关闭、DOM 提交后再归还；`body` 不算有效来源（自动选中节点时常见）。
   */
  const rememberInspectorTrigger = useCallback(() => {
    const active = document.activeElement;
    inspectorTriggerRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
  }, []);

  // 统一节点定位：任何「换节点」入口都必须同时清掉旧的边/回边选中态，
  // 否则上一节点的反思回边会串到新节点上，拼出从未发生过的评审关系。
  const selectNode = useCallback(
    (nodeId, { switchToFlow = false } = {}) => {
      rememberInspectorTrigger();
      setSelectedEdge(null);
      setSelectedRevisionEdge(null);
      setGlassboxRequest(null);
      setSelectedId(nodeId);
      setInspectorOpen(true);
      if (switchToFlow) setTab('flow');
    },
    [rememberInspectorTrigger]
  );
  // 稳定边与交接回调：避免流式吐字导致 RunDetailPage 重渲染时把新函数引用传进 RunFlowGraph，
  // 引起 graphEdges 每帧无意义重建。
  const handleSelectFlowEdge = useCallback(
    edge => {
      rememberInspectorTrigger();
      setSelectedId(edge.toNodeId);
      setSelectedEdge(edge);
      setSelectedRevisionEdge(null);
      setInspectorOpen(true);
    },
    [rememberInspectorTrigger]
  );
  const handleSelectFlowRevisionEdge = useCallback(
    revision => {
      // 反思回边没有 from/to 节点字段：定位到写节点（target）并单独展示这条回边的真实计数。
      rememberInspectorTrigger();
      setSelectedRevisionEdge(revision);
      setSelectedEdge(null);
      setSelectedId(revision?.targetNodeId ?? null);
      setInspectorOpen(true);
    },
    [rememberInspectorTrigger]
  );
  const handleOpenFlowHandoff = useCallback((edge, trigger) => {
    // 记录触发按钮：关闭抽屉后据此归还键盘焦点。
    handoffTriggerRef.current = trigger ?? null;
    setHandoffEdge({
      fromNodeId: edge.fromNodeId,
      toNodeId: edge.toNodeId
    });
  }, []);

  const [compareTargetRunId, setCompareTargetRunId] = useState('');
  const consumedQueryRequest = useRef('');
  // 画布稳定容器：胶囊按钮因切档被卸载时，把键盘焦点还到这里而不是丢到 body。
  const canvasFocusRef = useRef(null);
  // 打开交接抽屉的触发按钮，关闭时优先还焦。
  const handoffTriggerRef = useRef(null);
  // 标记「抽屉刚刚被关闭」，用于在 DOM 提交后归还焦点。
  const pendingHandoffFocusRef = useRef(false);
  const pendingInspectorFocusRef = useRef(false);
  // 上一次导航的 location.key：用于识别「同 runId 的无深链新导航」。
  const lastLocationKeyRef = useRef(location.key);
  // 同一运行内时间轴的内层滚动容器与交互状态快照（Span、泳道筛选、缩放），切去深链后退可原位恢复。
  const timelineScrollRef = useRef(null);
  const timelineScrollTopRef = useRef(0);
  const timelineStateRef = useRef(null);
  // 全断点唯一检视面：≥760px 只用画布右侧浮空片，<760px 只用右侧 Drawer；不再叠加 SplitPane 右栏。
  const desktopFloat = useMediaQuery(DESKTOP_MEDIA_QUERY);

  /** 显微镜关闭：按冻结快照恢复选中节点、画布视口，并把焦点精确归还给真实触发元素。 */
  const handleMicroscopeClosed = useCallback(
    snapshot => {
      setMicroscopeOpen(false);
      if (!snapshot || microscopeRunRef.current !== runId) return;
      if (snapshot.selectedNodeId !== undefined) setSelectedId(snapshot.selectedNodeId);
      if (snapshot.canvasViewport) {
        canvasViewportRef.current = snapshot.canvasViewport;
        setCanvasRestore({ viewport: snapshot.canvasViewport, nonce: Date.now() });
      }
      const trigger = snapshot.triggerElement;
      window.requestAnimationFrame(() => {
        if (trigger?.isConnected) trigger.focus();
        else canvasFocusRef.current?.focus();
      });
    },
    [runId]
  );

  /** 关闭窄屏检查器抽屉：焦点归还延后到 DOM 提交后（见下方 effect）。 */
  const closeInspectorDrawer = () => {
    pendingInspectorFocusRef.current = true;
    setInspectorOpen(false);
    setGlassboxRequest(null);
  };

  /** 手动切档：写入偏好、清空深链瞬态覆写，并把不再合法的 Tab 收敛回 flow。 */
  const handleModeChange = nextMode => {
    const normalized = normalizeRunViewMode(nextMode);
    setPreferredMode(normalized);
    writeRunViewMode(normalized);
    setDeepLinkOverrideMode(null);
    setGlassboxRequest(null);
    // 用户主动切换视角档位后，不再用旧深链来源覆盖新档位与新状态。
    deepLinkOriginRef.current = null;
    setTab(current => ensureValidTab(current, normalized));
    // L1 默认收起右侧检查器，回到「简洁使用」。
    if (normalized === 'simple') setInspectorOpen(false);
  };

  /** 页内跳 Tab：目标不在当前档位时，临时升到能容纳它的最低档位（不覆盖用户偏好）。 */
  const handleTabChange = nextTab => {
    if (!isTabVisible(effectiveMode, nextTab)) {
      const required = minimumModeForTab(nextTab);
      setDeepLinkOverrideMode(current => {
        const base = current ?? preferredMode;
        const next = highestRunViewMode(base, required);
        return next === preferredMode ? null : next;
      });
    }
    setTab(nextTab);
  };

  /** 深链升档：只升不降；目标不高于用户偏好时不写瞬态覆写。 */
  const promoteForDeepLink = nextMode => {
    if (!nextMode) return;
    setDeepLinkOverrideMode(current => {
      const base = current ?? preferredMode;
      const next = highestRunViewMode(base, nextMode);
      return next === preferredMode ? null : next;
    });
  };

  /** 关闭交接抽屉：焦点归还延后到 DOM 提交后执行（见下方 effect）。 */
  const closeHandoffDrawer = () => {
    pendingHandoffFocusRef.current = true;
    setHandoffEdge(null);
  };
  // 新链接用 nodeId；历史外链可能仍是 node，读取端做一次兼容，写入端只输出 nodeId。
  const requestedNodeId = searchParams.get('nodeId') ?? searchParams.get('node');
  const requestedGlassbox = searchParams.get('glassbox');
  const viewParam = searchParams.get('view');
  const rawKernelRing = searchParams.get('kernelRing');
  const requestedKernelRing = /^0[1-6]$/.test(rawKernelRing ?? '') ? rawKernelRing : null;
  const kernelRingConsumedRef = useRef('');

  const {
    detail,
    view,
    live,
    streamConnected,
    streamNodeId,
    streamsByNode,
    gatesByNode,
    pulse,
    pulses,
    loading,
    error,
    refetch
  } = useRunExecution(runId);
  const eventsQuery = useRunEvents(runId, tab === 'replay', live && !streamConnected);
  const readerOverviewQuery = useQuery({
    queryKey: ['reader-overview', runId],
    queryFn: async ({ signal }) => {
      try {
        return await readerApi.overview(runId, { limit: 100 }, { signal });
      } catch {
        return null;
      }
    },
    enabled: Boolean(runId) && viewParam !== 'classic',
    retry: false,
    staleTime: 10_000,
    refetchInterval: query =>
      live && (Boolean(query.state.data?.capabilities?.lessonTemplateId) || viewParam === 'reader')
        ? 2_500
        : false
  });
  const isLessonRun = Boolean(readerOverviewQuery.data?.capabilities?.lessonTemplateId);
  const shouldRenderReader = viewParam !== 'classic' && (isLessonRun || viewParam === 'reader');
  const eventItems = eventsQuery.data ?? [];
  const liveLastRunSeq =
    pulse?.runSeq ??
    (eventItems.length > 0 ? (eventItems[eventItems.length - 1]?.seq ?? null) : null);

  // 3C 待审批唯一权威源：只有 status === 'PENDING' 的真实记录才点亮画布提示，
  // 绝不把 DYNAMIC_APPROVAL 实时帧当待审批触发器。
  const toolApprovalsQuery = useQuery({
    queryKey: ['tool-approvals', runId],
    queryFn: ({ signal }) => runsApi.toolApprovals(runId, { signal }),
    enabled: Boolean(runId) && live,
    staleTime: 5_000
  });

  // 画布微状态的零请求数据源：优先直接复用 useRunStream 的独立 gatesByNode（MODEL_DELTA 吐字期间
  // 引用恒定不变，绝不连累画布重建节点）；仅在单测 stub 未提供 gatesByNode 时回退派生。
  const fallbackGateByNode = useMemo(() => {
    if (gatesByNode instanceof Map) return null;
    const map = new Map();
    for (const [nodeId, bucket] of Object.entries(streamsByNode ?? {})) {
      if (bucket?.gate) map.set(nodeId, bucket.gate);
    }
    return map;
  }, [gatesByNode, streamsByNode]);
  const liveGateByNode = gatesByNode instanceof Map ? gatesByNode : fallbackGateByNode;
  const pendingApprovalIds = useMemo(
    () => pendingApprovalNodeIds(toolApprovalsQuery.data),
    [toolApprovalsQuery.data]
  );

  // 分支候选：只把本运行自己分叉出的子运行作为对照项，避免拿不相关的运行做对比。
  const forksQuery = useQuery({
    queryKey: ['run-forks', runId],
    queryFn: () => runsApi.forks(runId),
    enabled: Boolean(runId)
  });
  const taskId = detail?.task?.ID ?? view?.taskId ?? null;
  // 同任务轮次：单任务多轮迭代时提供顶部切换与「与上一轮对照」入口。
  const roundsQuery = useQuery({
    queryKey: ['task-runs', taskId],
    queryFn: () => runsApi.rounds(taskId),
    enabled: Boolean(taskId)
  });
  // 保持引用稳定：轮次数组直接参与下方对照候选的 useMemo。
  const rounds = useMemo(() => roundsQuery.data ?? [], [roundsQuery.data]);
  const currentRound = rounds.find(item => item.runId === runId) ?? null;
  const forkCandidates = (forksQuery.data?.forks ?? []).map(item => ({
    runId: item.runId,
    label: item.sourceNodeKey ?? undefined
  }));
  const compareCandidates = useMemo(() => {
    const extra = rounds
      .filter(round => round.runId !== runId)
      .map(round => ({
        runId: round.runId,
        label: translate(locale, 'run.round.base', {
          round: round.roundIndex,
          id: shortId(round.runId)
        })
      }));
    const known = new Set(extra.map(item => item.runId));
    return [...extra, ...forkCandidates.filter(item => !known.has(item.runId))];
  }, [forkCandidates, locale, rounds, runId]);
  const selectedInView = useMemo(
    () =>
      Boolean(
        selectedId &&
        view?.runId === runId &&
        (view.nodes ?? []).some(item => item.id === selectedId)
      ),
    [runId, selectedId, view?.runId, view?.nodes]
  );
  const nodeDetail = useNodeDetail(
    runId,
    selectedInView ? selectedId : null,
    live && !streamConnected
  );
  // 服务端 focus 是「此刻哪个节点在做什么」的唯一依据，画布微状态直接消费它。
  const activityByNode = useMemo(() => {
    const map = new Map();
    (view?.focus?.active ?? []).forEach(item => {
      if (item?.nodeId) map.set(item.nodeId, item);
    });
    return map;
  }, [view?.focus]);
  const focusIds = useMemo(
    () => new Set((view?.focus?.active ?? []).map(item => item.nodeId)),
    [view?.focus]
  );
  const breakpoints = useMemo(() => new Set(view?.breakpoints ?? []), [view?.breakpoints]);
  const node = useMemo(
    () => (view?.nodes ?? []).find(item => item.id === selectedId) ?? null,
    [view?.nodes, selectedId]
  );

  // 显微镜 P1–P6 只消费当前对象真实节点详情；来源为工具/模型调用时收窄到该次调用。
  const microscopeAttempts = nodeDetail.data?.attempts ?? [];
  const microscopeTools = microscopeAttempts.flatMap(attempt =>
    (attempt.tools ?? []).map(call => ({ ...call, attemptNo: attempt.number }))
  );
  const microscopeModels = microscopeAttempts.flatMap(attempt => attempt.models ?? []);
  const microscopeInbound = nodeDetail.data?.inboundHandoffs ?? [];
  const microscopeOutbound = nodeDetail.data?.outboundHandoffs ?? [];
  const microscopeToolsForSource =
    microscopeSource.sourceKind === 'tool_call'
      ? microscopeTools.filter(call => call.id === microscopeSource.sourceId)
      : microscopeTools;
  const microscopeModelsForSource =
    microscopeSource.sourceKind === 'model_call'
      ? microscopeModels.filter(call => call.id === microscopeSource.sourceId)
      : microscopeModels;
  const microscopeRevisionEdge = microscopeSource.revisionEdge ?? selectedRevisionEdge;
  const microscopeHandoffEdge = microscopeSource.handoffEdge ?? handoffEdge;
  const latestAssembly = latestAssemblyAttempt(microscopeAttempts);
  const memoryMatchCount = latestAssembly?.assembly?.components?.memoryMatches?.length ?? 0;
  const kernelMemoryMissing =
    microscopeSource.kernelRing === '02' && !nodeDetail?.isLoading && memoryMatchCount === 0;

  useEffect(() => {
    setSelectedId(null);
    setSelectedEdge(null);
    setSelectedRevisionEdge(null);
    setInspectorOpen(false);
    setMicroscopeOpen(false);
    setMicroscopeSource({
      sourceKind: null,
      sourceId: null,
      revisionEdge: null,
      handoffEdge: null,
      toolCallId: null,
      modelCallId: null,
      canvasViewport: null,
      kernelRing: null
    });
    setCanvasRestore(null);
    microscopeTriggerRef.current = null;
    setDiagnosticsRunId(null);
    setTab('flow');
    setGlassboxRequest(null);
    setCompareTargetRunId('');
    setHandoffEdge(null);
    handoffTriggerRef.current = null;
    pendingHandoffFocusRef.current = false;
    inspectorTriggerRef.current = null;
    pendingInspectorFocusRef.current = false;
    setDeepLinkOverrideMode(null);
    consumedQueryRequest.current = '';
    deepLinkOriginRef.current = null;
    previousRequestedNodeRef.current = null;
    diagnosticsTriggerRef.current = null;
    timelineScrollTopRef.current = 0;
    timelineStateRef.current = null;
    lifecycleFocusRef.current = '';
    deepLinkFocusOwnedRef.current = false;
    kernelRingConsumedRef.current = '';
    setKernelRingNotice('');
  }, [runId]);

  /**
   * R2/R3 生命周期定焦：终态看交付，进行中看空间。
   *
   * <p>只在该运行首次拿到真实状态时执行一次；存在深链参数时完全让位给一次性深链切档，
   * 后续用户手动切换与 SSE 刷新都不会把视角夺回。
   */
  useEffect(() => {
    // 服务端真实字段是 runStatus（ExecutionViewService.ExecutionView），不是 status。
    const status = view?.runStatus;
    if (!status || view?.runId !== runId) return;
    if (searchParams.toString()) return;
    if (deepLinkFocusOwnedRef.current) return;
    if (lifecycleFocusRef.current === runId) return;
    lifecycleFocusRef.current = runId;
    // BLOCKED 必须进空间看被拦截/等待处理的节点；PENDING/RUNNING/PAUSED 同属进行中。
    const stageStatuses = ['PENDING', 'RUNNING', 'PAUSED', 'BLOCKED'];
    const terminalStatuses = ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED', 'LIMITED'];
    if (terminalStatuses.includes(status)) setTab('output');
    else if (stageStatuses.includes(status)) setTab('flow');
    // 未知状态保持默认视角，不按猜测切档。
  }, [runId, searchParams, view?.runId, view?.runStatus]);

  useEffect(() => {
    if (!view || selectedId || requestedNodeId) return;
    // L1 默认收起检查器：只有用户点节点/步骤胶囊时才打开。
    if (effectiveMode === 'simple') return;
    const active = view.focus?.active?.[0]?.nodeId;
    const running = view.nodes?.find(item => item.status === 'RUNNING')?.id;
    const next = active || running || null;
    if (next) {
      selectNode(next);
    }
    // selectNode 只在事件/副作用里调用，依赖变化不应触发重新选点。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selectedId, requestedNodeId, effectiveMode]);

  // 支持诊断向导与慢节点排行通过 URL 直接定位节点并打开指定玻璃盒 Tab。
  useEffect(() => {
    if (!view || !requestedNodeId) return;
    const requestKey = `${location.key}|${requestedNodeId}|${requestedGlassbox || ''}`;
    if (consumedQueryRequest.current === requestKey) return;
    const target = (view.nodes ?? []).find(item => item.id === requestedNodeId);
    if (!target) return;
    consumedQueryRequest.current = requestKey;
    // 深链成功消费后，本次运行的首次生命周期定焦永久让位；后退清空参数也不得夺回视角。
    deepLinkFocusOwnedRef.current = true;
    // 只在首次消费一条新深链时记录来源；SSE 刷新不会改写它。
    if (!deepLinkOriginRef.current) {
      deepLinkOriginRef.current = {
        tab,
        selectedId,
        selectedEdge,
        selectedRevisionEdge,
        inspectorOpen,
        scrollY: typeof window === 'undefined' ? 0 : window.scrollY,
        timelineScrollTop: timelineScrollRef.current?.scrollTop ?? timelineScrollTopRef.current,
        timelineState: timelineStateRef.current ? { ...timelineStateRef.current } : null,
        focusEl:
          document.activeElement instanceof HTMLElement && document.activeElement !== document.body
            ? document.activeElement
            : null,
        fallbackFocusEl: diagnosticsTriggerRef.current
      };
    }
    const allowed = ['react', 'result', 'handoff', 'gateway', 'llm', 'assembly'];
    selectNode(target.id, { switchToFlow: true });
    // 升档只写内存态：react/result/handoff 或仅 nodeId → 至少 L2；llm/gateway/assembly → L3。
    promoteForDeepLink(resolveDeepLinkMode(target.id, requestedGlassbox));
    setGlassboxRequest({
      nodeId: target.id,
      section: allowed.includes(requestedGlassbox) ? requestedGlassbox : 'result',
      nonce: Date.now()
    });
    // consumedQueryRequest 保证同一 location.key 下后续 SSE 刷新不会重复消费。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, requestedNodeId, requestedGlassbox, location.key, preferredMode]);

  // L1 六环深链：单次消费，不与 SSE 刷新冲突；01–05 自动选节点，06 走运行级时间轨。
  useEffect(() => {
    if (!view || !requestedKernelRing || requestedNodeId) return;
    const requestKey = `${runId}|${requestedKernelRing}|${location.key}`;
    if (kernelRingConsumedRef.current === requestKey) return;
    kernelRingConsumedRef.current = requestKey;
    deepLinkFocusOwnedRef.current = true;
    setKernelRingNotice('');
    const primitive = KERNEL_RING_PRIMITIVE[requestedKernelRing];
    if (requestedKernelRing === '06') {
      handleTabChange('timeline');
      openRunMicroscope({
        tab: primitive,
        sourceKind: 'run',
        sourceId: runId,
        kernelRing: requestedKernelRing
      });
      return;
    }
    const nodes = view.nodes ?? EMPTY_LIST;
    if (nodes.length === 0) {
      setKernelRingNotice(t('run.kernelRing.missingNode'));
      return;
    }
    const activeNodeId = view.focus?.active?.[0]?.nodeId;
    let target = null;
    if (requestedKernelRing === '05') {
      target = nodes.find(item => Boolean(gatesByNode?.get?.(item.id))) ?? null;
    } else if (requestedKernelRing === '01') {
      target = nodes.find(item => item.id === activeNodeId) ?? null;
    }
    target =
      target ??
      nodes.find(item => item.status === 'RUNNING') ??
      nodes.find(item => item.id === activeNodeId) ??
      nodes[0];
    selectNode(target.id, { switchToFlow: true });
    openRunMicroscope({
      tab: primitive,
      sourceKind: 'node',
      sourceId: target.id,
      kernelRing: requestedKernelRing
    });
    // consumed ref 保证同一 location.key 的 SSE 刷新不会重复打开。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, requestedKernelRing, location.key, runId, gatesByNode, preferredMode]);

  // 浏览器后退移除 ?nodeId/glassbox：先关闭由深链打开的透视弹窗，再归还来源 Tab、选中态与焦点。
  useEffect(() => {
    const previous = previousRequestedNodeRef.current;
    previousRequestedNodeRef.current = requestedNodeId ?? null;
    if (!previous || requestedNodeId) return undefined;
    const origin = deepLinkOriginRef.current;
    deepLinkOriginRef.current = null;
    setGlassboxRequest(null);
    setDeepLinkOverrideMode(null);
    if (!origin) return undefined;
    timelineStateRef.current = origin.timelineState ?? timelineStateRef.current;
    timelineScrollTopRef.current = origin.timelineScrollTop ?? 0;
    setTab(ensureValidTab(origin.tab, preferredMode));
    setSelectedId(origin.selectedId ?? null);
    setSelectedEdge(origin.selectedEdge ?? null);
    setSelectedRevisionEdge(origin.selectedRevisionEdge ?? null);
    setInspectorOpen(Boolean(origin.inspectorOpen));
    const raf = window.requestAnimationFrame(() => {
      const scrolling = document.scrollingElement;
      if (scrolling) scrolling.scrollTop = origin.scrollY ?? 0;
      if (timelineScrollRef.current) {
        timelineScrollRef.current.scrollTop = origin.timelineScrollTop ?? 0;
      }
      if (origin.focusEl?.isConnected) origin.focusEl.focus();
      else if (origin.fallbackFocusEl?.isConnected) origin.fallbackFocusEl.focus();
      else canvasFocusRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [requestedNodeId, preferredMode]);

  // 同一运行回到时间轴 Tab 时，同步恢复内层容器滚动位置。
  useEffect(() => {
    if (tab !== 'timeline') return;
    if (timelineScrollRef.current) {
      timelineScrollRef.current.scrollTop = timelineScrollTopRef.current;
    }
  }, [tab, runId]);

  // 同 runId、且不含 nodeId/node/glassbox 的新导航：清除瞬态升档并把非法 Tab 收敛回 flow。
  useEffect(() => {
    if (lastLocationKeyRef.current === location.key) return;
    lastLocationKeyRef.current = location.key;
    if (requestedNodeId || requestedGlassbox) return;
    setDeepLinkOverrideMode(null);
    setTab(current => ensureValidTab(current, preferredMode));
  }, [location.key, requestedNodeId, requestedGlassbox, preferredMode]);

  // 防御：任何路径（手动切档、深链升档、跨运行重置）导致档位变化后，当前 Tab 都必须合法。
  useEffect(() => {
    setTab(current => ensureValidTab(current, effectiveMode));
  }, [effectiveMode]);

  // 交接抽屉关闭后的焦点归还：原胶囊按钮仍在 DOM 则还给它，否则回退到稳定画布容器。
  useEffect(() => {
    if (handoffEdge || !pendingHandoffFocusRef.current) return;
    pendingHandoffFocusRef.current = false;
    const trigger = handoffTriggerRef.current;
    handoffTriggerRef.current = null;
    if (trigger?.isConnected) trigger.focus();
    else canvasFocusRef.current?.focus();
  }, [handoffEdge]);

  // 窄屏检查器抽屉关闭后的焦点归还：触发元素仍在 DOM 则还给它，已卸载则回退画布容器。
  useEffect(() => {
    if (inspectorOpen || !pendingInspectorFocusRef.current) return;
    pendingInspectorFocusRef.current = false;
    const trigger = inspectorTriggerRef.current;
    inspectorTriggerRef.current = null;
    if (trigger?.isConnected) trigger.focus();
    else canvasFocusRef.current?.focus();
  }, [inspectorOpen]);

  const goal = detail?.task?.GOAL || t('run.title');
  const goalTitle = oneLine(String(goal).split(/[。:：]/)[0], 18);
  const taskModel = detail?.task?.MODEL_MODE;
  const assemblyModels = (detail?.agentAssemblies ?? [])
    .map(record => record.snapshot?.components?.model?.mode)
    .filter(Boolean)
    .map(mode => modelKey(mode));
  const modelModes = new Set(
    [taskModel, ...assemblyModels].filter(Boolean).map(mode => modelKey(mode))
  );
  const runModel = modelModes.size > 1 ? 'mixed' : ([...modelModes][0] ?? null);
  usePageChrome({
    trail: [
      { label: t('nav.workspace') },
      { label: goalTitle },
      { label: t('common.runId', { id: shortId(runId) }), mono: true }
    ],
    status: detail?.task?.TASK_STATUS ?? view?.runStatus ?? detail?.run?.STATUS ?? null,
    model: {
      label:
        runModel === 'mixed'
          ? t('common.mixedModel')
          : runModel
            ? modelLabel(runModel, undefined, locale)
            : t('common.unknownModel'),
      value: runModel,
      readOnly: true
    }
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['run', runId] });
    queryClient.invalidateQueries({ queryKey: ['execution-view', runId] });
    queryClient.invalidateQueries({ queryKey: ['node-detail', runId] });
    queryClient.invalidateQueries({ queryKey: ['delivery', runId] });
    queryClient.invalidateQueries({ queryKey: ['tasks'] });
    queryClient.invalidateQueries({ queryKey: ['run-events', runId] });
    queryClient.invalidateQueries({ queryKey: ['reader-overview', runId] });
    queryClient.invalidateQueries({ queryKey: ['reader'] });
  };

  if (shouldRenderReader) {
    return (
      <Suspense
        fallback={
          <Stack
            spacing={1.5}
            sx={{ height: '100%', alignItems: 'center', justifyContent: 'center' }}
          >
            <CircularProgress size={22} />
            <Typography variant="body2" color="text.secondary">
              {t('run.loading')}
            </Typography>
          </Stack>
        }
      >
        <ReaderPageShell
          runId={runId}
          initialOverview={readerOverviewQuery.data ?? null}
          liveLastRunSeq={liveLastRunSeq}
          streamConnected={streamConnected}
          onSwitchToClassic={() =>
            setSearchParams(prev => {
              const next = new URLSearchParams(prev);
              next.set('view', 'classic');
              return next;
            })
          }
        />
      </Suspense>
    );
  }

  const handleAction = async action => {
    if (!action?.enabled) return;
    setBusyAction(true);
    try {
      switch (action.actionCode) {
        case 'APPROVE_PLAN':
          await runsApi.approvePlan(runId, action.planVersionId);
          toast.success(t('run.confirmedPlan'));
          break;
        case 'PAUSE':
          await runsApi.pause(runId);
          toast.info(t('run.pauseRequested'));
          break;
        case 'RESUME':
          await runsApi.resume(runId);
          toast.info(t('run.resumeRequested'));
          break;
        case 'CANCEL':
          await runsApi.cancel(runId);
          toast.info(t('run.cancelRequested'));
          break;
        case 'TAKE_OVER':
          await runsApi.takeHandover(runId, t('run.takeOverReason'));
          toast.success(t('run.takeOver'));
          break;
        case 'RETURN_HANDOVER': {
          const handover = await runsApi.returnHandover(runId, t('run.returnHandoverReason'));
          toast.success(
            handover.evidenceInvalidated ? t('run.returnedInvalidated') : t('run.returnedUnchanged')
          );
          break;
        }
        case 'RECOVER': {
          const recovered = await runsApi.recover(runId, action.checkpointId);
          toast.success(t('run.recovered'));
          invalidate();
          navigate(`/runs/${recovered.runId}`);
          return;
        }
        default:
          break;
      }
      invalidate();
    } catch (failure) {
      toast.error(failure.message);
    } finally {
      setBusyAction(false);
    }
  };

  const submitSupplement = async (requestId, expectedTaskVersion, path, content) => {
    try {
      await runsApi.submitSupplement(runId, requestId, {
        expectedTaskVersion,
        path,
        content
      });
      toast.success(t('run.supplementAccepted'));
      invalidate();
    } catch (failure) {
      toast.error(failure.message);
    }
  };

  const archiveTask = async () => {
    if (!detail?.task?.ID) return;
    try {
      await tasksApi.archive(detail.task.ID, !detail.task.ARCHIVED_AT);
      toast.success(detail.task.ARCHIVED_AT ? t('run.unarchived') : t('run.archived'));
      invalidate();
    } catch (failure) {
      toast.error(failure.message);
    }
  };

  if (loading && !view && !detail) {
    return (
      <Stack spacing={1.5} sx={{ height: '100%', alignItems: 'center', justifyContent: 'center' }}>
        <CircularProgress size={22} />
        <Typography variant="body2" color="text.secondary">
          {t('run.loading')}
        </Typography>
      </Stack>
    );
  }

  if (error && !view) {
    return (
      <Box sx={{ p: 4, maxWidth: 720, mx: 'auto' }}>
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => refetch()}>
              {t('common.retry')}
            </Button>
          }
        >
          {t('run.loadFailed', { message: error.message })}
        </Alert>
        <Button sx={{ mt: 2 }} onClick={() => navigate('/runs')}>
          {t('run.backToList')}
        </Button>
      </Box>
    );
  }

  if (!view) {
    return (
      <EmptyState
        title={t('run.noViewTitle')}
        description={t('run.noViewDescription')}
        action={{ label: t('run.backToList'), onClick: () => navigate('/runs') }}
      />
    );
  }

  const workspaceDelivered = Boolean(detail?.task?.WORKSPACE_DELIVERED);
  const focusItems = view.focus?.active ?? [];
  const blocking = (view.blocking ?? []).filter(
    item =>
      !(view.reason && item.code === 'RUN_BLOCKED' && !item.nodeId) &&
      !(workspaceDelivered && item.code === 'RUN_BLOCKED')
  );

  // 双入口（检查器 + 玻璃盒弹窗）共用的断点权限：L1/L2 仅可取消既有断点。
  const breakpointPolicy = resolveBreakpointPolicy(
    effectiveMode,
    Boolean(node && breakpoints.has(node.id))
  );
  const isAbnormal =
    ['FAILED', 'BLOCKED', 'LIMITED', 'INTERRUPTED'].includes(view.runStatus) || blocking.length > 0;
  const toggleBreakpoint = async nodeId => {
    const alreadySet = breakpoints.has(nodeId);
    const policy = resolveBreakpointPolicy(effectiveMode, alreadySet);
    if (alreadySet ? !policy.canRemove : !policy.canAdd) return;
    const next = new Set(breakpoints);
    if (alreadySet) next.delete(nodeId);
    else next.add(nodeId);
    try {
      await runsApi.updateDebugControl(runId, {
        executionMode: view?.executionMode || 'STEP_TEACHING',
        breakpoints: [...next]
      });
      toast.success(next.has(nodeId) ? t('run.breakpointSet') : t('run.breakpointCleared'));
      invalidate();
    } catch (err) {
      toast.error(err.message || t('run.breakpointFailed'));
    }
  };

  const inspector = (
    <ErrorBoundary scope="drawer" resetKeys={[runId, selectedId]}>
      <NodeInspector
        open={inspectorOpen}
        node={node}
        detail={nodeDetail.data}
        loading={nodeDetail.isLoading}
        error={nodeDetail.error}
        runId={runId}
        taskId={detail?.task?.ID ?? view.taskId}
        generatedAt={view.generatedAt}
        runModelMode={detail?.task?.MODEL_MODE}
        selectedEdge={selectedEdge}
        revisionEdge={selectedRevisionEdge}
        glassboxRequest={glassboxRequest}
        onGlassboxClose={() => setGlassboxRequest(null)}
        // 只把当前选中节点的实时缓冲传下去：并行节点的增量互不干扰。
        liveStream={selectedId ? (streamsByNode?.[selectedId] ?? null) : null}
        hasBreakpoint={Boolean(node && breakpoints.has(node.id))}
        breakpointPolicy={breakpointPolicy}
        onToggleBreakpoint={
          breakpointPolicy.visible ? () => node && toggleBreakpoint(node.id) : undefined
        }
        cancelAction={(view.availableActions ?? []).find(action => action.actionCode === 'CANCEL')}
        executor={node?.agentName || t('run.executor')}
        onClose={closeInspectorDrawer}
        onCancelRun={() => {
          const cancel = (view.availableActions ?? []).find(
            action => action.actionCode === 'CANCEL'
          );
          if (cancel) handleAction(cancel);
        }}
        onOpenLogs={() => {
          handleTabChange('replay');
          setInspectorOpen(false);
        }}
        onOpenMicroscope={openRunMicroscope}
      />
    </ErrorBoundary>
  );

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <RunRoundsBar
        rounds={rounds}
        currentRunId={runId}
        onSelect={id => navigate(`/runs/${id}`)}
        onComparePrevious={previousRunId => {
          setCompareTargetRunId(previousRunId);
          handleTabChange('compare');
        }}
      />

      <RunHeader
        stageBar
        view={view}
        tab={tab}
        onTab={handleTabChange}
        onAction={handleAction}
        busy={busyAction}
        mode={effectiveMode}
        onModeChange={handleModeChange}
        visibleTabs={visibleTabsForMode(effectiveMode)}
        shareMenu={
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
            <Button
              size="small"
              variant="outlined"
              data-testid="switch-to-reader"
              onClick={() =>
                setSearchParams(prev => {
                  const next = new URLSearchParams(prev);
                  next.set('view', 'reader');
                  return next;
                })
              }
            >
              {t('reader.switchToReader')}
            </Button>
            <RunShareMenu
              runId={runId}
              taskId={taskId}
              onOpenEvalLab={() => navigate('/evaluations')}
              onOpenMonitoring={id => {
                if (id) navigate(`/monitoring?taskId=${encodeURIComponent(id)}`);
              }}
            />
          </Stack>
        }
        workspaceId={detail?.task?.WORKSPACE_ID}
        onOpenWorkspace={() => {
          const wsId = detail?.task?.WORKSPACE_ID;
          if (wsId) navigate(`/workspaces?id=${wsId}`);
        }}
        // 诊断抽屉在服务端是管理员专属：普通用户不展示入口，避免点开必吃 403。
        diagnoseVisible={canUseDiagnostics && isAbnormal}
        onDiagnose={openDiagnosticsDrawer}
        onOpenMicroscope={() =>
          openRunMicroscope({ tab: 'P6', sourceKind: 'run', sourceId: runId })
        }
      />

      <RunDiagnosticsBanner
        runId={runId}
        view={view}
        blocking={blocking}
        workspaceDelivered={workspaceDelivered}
        isAbnormal={isAbnormal}
        canUseDiagnostics={canUseDiagnostics}
        onOpenDrawer={openDiagnosticsDrawer}
        onSelectNode={id => selectNode(id, { switchToFlow: true })}
      />

      {kernelRingNotice && (
        <Alert severity="info" data-testid="kernel-ring-missing" sx={{ mx: 2, mt: 1 }}>
          {kernelRingNotice}
        </Alert>
      )}

      {effectiveMode === 'simple' && (
        <RunSimpleSummaryBar
          view={view}
          blockingCount={blocking.length}
          onSelectNode={id => selectNode(id)}
          onOpenOutput={() => handleTabChange('output')}
        />
      )}

      <Box
        ref={canvasFocusRef}
        tabIndex={-1}
        data-testid="run-canvas"
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          position: 'relative',
          bgcolor: googleTokens.canvas,
          outline: 'none'
        }}
      >
        <SplitPane
          storageKey="wb.ui.split.runInspector"
          defaultSizes={[66, 34]}
          minSizes={[45, 22]}
          rightVisible={false}
          ariaLabel={t('run.splitInspector')}
          testId="run-inspector-split"
          left={
            <Box
              sx={{
                height: '100%',
                width: '100%',
                minWidth: 0,
                minHeight: 0,
                position: 'relative',
                // 浮空检视片在全视角下都保留右侧安全区，避免覆盖时间轨/回放/交付内容。
                pr:
                  desktopFloat && node && inspectorOpen
                    ? 'clamp(376px, calc(30vw + 32px), 420px)'
                    : 0
              }}
            >
              {tab === 'flow' && (
                <Box
                  sx={{
                    height: '100%',
                    position: 'relative'
                  }}
                >
                  <ErrorBoundary scope="canvas" resetKeys={[runId, selectedId]}>
                    <RunFlowGraph
                      nodes={view.nodes ?? EMPTY_LIST}
                      edges={view.edges ?? EMPTY_LIST}
                      revisionEdges={view.revisionEdges ?? EMPTY_LIST}
                      runId={runId}
                      selectedId={selectedId}
                      selectedEdgeId={
                        selectedEdge ? `${selectedEdge.fromNodeId}:${selectedEdge.toNodeId}` : null
                      }
                      focusIds={focusIds}
                      breakpoints={breakpoints}
                      generatedAt={view.generatedAt}
                      // 开关检查器不再改 viewportKey：若用户已手调缩放与平移则完整保留；未手调时由画布在安全区变化后重居中。
                      viewportKey={runId}
                      inspectorOpen={Boolean(desktopFloat && node && inspectorOpen)}
                      activityByNode={activityByNode}
                      streamingNodeId={streamNodeId}
                      // 3C：微状态与生命感数据源（画布零新增请求）。
                      liveGateByNode={liveGateByNode}
                      pendingApprovalIds={pendingApprovalIds}
                      // 跟随目标仅由服务端权威 focus / RUNNING 节点派生，绝不随高频 MODEL_DELTA 的 streamNodeId 抖动。
                      activeNodeId={
                        view?.focus?.active?.[0]?.nodeId ??
                        (view?.nodes ?? EMPTY_LIST).find(item => item.status === 'RUNNING')?.id ??
                        null
                      }
                      pulse={pulse}
                      pulses={pulses}
                      // L1 隐藏边中点胶囊与右上边清单，减少首屏噪音；L2/L3 显性化交接入口。
                      showHandoffCapsule={effectiveMode !== 'simple'}
                      // 引用稳定：`selectNode` 与边回调均由 useCallback 恒定，绝不因父页面流式刷新击穿画布。
                      onSelectNode={selectNode}
                      onSelectEdge={handleSelectFlowEdge}
                      onSelectRevisionEdge={handleSelectFlowRevisionEdge}
                      onOpenHandoff={handleOpenFlowHandoff}
                      onViewportChange={viewport => {
                        canvasViewportRef.current = viewport;
                      }}
                      restoreViewport={canvasRestore}
                    />
                  </ErrorBoundary>

                  {effectiveMode !== 'simple' && (
                    <HandoffEdgePanel
                      edges={view.edges ?? []}
                      nodes={view.nodes ?? []}
                      onOpen={edge =>
                        setHandoffEdge({ fromNodeId: edge.fromNodeId, toNodeId: edge.toNodeId })
                      }
                    />
                  )}

                  {/* 未交付异常态的原因已由顶部 RunDiagnosticsBanner 展示，画布角不再重复叠一层相同 Alert。 */}
                  {(focusItems.length > 0 ||
                    (Boolean(view.reason) && (workspaceDelivered || !isAbnormal))) && (
                    <Box
                      sx={{
                        position: 'absolute',
                        top: 16,
                        left: 16,
                        right: 16,
                        maxWidth: 620,
                        zIndex: 2,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 0.75
                      }}
                    >
                      {focusItems.map(item => (
                        <Box
                          key={`${item.nodeId}:${item.activityId}`}
                          sx={{
                            px: 1.5,
                            py: 0.9,
                            borderRadius: 2.5,
                            bgcolor:
                              'color-mix(in srgb, var(--wb-primary-softer) 94%, transparent)',
                            border: '1px solid var(--wb-primary-border-soft)',
                            color: 'var(--wb-info-fg)',
                            fontSize: 12
                          }}
                        >
                          {t('run.currentAction')} · {item.nodeLabel || t('run.node')} ·{' '}
                          {item.activityKind}
                          {item.activityLabel ? ` · ${item.activityLabel}` : ''}
                        </Box>
                      ))}
                      {view.reason &&
                        (workspaceDelivered ? (
                          <Alert severity="success" sx={{ py: 0.25 }}>
                            {t('run.deliveredNotice', {
                              status: statusLabel(view.runStatus, locale)
                            })}
                          </Alert>
                        ) : !isAbnormal ? (
                          <Alert severity="warning" sx={{ py: 0.25 }}>
                            {view.reason}
                          </Alert>
                        ) : null)}
                    </Box>
                  )}

                  {blocking.length > 0 && (
                    <Stack
                      spacing={0.75}
                      sx={{
                        position: 'absolute',
                        bottom: 14,
                        left: 16,
                        right: 16,
                        maxWidth: 680,
                        zIndex: 2
                      }}
                    >
                      {blocking.map((item, index) => (
                        <Alert
                          key={`${item.code}:${index}`}
                          severity="warning"
                          sx={{ boxShadow: '0 2px 10px rgba(var(--wb-shadow-rgb), 0.12)' }}
                        >
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {translate(locale, `run.blocking.${item.code}`) ===
                            `run.blocking.${item.code}`
                              ? item.code
                              : t(`run.blocking.${item.code}`)}
                            {item.nodeId
                              ? ` · ${nodeTitle(
                                  view.nodes?.find(n => n.id === item.nodeId),
                                  '',
                                  locale
                                )}`
                              : ''}
                          </Typography>
                          <Typography variant="caption">{item.message}</Typography>
                        </Alert>
                      ))}
                    </Stack>
                  )}
                  {selectedRevisionEdge && (
                    <Button
                      size="small"
                      variant="outlined"
                      data-testid="revision-open-microscope"
                      onClick={event =>
                        openRunMicroscope({
                          tab: 'P5',
                          sourceKind: 'revision_edge',
                          sourceId:
                            selectedRevisionEdge.id ??
                            `revision:${selectedRevisionEdge.fromNodeId ?? selectedRevisionEdge.reviewerNodeId}:${selectedRevisionEdge.toNodeId ?? selectedRevisionEdge.targetNodeId}`,
                          revisionEdge: selectedRevisionEdge,
                          triggerEl: event.currentTarget
                        })
                      }
                      sx={{ position: 'absolute', bottom: 14, right: 16, zIndex: 3 }}
                    >
                      {t('revision.openMicroscope')}
                    </Button>
                  )}
                </Box>
              )}

              {tab === 'replay' && (
                <RunReplayPanel
                  view={view}
                  detail={detail}
                  events={eventsQuery.data ?? []}
                  eventsLoading={eventsQuery.isLoading}
                  eventNames={Object.fromEntries(
                    [
                      'TASK_CREATED',
                      'PLAN_APPROVED',
                      'RUN_STARTED',
                      'DELEGATED',
                      'AGENT_STARTED',
                      'NODE_RETRY_SCHEDULED',
                      'MODEL_STARTED',
                      'MODEL_FINISHED',
                      'TOOL_STARTED',
                      'TOOL_FINISHED',
                      'TOOL_REJECTED',
                      'HANDOFF',
                      'HANDOFF_ACCEPTED',
                      'CHECK_STARTED',
                      'CHECK_FINISHED',
                      'CHECKPOINT_SAVED',
                      'CHECKPOINT_SKIPPED',
                      'RUN_COMPLETED',
                      'CANCEL_REQUESTED',
                      'PAUSE_REQUESTED',
                      'PAUSED',
                      'RESUMED',
                      'CANCELLED',
                      'FAILED',
                      'LIMITED',
                      'INTERRUPTED',
                      'SUPPLEMENT_REQUESTED',
                      'SUPPLEMENT_APPLIED',
                      'SUPPLEMENT_REJECTED',
                      'CONTINUED_AFTER_SUPPLEMENT',
                      'RECOVERY_STARTED',
                      'MEMORY_LOADED',
                      'TEST_STARTED',
                      'TEST_FINISHED',
                      'BLOCKED'
                    ].map(code => [code, eventNameLabel(code, locale)])
                  )}
                  onLocate={nodeId => selectNode(nodeId, { switchToFlow: true })}
                />
              )}

              {tab === 'output' && (
                <RunOutputsPanel
                  detail={detail}
                  view={view}
                  runId={runId}
                  taskId={taskId}
                  roundIndex={currentRound?.roundIndex ?? 1}
                  workspaceId={detail?.task?.WORKSPACE_ID}
                  onIterateStarted={created => {
                    queryClient.invalidateQueries({ queryKey: ['task-runs', taskId] });
                    queryClient.invalidateQueries({ queryKey: ['tasks'] });
                    navigate(`/runs/${created.runId}`);
                  }}
                />
              )}

              {tab === 'timeline' && (
                <Box
                  ref={timelineScrollRef}
                  data-testid="timeline-scroll-container"
                  onScroll={event => {
                    timelineScrollTopRef.current = event.currentTarget.scrollTop;
                  }}
                  sx={{ p: 2, overflow: 'auto', height: '100%' }}
                >
                  <Stack spacing={2}>
                    <ExecutionTimelinePanel
                      runId={runId}
                      savedState={timelineStateRef.current}
                      onStateChange={next => {
                        timelineStateRef.current = next;
                      }}
                      onOpenNode={id => selectNode(id, { switchToFlow: true })}
                      onOpenMicroscope={spanId =>
                        openRunMicroscope({
                          tab: 'P6',
                          sourceKind: 'timeline_span',
                          sourceId: spanId ?? null
                        })
                      }
                    />
                    <CheckpointTimeTravelPanel
                      runId={runId}
                      onForked={id => navigate(`/runs/${id}`)}
                      onOpenMicroscope={checkpointId =>
                        openRunMicroscope({
                          tab: 'P6',
                          sourceKind: 'checkpoint',
                          sourceId: checkpointId ?? null
                        })
                      }
                    />
                  </Stack>
                </Box>
              )}

              {tab === 'compare' && (
                <Box sx={{ p: 2, overflow: 'auto', height: '100%' }}>
                  <RunCompareDiffView
                    runId={runId}
                    candidates={compareCandidates}
                    initialOtherRunId={compareTargetRunId || undefined}
                    onOpenRun={id => navigate(`/runs/${id}`)}
                  />
                </Box>
              )}

              {tab === 'list' && (
                <RunListView
                  detail={detail}
                  view={view}
                  onAction={handleAction}
                  onSelectNode={id => selectNode(id, { switchToFlow: true })}
                  onRecover={id =>
                    handleAction({ actionCode: 'RECOVER', checkpointId: id, enabled: true })
                  }
                  onSwitchRun={id => navigate(`/runs/${id}`)}
                  onSubmitSupplement={submitSupplement}
                  onArchiveTask={archiveTask}
                />
              )}
            </Box>
          }
          right={null}
        />
        {/* 全断点唯一检视面：桌面浮空片在画布区内保持挂载，时间轨/回放/交付视角也不丢失既有检查器入口。 */}
        {desktopFloat && node && inspectorOpen && (
          <FloatingGlassInspector open onClose={closeInspectorDrawer}>
            {inspector}
          </FloatingGlassInspector>
        )}
      </Box>

      <MicroscopeOverlay
        open={microscopeOpen}
        onClose={() => setMicroscopeOpen(false)}
        onClosed={handleMicroscopeClosed}
        initialTab={microscopeTab}
        originRoute={`${window.location.pathname}${window.location.search}${window.location.hash}`}
        selectedNodeId={selectedId}
        canvasViewport={microscopeSource.canvasViewport}
        triggerElementRef={microscopeTriggerRef}
        triggerElement={microscopeTriggerRef.current}
        sourceKind={microscopeSource.sourceKind}
        sourceId={microscopeSource.sourceId}
        panelP1={<ToolGatewayPanel tools={microscopeToolsForSource} />}
        panelP2={<ContextMicroscopePanel models={microscopeModelsForSource} />}
        panelP3={<MicroscopeP3Panel models={microscopeModels} />}
        panelP4={
          <Stack spacing={1.5}>
            {kernelMemoryMissing && (
              <Alert severity="info" data-testid="kernel-ring-memory-missing">
                {t('run.kernelRing.memoryMissing')}
              </Alert>
            )}
            <AssemblyBlueprintPanel
              node={node}
              attempts={microscopeAttempts}
              toolFunnel={nodeDetail.data?.toolFunnel ?? null}
              openedSkillIds={nodeDetail.data?.openedSkillIds ?? null}
              subagentLedger={nodeDetail.data?.subagentLedger ?? null}
            />
          </Stack>
        }
        panelP5={
          <MicroscopeP5Panel
            runId={runId}
            sourceKind={microscopeSource.sourceKind}
            revisionEdge={microscopeRevisionEdge}
            handoffEdge={microscopeHandoffEdge}
            nodes={view.nodes ?? EMPTY_LIST}
            attempts={microscopeAttempts}
            inbound={microscopeInbound}
            outbound={microscopeOutbound}
            openedSkillIds={nodeDetail.data?.openedSkillIds ?? null}
            subagentLedger={nodeDetail.data?.subagentLedger ?? null}
          />
        }
        panelP6={
          <Stack spacing={2} sx={{ p: 2 }}>
            <ExecutionTimelinePanel
              runId={runId}
              focusedSpanId={
                microscopeSource.sourceKind === 'timeline_span' ? microscopeSource.sourceId : null
              }
              onOpenMicroscope={spanId =>
                openRunMicroscope({
                  tab: 'P6',
                  sourceKind: 'timeline_span',
                  sourceId: spanId
                })
              }
            />
            <CheckpointTimeTravelPanel
              runId={runId}
              onForked={id => navigate(`/runs/${id}`)}
              focusedCheckpointId={
                microscopeSource.sourceKind === 'checkpoint' ? microscopeSource.sourceId : null
              }
              onOpenMicroscope={checkpointId =>
                openRunMicroscope({
                  tab: 'P6',
                  sourceKind: 'checkpoint',
                  sourceId: checkpointId
                })
              }
            />
            <RunCompareDiffView
              runId={runId}
              candidates={compareCandidates}
              initialOtherRunId={compareTargetRunId || undefined}
              onOpenRun={id => navigate(`/runs/${id}`)}
            />
            <ExternalTraceSection />
            <Box>
              <Button
                component="a"
                href={reportUrl(runId, 'REDACTED')}
                variant="outlined"
                size="small"
                data-testid="microscope-p6-report"
              >
                {t('microPrimitive.exportRedacted')}
              </Button>
            </Box>
          </Stack>
        }
      />

      <Drawer
        anchor="right"
        open={Boolean(inspectorOpen && node && !desktopFloat)}
        onClose={closeInspectorDrawer}
        slotProps={{ paper: { sx: { width: '100%', maxWidth: 440, backgroundImage: 'none' } } }}
      >
        {inspectorOpen && node ? inspector : null}
      </Drawer>

      <RunDiagnosticsDrawer
        open={diagnosticsOpen}
        runId={runId}
        onClose={() => setDiagnosticsRunId(null)}
      />

      <ErrorBoundary
        scope="drawer"
        resetKeys={[runId, handoffEdge?.fromNodeId, handoffEdge?.toNodeId]}
      >
        <HandoffEdgeDrawer
          open={Boolean(handoffEdge)}
          runId={runId}
          fromNodeId={handoffEdge?.fromNodeId ?? null}
          toNodeId={handoffEdge?.toNodeId ?? null}
          fromLabel={nodeTitle(
            (view.nodes ?? []).find(item => item.id === handoffEdge?.fromNodeId),
            '',
            locale
          )}
          toLabel={nodeTitle(
            (view.nodes ?? []).find(item => item.id === handoffEdge?.toNodeId),
            '',
            locale
          )}
          onClose={closeHandoffDrawer}
          onOpenMicroscope={edgeInfo => {
            const linked = { ...(handoffEdge ?? {}), ...(edgeInfo ?? {}) };
            openRunMicroscope({
              tab: 'P5',
              sourceKind: 'handoff_edge',
              sourceId: `${linked.fromNodeId ?? ''}->${linked.toNodeId ?? ''}`,
              handoffEdge: linked
            });
          }}
        />
      </ErrorBoundary>

      <ErrorBoundary scope="drawer" resetKeys={[runId]}>
        <ToolApprovalDrawer runId={runId} live={live} />
      </ErrorBoundary>
    </Box>
  );
}
