import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Stack, Typography, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow
} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import '@xyflow/react/dist/style.css';
import StatusChip from '../../components/StatusChip';
import { statusTone, nodeTitle } from '../../constants/labels';
import { nodeDuration } from '../../utils/format';
import { googleTokens } from '../../theme/googleTheme';
import { useThemeMode } from '../../theme/ThemeModeProvider';
import { useI18n } from '../../i18n/I18nProvider';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import HandoffLabeledEdge from '../runs/HandoffLabeledEdge';

const handleStyle = { opacity: 0, pointerEvents: 'none' };

const toneColor = {
  success: 'var(--wb-success-accent)',
  active: 'var(--wb-primary)',
  warning: 'var(--wb-warning-accent)',
  error: 'var(--wb-error-accent-soft)',
  neutral: 'var(--wb-text-disabled)',
  info: 'var(--wb-primary)'
};

/**
 * 节点卡片。
 *
 * <p>运行详情每 1.8s 轮询一次执行视图。若每次轮询都重建整张画布的节点组件，
 * 30 个节点的图会持续产生数百次无意义的样式与布局计算，滚动与抽屉都会卡顿。
 * 这里用 `memo` + 显式比较器，只在「节点数据、选中态、断点、紧凑模式、语言」真正变化时重绘。
 *
 * <p>React Query 的结构共享保证未变化的节点对象保持同一引用，因此比较器按引用比较 `node`
 * 即可；不为每个字段做深比较，避免把节省下来的渲染时间又花在比较上。
 */
/**
 * FlowNode 显式比较器（3C 契约）。
 *
 * <p>必须显式纳入新增微状态 `liveGate` 与 `pendingApproval`：目标节点状态变化时即时重绘，
 * 而引用未变的无关兄弟节点直接跳过——这是「节点级渲染隔离」的可断言部分。
 */
export function areFlowNodePropsEqual(previous, next) {
  return (
    previous.data.node === next.data.node &&
    previous.data.selected === next.data.selected &&
    previous.data.hasBreakpoint === next.data.hasBreakpoint &&
    previous.data.compact === next.data.compact &&
    previous.data.generatedAt === next.data.generatedAt &&
    previous.data.onSelect === next.data.onSelect &&
    previous.data.t === next.data.t &&
    previous.data.activity === next.data.activity &&
    previous.data.streaming === next.data.streaming &&
    previous.data.liveGate === next.data.liveGate &&
    previous.data.pendingApproval === next.data.pendingApproval
  );
}

/**
 * 「跟随执行」解除判据：按事件来源区分用户真实手势与程序化视口移动。
 *
 * <p>`@xyflow/system` 的程序化 `fitView` / `setCenter` 触发 move 时 `event` 为 `null`
 * 或带 `internal: true`；真实用户拖拽/缩放传入非空 DOM 事件，即便发生在程序化移动过程中
 * 也必须立即解除跟随，绝不因为定时器窗口吞掉用户操作。
 */
export function shouldReleaseFollow(event) {
  return event != null && !event.internal;
}

/**
 * 布局缓存键：节点 ID 序列 + 有效边序列 + 尺寸/间距。状态、计时、文本 delta 都不改变拓扑。
 */
export function topologyKeyOf(nodes = [], edges = [], width, height, gap) {
  return [
    nodes.map(node => node.id).join(','),
    edges.map(edge => `${edge.fromNodeId}:${edge.toNodeId}`).join(','),
    width,
    height,
    gap
  ].join('|');
}

const FlowNode = memo(function FlowNode({ data }) {
  const {
    node,
    selected,
    compact,
    onSelect,
    generatedAt,
    hasBreakpoint,
    t,
    activity,
    streaming,
    liveGate,
    pendingApproval
  } = data;
  const running = node.status === 'RUNNING';
  const duration = nodeDuration(node, generatedAt);
  const liveLabel = activity?.activityLabel || activity?.activityKind || null;
  return (
    <>
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Box
        role="button"
        tabIndex={0}
        aria-label={nodeTitle(node, t('common.unnamedStep'))}
        aria-pressed={selected}
        onClick={() => onSelect?.(node.id)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect?.(node.id);
          }
        }}
        sx={{
          width: compact ? 150 : 224,
          minHeight: compact ? 64 : 88,
          display: 'flex',
          bgcolor: 'var(--wb-surface)',
          border: `${selected || running ? '2px' : '1px'} solid ${
            running
              ? 'var(--wb-primary)'
              : selected
                ? 'var(--wb-text-secondary)'
                : googleTokens.outline
          }`,
          borderRadius: compact ? '12px' : '14px',
          overflow: 'hidden',
          cursor: 'pointer',
          boxShadow: running
            ? '0 0 0 4px rgba(var(--wb-primary-rgb), 0.1), 0 8px 20px rgba(var(--wb-primary-rgb), 0.16)'
            : selected
              ? '0 4px 14px rgba(var(--wb-shadow-rgb), 0.16)'
              : '0 1px 2px rgba(var(--wb-shadow-rgb), 0.1)',
          transition: 'border-color .18s ease, box-shadow .18s ease',
          '&:hover': { borderColor: 'var(--wb-primary)' }
        }}
      >
        <Box
          sx={{
            width: 4,
            flexShrink: 0,
            bgcolor: toneColor[statusTone(node.status)] || toneColor.neutral
          }}
        />
        <Stack
          spacing={compact ? 0.55 : 0.9}
          sx={{
            flex: 1,
            minWidth: 0,
            px: compact ? 1.1 : 1.6,
            py: compact ? 0.8 : 1.3,
            justifyContent: 'center'
          }}
        >
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', minWidth: 0 }}>
            <Typography
              noWrap
              title={nodeTitle(node)}
              sx={{
                flex: 1,
                minWidth: 0,
                fontSize: compact ? 12.5 : 14,
                fontWeight: 600,
                lineHeight: 1.35,
                color: googleTokens.text
              }}
            >
              {nodeTitle(node)}
            </Typography>
            {hasBreakpoint && (
              <Box
                component="span"
                title={t('run.breakpointTooltip')}
                sx={{
                  px: 0.6,
                  py: 0.1,
                  borderRadius: 6,
                  bgcolor: 'var(--wb-error-bg)',
                  color: 'var(--wb-error-fg)',
                  fontSize: 10,
                  fontWeight: 600,
                  flexShrink: 0
                }}
              >
                {t('run.breakpointBadge')}
              </Box>
            )}
          </Stack>
          <Stack direction="row" spacing={compact ? 0.6 : 1} sx={{ alignItems: 'center' }}>
            <StatusChip value={node.status} />
            {duration != null && (
              <Typography
                sx={{ fontSize: compact ? 10.5 : 11.5, color: googleTokens.textSecondary }}
              >
                {duration < 1000 ? `${Math.round(duration)}ms` : `${(duration / 1000).toFixed(1)}s`}
              </Typography>
            )}
            {node.attemptCount > 1 && !compact && (
              <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary }}>
                {t('run.attemptCount', { count: node.attemptCount })}
              </Typography>
            )}
          </Stack>
          {(liveLabel || streaming) && (
            // 运行期微状态：内容全部来自服务端 focus 与实时增量帧，不做本地推测。
            <Stack
              direction="row"
              spacing={0.5}
              data-testid="flow-node-live"
              sx={{ alignItems: 'center', minWidth: 0, mt: 0.1 }}
            >
              {streaming && (
                <Box
                  component="span"
                  sx={{
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    bgcolor: 'var(--wb-primary)',
                    flexShrink: 0,
                    animation: 'pulse 1.1s ease-in-out infinite',
                    '@keyframes pulse': {
                      '0%, 100%': { opacity: 0.35 },
                      '50%': { opacity: 1 }
                    },
                    '@media (prefers-reduced-motion: reduce)': {
                      animation: 'none'
                    }
                  }}
                />
              )}
              <Typography
                noWrap
                sx={{
                  fontSize: 10.5,
                  color: streaming ? 'var(--wb-info-fg)' : googleTokens.textSecondary,
                  fontWeight: streaming ? 600 : 400,
                  minWidth: 0
                }}
              >
                {streaming ? t('run.liveStreaming') : liveLabel}
              </Typography>
            </Stack>
          )}
          {(liveGate || pendingApproval) && (
            // 零额外请求的微状态：单条实时安检提示 + 真实待审批态，绝不为画布全量节点扇出 node-detail。
            <Stack
              direction="row"
              spacing={0.5}
              data-testid="flow-node-gate-row"
              sx={{ alignItems: 'center', minWidth: 0, mt: 0.1 }}
            >
              {pendingApproval && (
                <Box
                  component="span"
                  data-testid="flow-node-pending"
                  sx={{
                    px: 0.5,
                    borderRadius: 1,
                    bgcolor: 'var(--wb-warning-bg)',
                    color: 'var(--wb-warning-fg)',
                    fontSize: 10,
                    fontWeight: 600,
                    flexShrink: 0
                  }}
                >
                  {t('run.pendingApprovalBadge')}
                </Box>
              )}
              {liveGate && (
                <Typography
                  noWrap
                  data-testid={`flow-node-gate-${node.id}`}
                  title={[liveGate.tool, liveGate.label || liveGate.gate, liveGate.status]
                    .filter(Boolean)
                    .join(' · ')}
                  sx={{ fontSize: 10, color: 'var(--wb-warning-fg)', minWidth: 0 }}
                >
                  {[liveGate.tool, liveGate.label || liveGate.gate, liveGate.status]
                    .filter(Boolean)
                    .join(' · ')}
                </Typography>
              )}
            </Stack>
          )}
        </Stack>
      </Box>
      <Handle type="source" position={Position.Right} style={handleStyle} />
    </>
  );
}, areFlowNodePropsEqual);

const nodeTypes = { trace: FlowNode };
const edgeTypes = { handoff: HandoffLabeledEdge };

function layout(nodes, edges, width, height, gap) {
  const graph = new dagre.graphlib.Graph()
    .setGraph({
      rankdir: 'LR',
      nodesep: gap,
      ranksep: Math.round(gap * 1.6),
      marginx: 12,
      marginy: 12
    })
    .setDefaultEdgeLabel(() => ({}));

  nodes.forEach(node => graph.setNode(node.id, { width, height }));
  edges.forEach(edge => {
    if (graph.hasNode(edge.fromNodeId) && graph.hasNode(edge.toNodeId)) {
      graph.setEdge(edge.fromNodeId, edge.toNodeId);
    }
  });
  dagre.layout(graph);
  return new Map(
    nodes.map(node => {
      const point = graph.node(node.id);
      return [node.id, { x: point.x - width / 2, y: point.y - height / 2 }];
    })
  );
}

function FlowCanvas({
  nodes = [],
  edges = [],
  revisionEdges = [],
  runId,
  selectedId,
  selectedEdgeId,
  focusIds,
  breakpoints,
  generatedAt,
  viewportKey,
  activityByNode,
  streamingNodeId,
  liveGateByNode,
  pendingApprovalIds,
  activeNodeId,
  pulse,
  pulses,
  showHandoffCapsule = false,
  onSelectNode,
  onSelectEdge,
  onSelectRevisionEdge,
  onOpenHandoff,
  onViewportChange,
  restoreViewport,
  inspectorOpen = false
}) {
  const { t, locale } = useI18n();
  const { resolvedMode } = useThemeMode();
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down('lg'));
  const reducedMotion = usePrefersReducedMotion();
  const width = compact ? 150 : 224;
  const height = compact ? 64 : 88;
  const gap = compact ? 24 : 38;
  const { fitView, setCenter, getZoom, setViewport } = useReactFlow();

  // 显微镜关闭后按冻结快照恢复画布视口；只在明确传入快照时执行，绝不覆盖正常 fitView。
  const userViewportAdjustedRef = useRef(false);
  useEffect(() => {
    if (!restoreViewport?.viewport) return;
    userViewportAdjustedRef.current = true;
    setViewport(restoreViewport.viewport, { duration: 0 });
  }, [restoreViewport, setViewport]);

  // 3C 跟随执行：按事件来源识别用户手势；真实拖拽随时立即解除，程序化 fitView/setCenter 传空事件不误解除。
  const [followActive, setFollowActive] = useState(true);
  const lastCenteredRef = useRef(null);
  // 受控 nodes 尺寸持久化（按 runId 隔离）：@xyflow/react v13 的 adoptUserNodes 在每次传入
  // 不含 measured 的新节点对象时会把 internalNode.measured 与 handleBounds 同时清零，导致所有节点
  // 退回 visibility: hidden 且边卸载；通过 onNodesChange 吸收 dimensions 并回填，可彻底消除流式/刷新隐身。
  const [measuredByKey, setMeasuredByKey] = useState(() => new Map());
  // 交接脉冲只存「已播完的键集合」，有效边在渲染期直接按当前 runId 与入参同步派生，
  // 切换 runId 的首次提交即刻隔离旧光点，绝不依赖 useEffect 事后清理。
  const [expiredPulseKeys, setExpiredPulseKeys] = useState(() => new Set());
  const pulseExpiryTimersRef = useRef(new Map());

  // 回调引用稳定：父组件每次渲染都会传入新的内联函数，直接放进 data 会让 memo 完全失效。
  const handleSelect = useCallback(id => onSelectNode?.(id), [onSelectNode]);
  const handleEdgeSelect = useCallback(edge => onSelectEdge?.(edge), [onSelectEdge]);
  const handleRevisionEdgeSelect = useCallback(
    revisionEdge => onSelectRevisionEdge?.(revisionEdge),
    [onSelectRevisionEdge]
  );
  // 双击依赖边才打开交接透视：单击仍然只做「定位下游节点」，避免一个动作同时改两处选中态。
  const handleEdgeDoubleClick = useCallback(
    (_, edge) => {
      const picked = edgeSelection(edge);
      if (picked.edge) onOpenHandoff?.(picked.edge, null);
    },
    [onOpenHandoff]
  );
  // 胶囊按钮自带触发元素引用：抽屉关闭后用于归还键盘焦点。
  const handleCapsuleOpen = useCallback(
    (edge, trigger) => onOpenHandoff?.(edge, trigger ?? null),
    [onOpenHandoff]
  );

  // 布局层防重排：只有拓扑（节点 ID 序列 + 有效边序列 + 尺寸/间距）变化才重算 Dagre。
  // 轮询、计时推进、文本 delta 与安检进度都不会改变拓扑，因此 `dagre.layout` 恒为 0 新增。
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  const topologyKey = useMemo(
    () => topologyKeyOf(nodes, edges, width, height, gap),
    [nodes, edges, width, height, gap]
  );
  const positions = useMemo(
    () => layout(nodesRef.current, edgesRef.current, width, height, gap),
    // 依赖刻意收窄到稳定拓扑签名：nodes/edges 通过 ref 读取最新值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topologyKey]
  );
  const byId = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);

  useEffect(() => {
    userViewportAdjustedRef.current = false;
    if (!nodes.length) return undefined;
    const timer = setTimeout(() => {
      fitView({ padding: 0.2, maxZoom: 1, duration: reducedMotion ? 0 : 220 });
    }, 60);
    return () => clearTimeout(timer);
  }, [fitView, nodes.length, runId, viewportKey, compact, reducedMotion]);

  // 右侧浮空检视片展开/收起改变安全区时，仅在用户尚未手动平移/缩放的前提下自动重新适配视口，避免挡住最右节点。
  const prevInspectorOpenRef = useRef(inspectorOpen);
  useEffect(() => {
    if (prevInspectorOpenRef.current === inspectorOpen) return undefined;
    prevInspectorOpenRef.current = inspectorOpen;
    if (!nodes.length || userViewportAdjustedRef.current) return undefined;
    const timer = setTimeout(() => {
      fitView({ padding: 0.2, maxZoom: 1, duration: reducedMotion ? 0 : 220 });
    }, 60);
    return () => clearTimeout(timer);
  }, [inspectorOpen, fitView, nodes.length, reducedMotion]);

  // 只在「活跃节点真实切换」或用户手动重开时居中一次；文本增量绝不触发。
  useEffect(() => {
    if (!followActive) {
      lastCenteredRef.current = null;
      return undefined;
    }
    if (!activeNodeId || lastCenteredRef.current === activeNodeId) return undefined;
    const point = positions.get(activeNodeId);
    if (!point) return undefined;
    const zoom = Math.min(1, Math.max(0.5, getZoom()));
    setCenter(point.x + width / 2, point.y + height / 2, {
      zoom,
      duration: reducedMotion ? 0 : 320
    });
    lastCenteredRef.current = activeNodeId;
    return undefined;
  }, [followActive, activeNodeId, positions, width, height, setCenter, getZoom, reducedMotion]);

  // 汇总当前 runId 有效的交接脉冲（支持批量 pulses 数组与单条 pulse，渲染期同步按 runId 隔离）。
  const currentRunPulses = useMemo(() => {
    const raw = Array.isArray(pulses) ? pulses : pulse?.edgeId ? [pulse] : [];
    return raw
      .filter(item => item?.edgeId && (item.runId == null || item.runId === runId))
      .map(item => ({
        edgeId: item.edgeId,
        key: `${runId ?? ''}:${item.edgeId}:${item.runSeq ?? ''}`
      }));
  }, [pulses, pulse, runId]);

  // 渲染期直接算出当前仍在播放的边集合：切换 runId 的首次提交绝不携带旧运行的 pulseEdgeId。
  const activePulseEdgeIds = useMemo(() => {
    const set = new Set();
    for (const item of currentRunPulses) {
      if (!expiredPulseKeys.has(item.key)) set.add(item.edgeId);
    }
    return set;
  }, [currentRunPulses, expiredPulseKeys]);

  // 每条交接光点独立定时 750ms 后过期，播完自动清除；不连续闪烁。
  useEffect(() => {
    const timers = pulseExpiryTimersRef.current;
    for (const item of currentRunPulses) {
      if (expiredPulseKeys.has(item.key) || timers.has(item.key)) continue;
      const timer = setTimeout(() => {
        timers.delete(item.key);
        setExpiredPulseKeys(previous => {
          if (previous.has(item.key)) return previous;
          const next = new Set(previous);
          next.add(item.key);
          return next;
        });
      }, 750);
      timers.set(item.key, timer);
    }
  }, [currentRunPulses, expiredPulseKeys]);

  // 切换 runId 或卸载时清理全部过期计时器、过期键集合、节点测量缓存与上次居中记忆。
  useEffect(() => {
    const timers = pulseExpiryTimersRef.current;
    lastCenteredRef.current = null;
    setExpiredPulseKeys(new Set());
    setMeasuredByKey(previous => (previous.size === 0 ? previous : new Map()));
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, [runId]);

  const handleNodesChange = useCallback(
    changeset => {
      const list =
        typeof changeset?.toArray === 'function'
          ? changeset.toArray()
          : Array.isArray(changeset)
            ? changeset
            : [];
      if (list.length === 0) return;
      const prefix = `${runId ?? 'draft'}:`;
      setMeasuredByKey(previous => {
        let next = null;
        for (const change of list) {
          if (
            change?.type !== 'dimensions' ||
            !change.id ||
            !change.dimensions ||
            !(change.dimensions.width > 0) ||
            !(change.dimensions.height > 0)
          ) {
            continue;
          }
          const key = `${prefix}${change.id}`;
          const existing = previous.get(key);
          if (
            existing &&
            existing.width === change.dimensions.width &&
            existing.height === change.dimensions.height
          ) {
            continue;
          }
          if (!next) next = new Map(previous);
          next.set(key, {
            width: change.dimensions.width,
            height: change.dimensions.height
          });
        }
        return next ?? previous;
      });
    },
    [runId]
  );

  const handleMoveStart = useCallback(event => {
    // 真实用户手势传入非空 DOM 事件，随时立即解除跟随；程序化 move 传入 null，绝不误解除。
    if (shouldReleaseFollow(event)) {
      userViewportAdjustedRef.current = true;
      setFollowActive(false);
    }
  }, []);

  const toggleFollow = useCallback(() => {
    setFollowActive(previous => {
      const next = !previous;
      // 重新开启时允许立即对当前活跃节点居中一次。
      if (next) lastCenteredRef.current = null;
      return next;
    });
  }, []);

  const graphNodes = useMemo(() => {
    const prefix = `${runId ?? 'draft'}:`;
    return nodes.map(node => {
      const measured = measuredByKey.get(`${prefix}${node.id}`);
      return {
        id: node.id,
        type: 'trace',
        position: positions.get(node.id) ?? { x: 0, y: 0 },
        // 首帧兜底尺寸 + 回填真实测量尺寸：保证受控更新时 nodeHasDimensions 与 handleBounds 永不丢失。
        initialWidth: width,
        initialHeight: height,
        ...(measured ? { measured } : {}),
        draggable: false,
        selectable: false,
        data: {
          node,
          selected: selectedId === node.id,
          hasBreakpoint: Boolean(breakpoints?.has(node.id)),
          compact,
          onSelect: handleSelect,
          // 仅运行中且未结束的节点依赖快照生成时间计算实时耗时；已完成/待执行兄弟固定传 null，
          // 防止每次 executionView 刷新伴随 generatedAt 递增击穿无关兄弟节点的 React.memo。
          generatedAt:
            node.status === 'RUNNING' && node.startedAt && !node.finishedAt ? generatedAt : null,
          t,
          activity: activityByNode?.get(node.id) ?? null,
          streaming: streamingNodeId === node.id,
          // 3C 微状态：单条实时安检提示 + 真实待审批态，均不新增任何请求。
          liveGate: liveGateByNode?.get(node.id) ?? null,
          pendingApproval: Boolean(pendingApprovalIds?.has(node.id))
        }
      };
    });
  }, [
    runId,
    nodes,
    positions,
    width,
    height,
    measuredByKey,
    selectedId,
    breakpoints,
    compact,
    handleSelect,
    generatedAt,
    t,
    activityByNode,
    streamingNodeId,
    liveGateByNode,
    pendingApprovalIds
  ]);

  const graphEdges = useMemo(() => {
    const hasFocus = Boolean(focusIds?.size);
    const dependencyEdges = edges
      .filter(edge => byId.has(edge.fromNodeId) && byId.has(edge.toNodeId))
      .map(edge => {
        const id = `${edge.fromNodeId}:${edge.toNodeId}`;
        const selectedEdge = selectedEdgeId === id;
        const highlighted =
          selectedEdge ||
          edge.fromNodeId === selectedId ||
          edge.toNodeId === selectedId ||
          focusIds?.has(edge.fromNodeId) ||
          focusIds?.has(edge.toNodeId);
        const stroke = selectedEdge
          ? 'var(--wb-info-fg)'
          : highlighted
            ? googleTokens.primary
            : hasFocus
              ? 'var(--wb-edge-muted)'
              : 'var(--wb-node-border)';
        const fromLabel = nodeTitle(byId.get(edge.fromNodeId), edge.fromNodeId, locale);
        const toLabel = nodeTitle(byId.get(edge.toNodeId), edge.toNodeId, locale);
        return {
          id,
          source: edge.fromNodeId,
          target: edge.toNodeId,
          // 依赖边统一走 handoff 边组件：边线仍由 BaseEdge 绘制，胶囊按档位显隐。
          type: 'handoff',
          interactionWidth: 24,
          style: {
            stroke,
            strokeWidth: selectedEdge ? 2.75 : highlighted ? 2 : 1.6,
            opacity: highlighted || selectedEdge ? 1 : 0.9
          },
          data: {
            edge,
            fromLabel,
            toLabel,
            showHandoffCapsule,
            onOpenHandoff: handleCapsuleOpen,
            pulseActive: activePulseEdgeIds.has(id)
          },
          ariaLabel: t('run.flowDependency')
        };
      });

    const reflectionEdges = (revisionEdges ?? [])
      .filter(edge => byId.has(edge.reviewerNodeId) && byId.has(edge.targetNodeId))
      .map(edge => {
        const label = t('run.revisionEdge', {
          count: edge.revisionCount ?? 0,
          max: edge.maxRevisions ?? 0
        });
        return {
          id: `revision:${edge.reviewerNodeId}:${edge.targetNodeId}`,
          source: edge.reviewerNodeId,
          target: edge.targetNodeId,
          type: 'default',
          interactionWidth: 20,
          label,
          labelStyle: { fill: 'var(--wb-warning-fg)', fontSize: 10.5, fontWeight: 600 },
          labelBgStyle: { fill: 'var(--wb-warning-bg)', fillOpacity: 0.95 },
          labelBgPadding: [4, 2],
          labelBgBorderRadius: 4,
          style: { stroke: 'var(--wb-warning-fg)', strokeWidth: 1.5, strokeDasharray: '6 4' },
          data: { revisionEdge: edge },
          ariaLabel: label
        };
      });

    return [...dependencyEdges, ...reflectionEdges];
  }, [
    edges,
    byId,
    selectedEdgeId,
    selectedId,
    focusIds,
    revisionEdges,
    t,
    locale,
    showHandoffCapsule,
    handleCapsuleOpen,
    activePulseEdgeIds
  ]);

  return (
    <Box
      sx={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 280,
        bgcolor: googleTokens.canvas
      }}
    >
      <ReactFlow
        className="wb-readonly-flow"
        key={runId || 'draft'}
        forceColorMode={resolvedMode}
        style={{ '--xy-background-color': 'transparent' }}
        nodes={graphNodes}
        edges={graphEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onNodeClick={(_, node) => handleSelect(node.id)}
        onEdgeDoubleClick={handleEdgeDoubleClick}
        onEdgeClick={(_, edge) => {
          // 依赖边与反思回边是两种语义：反思回边没有 fromNodeId/toNodeId，
          // 若沿用依赖边的 data.edge 约定会把 undefined 传给页面并直接抛 TypeError。
          const picked = edgeSelection(edge);
          if (picked.revisionEdge) handleRevisionEdgeSelect(picked.revisionEdge);
          else if (picked.edge) handleEdgeSelect(picked.edge);
        }}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        elementsSelectable={false}
        deleteKeyCode={null}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        minZoom={0.25}
        maxZoom={1.6}
        onMoveStart={handleMoveStart}
        onMoveEnd={(_, viewport) => onViewportChange?.(viewport)}
      >
        <Background color="var(--wb-grid-dot)" gap={20} size={1.2} />
      </ReactFlow>
      {/*
        「跟随执行」开关：解除后永不置灰，可随时一键重开。只有用户真实拖拽/缩放
        （onMoveStart 的 event 非空）才自动解除，程序化 fitView / setCenter 绝不误判。
      */}
      <Box
        component="button"
        type="button"
        data-testid="flow-follow-toggle"
        aria-pressed={followActive}
        aria-label={t('run.followToggle')}
        title={t('run.followHint')}
        onClick={toggleFollow}
        sx={{
          position: 'absolute',
          bottom: 10,
          left: 10,
          zIndex: 5,
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          px: 1,
          py: 0.35,
          borderRadius: 1.5,
          border: '1px solid',
          borderColor: followActive ? 'var(--wb-primary)' : 'divider',
          bgcolor: 'var(--wb-overlay-bg)',
          color: followActive ? 'var(--wb-info-fg)' : 'text.secondary',
          fontSize: 11.5,
          fontWeight: 500,
          cursor: 'pointer',
          font: 'inherit'
        }}
      >
        <Box
          component="span"
          aria-hidden
          sx={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            bgcolor: followActive ? 'var(--wb-primary)' : 'var(--wb-text-disabled)'
          }}
        />
        {t('run.followToggle')}
      </Box>
      <Box
        role="note"
        sx={{
          position: 'absolute',
          right: 10,
          bottom: 10,
          px: 1,
          py: 0.5,
          borderRadius: 1,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: 'var(--wb-overlay-bg)',
          color: 'text.secondary',
          fontSize: 11.5,
          pointerEvents: 'none'
        }}
      >
        {t('run.edgeDoubleClickHint')}
      </Box>
    </Box>
  );
}

/**
 * 运行流程图：服务端节点与依赖为准，前端只负责布局。
 * 节点卡采用 M3 白底 + 左侧语义色条；运行节点高亮为 Google Blue。
 */

/**
 * 统一边点击载荷：反思回边携带结构化 revisionEdge，依赖边携带依赖投影。
 *
 * <p>导出该函数是为了让「图 → 页面」的契约被单测直接覆盖，而不是只在点击时才暴露未定义字段。
 */
export function edgeSelection(edge) {
  const revisionEdge = edge?.data?.revisionEdge;
  if (revisionEdge) return { revisionEdge, edge: null };
  return { revisionEdge: null, edge: edge?.data?.edge ?? null };
}

export default function RunFlowGraph(props) {
  return (
    <ReactFlowProvider>
      <FlowCanvas {...props} />
    </ReactFlowProvider>
  );
}
