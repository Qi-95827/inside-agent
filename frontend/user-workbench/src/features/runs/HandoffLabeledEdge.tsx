import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react';
import { styled } from '@mui/material/styles';
import { useI18n } from '../../i18n/I18nProvider';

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
}

/**
 * 胶囊按钮：天然 `<button>`，支持 Tab 聚焦与 Enter/Space 激活。
 * 颜色全部走主题令牌，不引入任何硬编码色值。
 */
const CapsuleButton = styled('button')(({ theme }) => ({
  position: 'absolute',
  pointerEvents: 'all',
  padding: '2px 8px',
  borderRadius: '8px',
  border: `1px solid ${theme.palette.divider}`,
  background: theme.palette.background.paper,
  color: theme.palette.text.secondary,
  fontSize: 10.5,
  fontWeight: 600,
  lineHeight: 1.7,
  cursor: 'pointer',
  boxShadow: theme.shadows[1],
  whiteSpace: 'nowrap',
  '&:hover': {
    color: theme.palette.primary.main,
    borderColor: theme.palette.primary.main
  },
  '&:focus-visible': {
    outline: `2px solid ${theme.palette.primary.main}`,
    outlineOffset: 1
  }
}));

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
