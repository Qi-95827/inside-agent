import { useMemo } from 'react';
import { Box, Typography } from '@mui/material';
import type { TeachingKeyed } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';

export function keyedParams(keyed: TeachingKeyed): Record<string, string> {
  return Object.fromEntries(keyed.slots.map(slot => [slot.name, slot.value]));
}

/** 服务端只返回词典键与类型化槽位；这里只做插值，不用运行文本拼 i18n 键。 */
export function KeyedText({ keyed }: { keyed: TeachingKeyed }) {
  const { t } = useI18n();
  return <>{t(keyed.key, keyedParams(keyed))}</>;
}

const HEX_LIKE_PATTERN = /^[0-9a-fA-F]+$/;
const SHORT_PREFIX_LEN = 12;
const COLLAPSE_MIN_LEN = 20;

export function hasPrefixCollision(value: string, peers: readonly string[]): boolean {
  const prefix = value.slice(0, SHORT_PREFIX_LEN);
  return peers.some(peer => peer !== value && peer.slice(0, SHORT_PREFIX_LEN) === prefix);
}

interface ShortHashValueProps {
  value: string;
  peers?: readonly string[];
  fontSize?: number;
  fontWeight?: number;
  testId?: string;
}

/**
 * 碰撞安全的短哈希/长标识展示组件：
 * - 超过 20 字符且为纯十六进制摘要，并在同组无前 12 位碰撞时首屏显示 12 位短前缀；
 * - 提供原生 <details> 展开完整值，避免大段 64 位 SHA 撑爆首屏同时保持完整文本可查阅。
 */
export function ShortHashValue({
  value,
  peers = [],
  fontSize = 13,
  fontWeight = 500,
  testId
}: ShortHashValueProps) {
  const { t } = useI18n();
  const shouldFold = useMemo(() => {
    if (value.length <= COLLAPSE_MIN_LEN) return false;
    if (!HEX_LIKE_PATTERN.test(value)) return false;
    return !hasPrefixCollision(value, peers);
  }, [value, peers]);

  if (!shouldFold) {
    return (
      <Typography
        component="code"
        data-testid={testId}
        sx={{
          display: 'block',
          mt: 0.4,
          fontFamily: googleTokens.mono,
          fontSize,
          fontWeight,
          lineHeight: 1.5,
          overflowWrap: 'anywhere',
          wordBreak: 'break-all'
        }}
      >
        {value}
      </Typography>
    );
  }

  return (
    <Box
      component="details"
      data-testid={testId}
      sx={{
        mt: 0.4,
        '& summary': {
          cursor: 'pointer',
          minHeight: 32,
          display: 'list-item',
          fontFamily: googleTokens.mono,
          fontSize,
          fontWeight,
          lineHeight: 1.5,
          overflowWrap: 'anywhere'
        }
      }}
    >
      <summary>
        {value.slice(0, SHORT_PREFIX_LEN)}…
        <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>
          {t('teaching.ui.expandFullValue')}
        </Typography>
      </summary>
      <Typography
        component="code"
        sx={{
          display: 'block',
          mt: 0.4,
          p: 0.75,
          borderRadius: '8px',
          bgcolor: 'action.hover',
          fontFamily: googleTokens.mono,
          fontSize: 12,
          lineHeight: 1.5,
          overflowWrap: 'anywhere',
          wordBreak: 'break-all'
        }}
      >
        {value}
      </Typography>
    </Box>
  );
}
