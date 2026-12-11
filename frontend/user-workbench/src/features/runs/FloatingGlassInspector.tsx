import type { ReactNode } from 'react';
import { Box, Drawer, useMediaQuery } from '@mui/material';
import { DESKTOP_MEDIA_QUERY } from '../../theme/breakpoints';

type Props = {
  open: boolean;
  onClose?: () => void;
  /** 真实节点检视器（断点、取消、交接/修订提示、深链与玻璃盒入口全部由它承载）。 */
  children?: ReactNode;
};

/**
 * 空间画布右侧唯一节点检视面。
 *
 * <p>桌面（≥760px）浮在画布右缘并留出安全区；窄屏退化为右侧 Drawer。组件本身只负责
 * 位置、玻璃壳与可达性，不复制任何检视逻辑，避免与真实 NodeInspector 产生两套行为。
 */
export default function FloatingGlassInspector({ open, onClose, children }: Props) {
  const desktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  if (!open) return null;
  const body = (
    <Box
      className="ia-glass"
      data-testid="floating-glass-inspector"
      data-variant={desktop ? 'floating' : 'drawer'}
      sx={{
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 3,
        bgcolor: 'var(--wb-surface)'
      }}
    >
      {children ?? null}
    </Box>
  );
  if (desktop) {
    return (
      <Box
        data-testid="floating-glass-inspector-shell"
        sx={{
          position: 'absolute',
          right: '16px',
          top: '16px',
          bottom: '16px',
          width: 'clamp(360px, 30vw, 404px)',
          zIndex: 4,
          pointerEvents: 'auto',
          boxShadow: '0 16px 40px rgba(var(--wb-shadow-rgb), 0.18)'
        }}
      >
        {body}
      </Box>
    );
  }
  return (
    <Drawer anchor="right" open onClose={onClose} hideBackdrop>
      <Box sx={{ width: 360, height: '100%', p: 1 }}>{body}</Box>
    </Drawer>
  );
}
