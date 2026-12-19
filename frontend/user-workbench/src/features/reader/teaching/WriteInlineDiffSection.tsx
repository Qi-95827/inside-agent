import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { ChevronDown, ChevronUp, GitCompare } from 'lucide-react';
import { readerApi } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import { computeLineDiff, INLINE_DIFF_MAX_CHARS, type LineDiffResult } from './lineDiff';

export interface DiffRecordRef {
  recordId: string;
  revision: number;
  blockId?: string | null;
}

interface WriteInlineDiffSectionProps {
  runId: string;
  cardKey: string;
  beforeRef: DiffRecordRef;
  afterRef: DiffRecordRef;
}

const SLICE_MAX_BYTES = INLINE_DIFF_MAX_CHARS;

/**
 * 从留存内容中安全提取源码正文：
 * - 若为 JSON 且存在白名单键 data.content 或 content（字符串），提取之；
 * - 若仅包含哈希/摘要对象而无源码正文，返回 null 以诚实降级；
 * - 否则原样返回纯文本。
 */
function extractSourceText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const data = parsed.data;
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const inner = (data as Record<string, unknown>).content;
          if (typeof inner === 'string') return inner;
          // InsideAgent 工具回执信封形态（含 status 且 data 对象无字符串 content），绝不当作源码正文做 diff
          if ('status' in parsed) return null;
        }
        if (typeof parsed.content === 'string') return parsed.content;
        // 仅含摘要/哈希元字段时绝不伪造行级全文 diff
        const keys = Object.keys(parsed);
        const onlyDigestMeta =
          keys.length > 0 &&
          keys.every(k => /sha|hash|digest|bytes|revision|status|version|gate/i.test(k));
        if (onlyDigestMeta) return null;
      }
    } catch {
      return rawText;
    }
  }
  return rawText;
}

/**
 * 写文件对照卡原位 Before/After 行级 Diff：
 * - 默认折叠（零自动网络请求，不影响 D12 性能红线）；
 * - 展开时使用单调递增 epoch + AbortController 并发拉取两侧留存正文；
 * - 任一侧失败或仅留存摘要时诚实降级，绝不伪造 diff；
 * - 严禁原始 HTML 注入，所有行文本以 React 文本节点安全渲染。
 */
export function WriteInlineDiffSection({
  runId,
  cardKey,
  beforeRef,
  afterRef
}: WriteInlineDiffSectionProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [diff, setDiff] = useState<LineDiffResult | null>(null);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const resetAndAbort = useCallback(() => {
    epochRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setUnavailable(false);
    setDiff(null);
  }, []);

  // 切换卡片/记录引用或卸载时立即 abort 旧请求并复位状态
  useEffect(() => {
    setExpanded(false);
    resetAndAbort();
    return () => {
      epochRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [
    runId,
    cardKey,
    beforeRef.recordId,
    beforeRef.revision,
    afterRef.recordId,
    afterRef.revision,
    resetAndAbort
  ]);

  const handleToggle = useCallback(async () => {
    if (expanded) {
      setExpanded(false);
      resetAndAbort();
      return;
    }
    setExpanded(true);
    const epoch = ++epochRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    setUnavailable(false);
    setDiff(null);
    try {
      const [beforeSlice, afterSlice] = await Promise.all([
        readerApi.recordContent(
          runId,
          beforeRef.recordId,
          { revision: beforeRef.revision, startByte: '0', maxBytes: SLICE_MAX_BYTES },
          { signal: ctrl.signal }
        ),
        readerApi.recordContent(
          runId,
          afterRef.recordId,
          { revision: afterRef.revision, startByte: '0', maxBytes: SLICE_MAX_BYTES },
          { signal: ctrl.signal }
        )
      ]);
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      const beforeSource = extractSourceText(beforeSlice.text);
      const afterSource = extractSourceText(afterSlice.text);
      if (beforeSource === null || afterSource === null) {
        setUnavailable(true);
        return;
      }
      setDiff(computeLineDiff(beforeSource, afterSource));
    } catch {
      if (epoch !== epochRef.current || ctrl.signal.aborted) return;
      setUnavailable(true);
    } finally {
      if (epoch === epochRef.current && !ctrl.signal.aborted) {
        setLoading(false);
      }
    }
  }, [expanded, resetAndAbort, runId, beforeRef, afterRef]);

  return (
    <Box
      data-testid="write-inline-diff-section"
      sx={{
        mt: 1.5,
        p: { xs: 1.25, sm: 1.5 },
        borderRadius: 2,
        bgcolor: 'action.hover',
        border: '1px solid',
        borderColor: 'divider',
        display: 'flex',
        flexDirection: 'column',
        gap: 1
      }}
    >
      <Button
        size="small"
        variant="outlined"
        onClick={() => void handleToggle()}
        startIcon={<GitCompare size={14} />}
        endIcon={expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        data-testid="write-inline-diff-toggle"
        aria-expanded={expanded}
        sx={{ alignSelf: 'flex-start', minHeight: 40, borderRadius: '10px' }}
      >
        {expanded ? t('teaching.diff.collapse') : t('teaching.diff.expand')}
      </Button>

      {expanded && loading && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 0.75 }}>
          <CircularProgress size={15} />
          <Typography variant="caption" color="text.secondary">
            {t('teaching.diff.loading')}
          </Typography>
        </Stack>
      )}

      {expanded && !loading && unavailable && (
        <Alert severity="info" data-testid="write-inline-diff-unavailable">
          {t('teaching.diff.unavailable')}
        </Alert>
      )}

      {expanded && !loading && diff && (
        <Box data-testid="write-inline-diff-body" sx={{ minWidth: 0 }}>
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 0.75 }}
          >
            <Typography variant="caption" sx={{ fontWeight: 600 }}>
              {t('teaching.diff.stats', { added: diff.added, removed: diff.removed })}
            </Typography>
            {diff.truncated && (
              <Typography variant="caption" color="warning.main">
                {t('teaching.diff.truncated')}
              </Typography>
            )}
          </Stack>

          {diff.added === 0 && diff.removed === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t('teaching.diff.noChanges')}
            </Typography>
          ) : (
            <Box
              sx={{
                bgcolor: 'background.paper',
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: '10px',
                overflowX: 'auto',
                maxHeight: 360,
                overflowY: 'auto',
                fontFamily: googleTokens.mono,
                fontSize: 12.5,
                lineHeight: 1.55
              }}
            >
              {diff.rows.map((row, idx) => {
                const isRemoved = row.kind === 'removed';
                const isAdded = row.kind === 'added';
                return (
                  <Box
                    key={`${row.kind}:${row.leftLine ?? '-'}:${row.rightLine ?? '-'}:${idx}`}
                    data-testid={
                      isRemoved
                        ? 'write-inline-diff-removed'
                        : isAdded
                          ? 'write-inline-diff-added'
                          : 'write-inline-diff-context'
                    }
                    aria-label={
                      isRemoved
                        ? t('teaching.diff.removedLabel')
                        : isAdded
                          ? t('teaching.diff.addedLabel')
                          : undefined
                    }
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: '36px 36px 20px minmax(0, 1fr)',
                      px: 1,
                      bgcolor: isRemoved
                        ? 'var(--wb-danger-bg, rgba(220, 38, 38, 0.10))'
                        : isAdded
                          ? 'var(--wb-success-bg, rgba(22, 163, 74, 0.10))'
                          : 'transparent',
                      color: isRemoved
                        ? 'var(--wb-danger-fg, inherit)'
                        : isAdded
                          ? 'var(--wb-success-fg, inherit)'
                          : 'text.primary'
                    }}
                  >
                    <Box
                      component="span"
                      sx={{
                        color: 'text.secondary',
                        textAlign: 'right',
                        pr: 0.75,
                        userSelect: 'none',
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      {row.leftLine ?? ''}
                    </Box>
                    <Box
                      component="span"
                      sx={{
                        color: 'text.secondary',
                        textAlign: 'right',
                        pr: 0.75,
                        userSelect: 'none',
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      {row.rightLine ?? ''}
                    </Box>
                    <Box component="span" sx={{ userSelect: 'none', fontWeight: 700 }}>
                      {isRemoved ? '-' : isAdded ? '+' : ' '}
                    </Box>
                    <Box component="span" sx={{ whiteSpace: 'pre' }}>
                      {row.text}
                    </Box>
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}
