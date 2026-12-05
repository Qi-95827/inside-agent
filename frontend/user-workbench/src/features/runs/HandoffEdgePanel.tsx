import { useState } from 'react';
import { Box, Button, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import KeyboardArrowDownRounded from '@mui/icons-material/KeyboardArrowDownRounded';
import KeyboardArrowUpRounded from '@mui/icons-material/KeyboardArrowUpRounded';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import { nodeTitle } from '../../constants/labels';
import type { EdgeView, NodeView } from '../../types/workbench';

/** 交接边面板的输入。 */
export interface HandoffEdgePanelProps {
  edges: EdgeView[];
  nodes: NodeView[];
  onOpen: (edge: EdgeView) => void;
}

/**
 * 交接边面板：流程图旁的边清单。
 *
 * <p>画布上的边点击仍用于「定位下游节点」；三列透视需要额外一次明确的打开动作，因此这里给出当前运行的
 * 全部依赖边清单，点一项就打开对应边的交接抽屉。没有边时整体不渲染，避免留下空面板。
 */
export default function HandoffEdgePanel({ edges, nodes, onOpen }: HandoffEdgePanelProps) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const labelOf = (nodeId: string) =>
    nodeTitle(
      nodes.find(node => node.id === nodeId),
      nodeId,
      locale
    );

  if (!edges || edges.length === 0) return null;

  return (
    <Box
      data-testid="handoff-edge-panel"
      sx={{
        position: 'absolute',
        top: 16,
        right: 16,
        zIndex: 3,
        width: expanded ? 288 : 'auto',
        bgcolor: 'var(--wb-overlay-bg)',
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: 3,
        boxShadow: '0 2px 10px rgba(var(--wb-shadow-rgb), 0.12)',
        overflow: 'hidden'
      }}
    >
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', px: 1, py: 0.5 }}>
        <Typography sx={{ fontSize: 12, fontWeight: 600, flex: 1 }}>
          {t('handoff.panel.title', { count: edges.length })}
        </Typography>
        <Tooltip title={expanded ? t('handoff.panel.collapse') : t('handoff.panel.expand')}>
          <IconButton size="small" onClick={() => setExpanded(value => !value)}>
            {expanded ? (
              <KeyboardArrowUpRounded fontSize="small" />
            ) : (
              <KeyboardArrowDownRounded fontSize="small" />
            )}
          </IconButton>
        </Tooltip>
      </Stack>
      {expanded && (
        <Box sx={{ maxHeight: 260, overflowY: 'auto', px: 1, pb: 1 }}>
          <Stack spacing={0.5}>
            {edges.map(edge => (
              <Button
                key={`${edge.fromNodeId}:${edge.toNodeId}`}
                size="small"
                variant="text"
                onClick={() => onOpen(edge)}
                sx={{
                  justifyContent: 'flex-start',
                  textAlign: 'left',
                  fontSize: 11.5,
                  minHeight: 30,
                  px: 1
                }}
              >
                <Box component="span" sx={{ whiteSpace: 'normal' }}>
                  {labelOf(edge.fromNodeId)} → {labelOf(edge.toNodeId)}
                </Box>
              </Button>
            ))}
          </Stack>
        </Box>
      )}
    </Box>
  );
}
