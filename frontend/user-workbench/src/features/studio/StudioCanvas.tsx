import { useCallback, useMemo, useState, type CSSProperties } from 'react';
import { Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import {
  Background,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow
} from '@xyflow/react';
import type { Connection, Edge, Node, NodeChangeset, NodeProps, NodeTypes } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { googleTokens } from '../../theme/googleTheme';
import { useThemeMode } from '../../theme/ThemeModeProvider';
import { useI18n } from '../../i18n/I18nProvider';
import type { StudioDraft, StudioEdge, StudioNode, StudioRevisionEdge } from '../../types/studio';
import { edgeId, STUDIO_KEY_PATTERN, type StudioAgentAsset } from './studioDraft';

/** 资产拖拽时使用的 MIME 类型；只有本页面自己消费。 */
export const STUDIO_ASSET_MIME = 'application/x-studio-asset';

/**
 * 编辑态连接手柄：可见、高对比、12px 命中区。
 *
 * <p>颜色全部来自主题令牌，浅色/暗色都保持可分辨；只读画布（运行流程图与计划画布）仍在
 * 各自容器上显式隐藏手柄，不依赖全局样式。
 */
const handleStyle: CSSProperties = {
  width: 12,
  height: 12,
  borderRadius: 6,
  background: 'var(--wb-surface)',
  border: '2px solid var(--wb-primary)',
  boxShadow: '0 0 0 1px rgba(var(--wb-shadow-rgb), 0.24)',
  opacity: 1,
  pointerEvents: 'auto',
  zIndex: 2
};

const roleTone: Record<string, string> = {
  COORDINATOR: 'var(--wb-primary)',
  WORKER: 'var(--wb-success-accent)',
  REVIEWER: 'var(--wb-warning-fg)'
};

interface StudioNodeData extends Record<string, unknown> {
  node: StudioNode;
  selected: boolean;
  invalid: boolean;
}

interface StudioEdgeData extends Record<string, unknown> {
  edge: StudioEdge | null;
  revisionEdge: StudioRevisionEdge | null;
}

type StudioFlowNode = Node<StudioNodeData, 'studio'>;
type StudioFlowEdge = Edge<StudioEdgeData>;

/**
 * 节点卡片。
 *
 * <p>画布只负责呈现：错误标红来自校验结果，断点标记来自节点自身的 `breakpointBefore`，都不做本地推断。
 */
function StudioNodeCard({ data }: NodeProps<StudioFlowNode>) {
  const { t } = useI18n();
  const node = data.node;
  const accent = roleTone[String(node.semanticRole).toUpperCase()] ?? googleTokens.neutralFg;
  return (
    <>
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Box
        data-testid={`studio-node-${node.key}`}
        sx={{
          width: 188,
          bgcolor: 'var(--wb-surface)',
          border: `${data.selected || data.invalid ? '2px' : '1px'} solid ${
            data.invalid
              ? googleTokens.errorFg
              : data.selected
                ? 'var(--wb-text-secondary)'
                : googleTokens.outline
          }`,
          borderRadius: '14px',
          boxShadow: data.selected
            ? '0 4px 14px rgba(var(--wb-shadow-rgb), 0.16)'
            : '0 1px 2px rgba(var(--wb-shadow-rgb), 0.1)',
          overflow: 'hidden',
          display: 'flex'
        }}
      >
        <Box sx={{ width: 4, flexShrink: 0, bgcolor: accent }} />
        <Stack spacing={0.4} sx={{ px: 1.3, py: 1, minWidth: 0, flex: 1 }}>
          <Typography
            noWrap
            title={node.label || node.key}
            sx={{ fontSize: 13, fontWeight: 600, color: googleTokens.text }}
          >
            {node.label || node.key}
          </Typography>
          <Typography noWrap sx={{ fontSize: 10.5, color: googleTokens.textSecondary }}>
            {t(`studio.role.${String(node.semanticRole).toUpperCase()}`)} ·{' '}
            {t('studio.node.versionTag', { version: node.definitionVersion ?? '—' })}
          </Typography>
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', minWidth: 0 }}>
            <Box
              component="span"
              sx={{
                fontFamily: googleTokens.mono,
                fontSize: 9.5,
                color: googleTokens.textSecondary,
                maxWidth: 108,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {node.key}
            </Box>
            {node.breakpointBefore && (
              <Box
                component="span"
                sx={{
                  px: 0.5,
                  borderRadius: 6,
                  bgcolor: googleTokens.warningBg,
                  color: googleTokens.warningFg,
                  fontSize: 9.5,
                  fontWeight: 600
                }}
              >
                {t('studio.node.breakpoint')}
              </Box>
            )}
            {data.invalid && (
              <Box
                component="span"
                sx={{
                  px: 0.5,
                  borderRadius: 6,
                  bgcolor: googleTokens.errorBg,
                  color: googleTokens.errorFg,
                  fontSize: 9.5,
                  fontWeight: 600
                }}
              >
                {t('studio.node.invalid')}
              </Box>
            )}
          </Stack>
        </Stack>
      </Box>
      <Handle type="source" position={Position.Right} style={handleStyle} />
    </>
  );
}

// 自定义节点类型：`NodeTypes` 的宽泛签名与泛型 `NodeProps` 之间没有可直接推导的交集，
// 这里一次性收敛到受检的实现上，避免每个使用点各写一个断言。
const nodeTypes = { studio: StudioNodeCard } as unknown as NodeTypes;

/** 画布坐标：拖拽落点与 `posX/posY` 一致，取整后提交。 */
export type StudioDropResult =
  | (StudioAgentAsset & { position: { x: number; y: number } })
  | { kind: 'tool'; id: string; name: string };

export interface StudioCanvasProps {
  draft: StudioDraft;
  selectedNodeKey: string | null;
  selectedEdgeId: string | null;
  invalidNodeKeys: Set<string>;
  invalidEdgeKeys: Set<string>;
  /** 投放资产；工具会被页面拒绝并给出解释。 */
  onDropAsset: (drop: StudioDropResult) => void;
  onConnect: (from: string, to: string) => void;
  onSelectNode: (key: string | null) => void;
  onSelectEdge: (id: string | null) => void;
  onMoveNode: (key: string, position: { x: number; y: number }) => void;
}

function FlowCanvas({
  draft,
  selectedNodeKey,
  selectedEdgeId,
  invalidNodeKeys,
  invalidEdgeKeys,
  onDropAsset,
  onConnect,
  onSelectNode,
  onSelectEdge,
  onMoveNode
}: StudioCanvasProps) {
  const { t } = useI18n();
  const { resolvedMode } = useThemeMode();
  const { screenToFlowPosition } = useReactFlow();
  // 拖拽期间的临时坐标：拖完才写回草稿，避免每移动一像素就触发一次防抖校验。
  const [dragging, setDragging] = useState<Record<string, { x: number; y: number }>>({});
  // 真实测量尺寸：@xyflow/react 13.x 通过 dimensions 变更回传，丢掉它会让连线和手柄定位失准。
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [connectFrom, setConnectFrom] = useState('');
  const [connectTo, setConnectTo] = useState('');

  const graphNodes = useMemo<StudioFlowNode[]>(
    () =>
      draft.nodes.map(node => ({
        id: node.key,
        type: 'studio',
        position: dragging[node.key] ?? { x: node.posX ?? 0, y: node.posY ?? 0 },
        measured: measured[node.key],
        draggable: true,
        selectable: false,
        data: {
          node,
          selected: selectedNodeKey === node.key,
          invalid: invalidNodeKeys.has(node.key)
        }
      })),
    [draft.nodes, dragging, invalidNodeKeys, measured, selectedNodeKey]
  );

  const graphEdges = useMemo<StudioFlowEdge[]>(() => {
    const known = new Set(draft.nodes.map(node => node.key));
    const dependencyEdges = draft.edges
      .filter(edge => known.has(edge.from) && known.has(edge.to))
      .map(edge => {
        const id = edgeId(edge.from, edge.to);
        const invalid = invalidEdgeKeys.has(id);
        const selected = selectedEdgeId === id;
        const stroke = invalid
          ? googleTokens.errorFg
          : selected
            ? 'var(--wb-info-fg)'
            : 'var(--wb-node-border)';
        return {
          id,
          source: edge.from,
          target: edge.to,
          type: 'default',
          interactionWidth: 24,
          style: {
            stroke,
            strokeWidth: invalid || selected ? 2.4 : 1.6
          },
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: stroke },
          label: edge.handoffContract ? t('studio.canvas.contractEdge') : undefined,
          labelStyle: { fill: 'var(--wb-text-secondary)', fontSize: 10 },
          labelBgStyle: { fill: 'var(--wb-surface)', fillOpacity: 0.9 },
          data: { edge, revisionEdge: null }
        };
      });
    const revisionEdges = draft.revisionEdges
      .filter(edge => known.has(edge.reviewer) && known.has(edge.target))
      .map(edge => ({
        id: `revision:${edge.reviewer}:${edge.target}`,
        source: edge.reviewer,
        target: edge.target,
        type: 'default',
        interactionWidth: 20,
        label: t('studio.canvas.revisionEdge', { max: edge.maxRevisions }),
        labelStyle: { fill: 'var(--wb-warning-fg)', fontSize: 10, fontWeight: 600 },
        labelBgStyle: { fill: 'var(--wb-warning-bg)', fillOpacity: 0.95 },
        style: { stroke: 'var(--wb-warning-fg)', strokeWidth: 1.5, strokeDasharray: '6 4' },
        data: { edge: null, revisionEdge: edge }
      }));
    return [...dependencyEdges, ...revisionEdges];
  }, [draft.edges, draft.nodes, draft.revisionEdges, invalidEdgeKeys, selectedEdgeId, t]);

  const handleNodesChange = useCallback((changes: NodeChangeset<StudioFlowNode>) => {
    const positions: Record<string, { x: number; y: number }> = {};
    const sizes: Record<string, { width: number; height: number }> = {};
    for (const change of changes.toArray()) {
      if (change.type === 'position' && change.position) {
        positions[change.id] = change.position;
      }
      // 13.x 用 dimensions 回传真实尺寸；宽度或高度为 0 时忽略，避免把手柄/连线定位到 0×0。
      if (change.type === 'dimensions' && change.dimensions) {
        const { width, height } = change.dimensions;
        if (width > 0 && height > 0) sizes[change.id] = { width, height };
      }
    }
    if (Object.keys(positions).length) {
      setDragging(previous => ({ ...previous, ...positions }));
    }
    if (Object.keys(sizes).length) {
      setMeasured(previous => ({ ...previous, ...sizes }));
    }
  }, []);

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const raw = event.dataTransfer?.getData(STUDIO_ASSET_MIME);
      if (!raw) return;
      let asset: unknown;
      try {
        asset = JSON.parse(raw);
      } catch {
        return;
      }
      if (!asset || typeof asset !== 'object') return;
      const candidate = asset as { kind?: string };
      if (
        candidate.kind !== 'private-agent' &&
        candidate.kind !== 'builtin-role' &&
        candidate.kind !== 'tool'
      ) {
        return;
      }
      // 工具不能单独成为节点：后端草稿节点没有工具字段，工具是通过 Agent 定义绑定的。
      if (candidate.kind === 'tool') {
        onDropAsset(asset as { kind: 'tool'; id: string; name: string });
        return;
      }
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      onDropAsset({
        ...(asset as StudioAgentAsset),
        position: { x: Math.round(position.x), y: Math.round(position.y) }
      });
    },
    [onDropAsset, screenToFlowPosition]
  );

  return (
    <Box
      data-testid="studio-canvas-root"
      sx={{
        position: 'relative',
        overflow: 'hidden',
        width: '100%',
        height: '100%',
        minHeight: 360,
        bgcolor: googleTokens.canvas
      }}
      onDragOver={event => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      }}
      onDrop={handleDrop}
    >
      {draft.nodes.length === 0 && (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            pointerEvents: 'none',
            zIndex: 3
          }}
        >
          <Typography variant="body2" color="text.secondary">
            {t('studio.canvas.empty')}
          </Typography>
        </Box>
      )}
      <Stack
        data-testid="studio-keyboard-connect"
        direction="row"
        spacing={0.75}
        useFlexGap
        sx={{
          position: 'absolute',
          top: 8,
          right: 8,
          zIndex: 4,
          maxWidth: 'calc(100% - 16px)',
          flexWrap: 'wrap',
          alignItems: 'center',
          bgcolor: 'var(--wb-surface)',
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 2,
          px: 1,
          py: 0.5
        }}
      >
        <TextField
          select
          size="small"
          label={t('studio.canvas.connectFrom')}
          value={connectFrom}
          onChange={event => setConnectFrom(event.target.value)}
          sx={{ width: 132 }}
        >
          {draft.nodes.map(node => (
            <MenuItem key={node.key} value={node.key}>
              {node.label || node.key}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label={t('studio.canvas.connectTo')}
          value={connectTo}
          onChange={event => setConnectTo(event.target.value)}
          sx={{ width: 132 }}
        >
          {draft.nodes.map(node => (
            <MenuItem key={node.key} value={node.key}>
              {node.label || node.key}
            </MenuItem>
          ))}
        </TextField>
        <Button
          size="small"
          variant="outlined"
          disabled={!connectFrom || !connectTo || connectFrom === connectTo}
          onClick={() => {
            onConnect(connectFrom, connectTo);
            setConnectFrom('');
            setConnectTo('');
          }}
        >
          {t('studio.canvas.connectAction')}
        </Button>
      </Stack>
      <ReactFlow
        forceColorMode={resolvedMode}
        style={{ '--xy-background-color': 'transparent' } as CSSProperties}
        nodes={graphNodes}
        edges={graphEdges}
        nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        onNodeDragStop={(_, node) => {
          onMoveNode(node.id, { x: node.position.x, y: node.position.y });
          setDragging(previous => {
            if (!previous[node.id]) return previous;
            const next = { ...previous };
            delete next[node.id];
            return next;
          });
        }}
        onNodeClick={(_, node) => onSelectNode(node.id)}
        onEdgeClick={(_, edge) => {
          const data = edge.data;
          if (data?.revisionEdge) {
            onSelectEdge(edgeId(data.revisionEdge.reviewer, data.revisionEdge.target));
            return;
          }
          if (data?.edge) onSelectEdge(edgeId(data.edge.from, data.edge.to));
        }}
        onPaneClick={() => onSelectNode(null)}
        onConnect={(connection: Connection) => {
          if (connection.source && connection.target) {
            onConnect(connection.source, connection.target);
          }
        }}
        nodesConnectable
        nodesFocusable={false}
        elementsSelectable
        deleteKeyCode={null}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        minZoom={0.25}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="var(--wb-grid-dot)" gap={20} size={1.2} />
      </ReactFlow>
    </Box>
  );
}

/**
 * 三栏工作室中间画布。
 *
 * <p>实线是交接边（`from -> to` 表示 `to` 依赖 `from`），虚线是反思回边；节点拖入位置即 `posX/posY`。
 * 组件只把「用户动作」抛给页面，草稿的唯一写入口在页面里，保证校验与保存看到的是同一份草稿。
 */
export default function StudioCanvas(props: StudioCanvasProps) {
  return (
    <ReactFlowProvider>
      <FlowCanvas {...props} />
    </ReactFlowProvider>
  );
}

/** 节点标识是否合法（供检查器即时提示，不必等防抖校验）。 */
export function isValidNodeKey(key: string): boolean {
  return STUDIO_KEY_PATTERN.test(key);
}

/** 资产是否可投放成节点：只有 Agent 与内置角色可以。 */
export function isNodeAsset(kind: string | undefined): boolean {
  return kind === 'private-agent' || kind === 'builtin-role';
}

/** 供其它模块复用的节点标识常量。 */
export const STUDIO_NODE_KEY_PATTERN = STUDIO_KEY_PATTERN;
