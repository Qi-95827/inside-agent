import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';
import { AnimatePresence, m } from 'motion/react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { baseTransition, collapseMotion, collapseWrapperStyle } from './motionPresets';

export interface ReasoningCollapsibleProps {
  /** 折叠按钮文案（字数等由调用方按语言包拼接）。 */
  label: ReactNode;
  /** 思考链正文；为空时组件整体不渲染，绝不伪造思考区。 */
  reasoning: string;
  /**
   * `'auto'` 偏好下的默认展开判据。
   *
   * <p>实时块传 `Boolean(reasoning) && !content`：只输出思考链时自动展开，
   * 正文到达后自动收起让位；历史轮次卡传 `false`（默认收起）。
   */
  autoOpen?: boolean;
  /**
   * 偏好重置键：变更时把用户手动选择清回 `'auto'`。
   *
   * <p>实时块传 `streamsByNode[nodeId].bucketId`，同一节点的第二轮模型调用自然不会继承上一轮折叠态。
   */
  resetKey?: string | number | null;
  toggleTestId: string;
  panelTestId?: string;
  /** 标题行右侧的元信息（观察耗时等）。 */
  meta?: ReactNode;
  /** 始终可见的诚实提示（实时截断 / 整份载荷截断）。 */
  notice?: ReactNode;
  maxHeight?: number;
  /** 面板底色是否使用更轻的透明底（实时块用）。 */
  quiet?: boolean;
}

interface PreferenceState {
  key: string | number | null | undefined;
  preference: 'auto' | 'open' | 'closed';
}

const toggleSx = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 0.4,
  border: 'none',
  background: 'none',
  p: 0,
  cursor: 'pointer',
  color: 'text.secondary',
  font: 'inherit'
} as const;

/**
 * 思考链折叠块（Step 2C 薄封装）。
 *
 * <p>三态状态机：`auto` 由调用方给的判据推导；用户点击后锁定为 `open` / `closed`，
 * 之后的增量与 SSE 刷新都不再覆盖用户选择；`resetKey` 变化时回到 `auto`，
 * 用来隔离同一节点相邻两轮模型调用。
 *
 * <p>实现上用 `m.div` + `AnimatePresence` 只对容器做高度/透明度过渡，正文本身不加任何动画，
 * 因此高频 `MODEL_DELTA` / `MODEL_REASONING_DELTA` 不会逐字触发过渡。
 */
export default function ReasoningCollapsible({
  label,
  reasoning,
  autoOpen = false,
  resetKey = null,
  toggleTestId,
  panelTestId,
  meta,
  notice,
  maxHeight = 220,
  quiet = false
}: ReasoningCollapsibleProps) {
  const panelId = useId();
  const [state, setState] = useState<PreferenceState>({ key: resetKey, preference: 'auto' });

  // 键变化即视为全新一轮：直接把偏好读回 'auto'，不额外触发一次渲染。
  const preference = state.key === resetKey ? state.preference : 'auto';
  const open = preference === 'auto' ? autoOpen : preference === 'open';

  if (!reasoning.trim()) return null;

  const toggle = () => {
    setState({ key: resetKey, preference: open ? 'closed' : 'open' });
  };

  return (
    <Box data-testid={`${toggleTestId}-root`}>
      <Box
        component="button"
        type="button"
        onClick={toggle}
        data-testid={toggleTestId}
        aria-expanded={open}
        aria-controls={panelId}
        sx={toggleSx}
      >
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        <Typography variant="caption" sx={{ fontWeight: 600 }}>
          {label}
        </Typography>
        {meta}
      </Box>
      {notice}
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            key="panel"
            id={panelId}
            {...collapseMotion}
            transition={baseTransition}
            style={collapseWrapperStyle}
          >
            <Box
              data-testid={panelTestId}
              sx={{
                mt: 0.5,
                p: 1,
                borderRadius: 2,
                bgcolor: quiet ? 'action.hover' : 'background.paper',
                border: '1px dashed',
                borderColor: 'divider',
                whiteSpace: 'pre-wrap',
                fontSize: 12,
                lineHeight: 1.65,
                color: 'text.secondary',
                maxHeight,
                overflowY: 'auto'
              }}
            >
              {reasoning}
            </Box>
          </m.div>
        )}
      </AnimatePresence>
    </Box>
  );
}
