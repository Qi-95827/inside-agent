import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';
import { styled } from '@mui/material/styles';
import { useI18n } from '../../i18n/I18nProvider';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';

/** 依赖边携带的最小投影；与 `RunFlowGraph` 的 `data.edge` 契约一致。 */
export interface HandoffEdgePayload {
  fromNodeId: string;
  toNodeId: string;
}

export interface HandoffEdgeData {
  edge?: HandoffEdgePayload;
  /** 起止节点显示名：拼入胶囊 aria-label，便于屏幕阅读器区分多条依赖边。 */
  fromLabel?: string;
  toLabel?: string;
  /** 仅 L2/L3 显示胶囊，L1 保持画布干净。 */
  showHandoffCapsule?: boolean;
  onOpenHandoff?: (edge: HandoffEdgePayload, trigger?: HTMLElement | null) => void;
  /** 单次交接光点：仅当唯一入边上游 COMPLETED 的实时 HANDOFF_ACCEPTED 命中时短暂为 true。 */
  pulseActive?: boolean;
}

/**
 * 胶囊按钮：天然 `<button>`，支持 Tab 聚焦与 Enter/Space 激活。
 * 直接消费 `--wb-*` CSS 变量，确保在 MUI v9 cssVariables 模式下随 `[data-wb-theme]` 即时切色，
 * 避免 `theme.palette.background.paper` 退化为静态浅色导致暗色模式出现白胶囊。
 */
const CapsuleButton = styled('button')({
  position: 'absolute',
  pointerEvents: 'all',
  padding: '2px 8px',
  borderRadius: '8px',
  border: '1px solid var(--wb-outline-strong)',
  background: 'var(--wb-surface)',
  color: 'var(--wb-text-secondary)',
  fontSize: 10.5,
  fontWeight: 600,
  lineHeight: 1.7,
  cursor: 'pointer',
  boxShadow: '0 1px 3px rgba(var(--wb-shadow-rgb), 0.16)',
  whiteSpace: 'nowrap',
  '&:hover': {
    color: 'var(--wb-primary)',
    borderColor: 'var(--wb-primary)'
  },
  '&:focus-visible': {
    outline: '2px solid var(--wb-primary)',
    outlineOffset: 1
  }
});

/**
 * 显性「交接」依赖边。
 *
 * <p>边线本身仍由 `<BaseEdge>` 绘制，单击/双击语义完全交给 React Flow 的 `onEdgeClick` /
 * `onEdgeDoubleClick`；只有胶囊按钮会 `stopPropagation`，避免一次点击同时打开抽屉与选中下游节点。
 */
export default function HandoffLabeledEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  data
}: EdgeProps) {
  const { t } = useI18n();
  const reducedMotion = usePrefersReducedMotion();
  const payload = (data ?? {}) as HandoffEdgeData;
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition
  });
  const edge = payload.edge;
  const capsuleEdge = payload.showHandoffCapsule ? edge : undefined;
  const fromLabel = payload.fromLabel?.trim() || capsuleEdge?.fromNodeId || '';
  const toLabel = payload.toLabel?.trim() || capsuleEdge?.toNodeId || '';
  const capsuleAriaLabel =
    fromLabel && toLabel
      ? t('handoff.edgeCapsuleAria', { from: fromLabel, to: toLabel })
      : t('handoff.edgeCapsule');

  const activate = (event: React.SyntheticEvent<HTMLButtonElement>) => {
    // 只开交接抽屉：不触发外层依赖边的 onSelectEdge，也不冒泡到画布。
    event.stopPropagation();
    event.preventDefault();
    if (capsuleEdge) payload.onOpenHandoff?.(capsuleEdge, event.currentTarget);
  };

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} interactionWidth={24} />
      {/*
        一次性交接光点：沿真实 edgePath 单程约 750ms，播完由上层清除 pulseActive。
        `prefers-reduced-motion: reduce` 时不做位移动画，只在边中点留一个静态光点。
        反思回边（revisionEdges）不走本组件，因此绝不会混入光点。
      */}
      {payload.pulseActive && edge && (
        <g
          data-testid={`edge-pulse-${edge.fromNodeId}:${edge.toNodeId}`}
          aria-hidden="true"
          pointerEvents="none"
        >
          <path
            d={edgePath}
            fill="none"
            stroke="var(--wb-primary)"
            strokeWidth={2.4}
            strokeLinecap="round"
            opacity={0.85}
          />
          {reducedMotion ? (
            <circle cx={labelX} cy={labelY} r={5} fill="var(--wb-primary)" opacity={0.95} />
          ) : (
            <circle r={5} fill="var(--wb-primary)" opacity={0.95}>
              <animateMotion dur="750ms" path={edgePath} fill="freeze" repeatCount="1" />
            </circle>
          )}
        </g>
      )}
      {capsuleEdge && (
        <EdgeLabelRenderer>
          <CapsuleButton
            type="button"
            className="nodrag nopan"
            data-testid={`edge-handoff-capsule-${capsuleEdge.fromNodeId}:${capsuleEdge.toNodeId}`}
            aria-label={capsuleAriaLabel}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`
            }}
            onClick={activate}
            onKeyDown={event => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              activate(event);
            }}
          >
            {t('handoff.edgeCapsule')}
          </CapsuleButton>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
