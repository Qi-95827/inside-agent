import type { ElementType, ReactNode } from 'react';
import Typography from '@mui/material/Typography';
import type { SxProps, Theme } from '@mui/material/styles';

export interface AccessibleEllipsisTextProps {
  /** 完整文本；同时作为 title 与可访问名称，截断时仍能被读屏与悬停读到。 */
  text: string;
  component?: ElementType;
  variant?: 'body1' | 'body2' | 'caption' | 'subtitle1' | 'subtitle2' | 'h6';
  sx?: SxProps<Theme>;
  testId?: string;
  children?: ReactNode;
}

/**
 * 单行省略文本：视觉截断但保留完整 title / aria-label。
 *
 * <p>长任务标题、工作区路径和 Agent 名称在窄屏不再溢出；完整值仍可被键盘/读屏获取。
 */
export default function AccessibleEllipsisText({
  text,
  component = 'span',
  variant = 'body2',
  sx,
  testId,
  children
}: AccessibleEllipsisTextProps) {
  return (
    <Typography
      component={component}
      variant={variant}
      noWrap
      title={text}
      aria-label={text}
      data-testid={testId}
      sx={{ minWidth: 0, maxWidth: '100%', ...sx }}
    >
      {children ?? text}
    </Typography>
  );
}
