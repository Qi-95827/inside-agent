import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import { ChevronLeft, ChevronRight, Filter, GitFork, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';

export interface ResultTrailBarProps {
  loading: boolean;
  error: string;
  actionIds: string[];
  selectedActionId?: string | null;
  onlyTrail: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggleFilter: () => void;
  onClear: () => void;
}

/**
 * 「跟着这份结果」跨轮真实数据追踪条：
 * - 严格只展示服务端 relations.confirmed 返回的已验证跨步边；
 * - 零边时诚实提示「不按文本相似猜测」。
 */
export default function ResultTrailBar({
  loading,
  error,
  actionIds,
  selectedActionId,
  onlyTrail,
  onPrev,
  onNext,
  onToggleFilter,
  onClear
}: ResultTrailBarProps) {
  const { t } = useI18n();
  const currentIdx = selectedActionId ? actionIds.indexOf(selectedActionId) : -1;
  const hasMultiple = actionIds.length > 1;
  const canPrev = hasMultiple && currentIdx > 0;
  const canNext = hasMultiple && currentIdx >= 0 && currentIdx < actionIds.length - 1;

  return (
    <Box
      data-testid="result-trail-bar"
      role="status"
      aria-live="polite"
      sx={{
        px: 1.5,
        py: 1,
        borderRadius: '14px',
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        display: 'flex',
        flexDirection: { xs: 'column', sm: 'row' },
        alignItems: { xs: 'stretch', sm: 'center' },
        justifyContent: 'space-between',
        gap: 1
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', minWidth: 0, flexWrap: 'wrap' }}
      >
        <GitFork size={15} />
        {loading ? (
          <>
            <CircularProgress size={14} />
            <Typography variant="caption" color="text.secondary">
              {t('reader.trail.loading')}
            </Typography>
          </>
        ) : error ? (
          <Alert severity="warning" sx={{ py: 0, px: 1 }}>
            {error}
          </Alert>
        ) : actionIds.length <= 1 ? (
          <Typography variant="caption" color="text.secondary" data-testid="result-trail-empty">
            {t('reader.trail.empty')}
          </Typography>
        ) : (
          <>
            <Chip
              size="small"
              color="primary"
              variant="outlined"
              data-testid="result-trail-count"
              label={t('reader.trail.found', { count: actionIds.length })}
            />
            {currentIdx >= 0 && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {`${currentIdx + 1} / ${actionIds.length}`}
              </Typography>
            )}
          </>
        )}
      </Stack>

      <Stack
        direction="row"
        spacing={0.75}
        useFlexGap
        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
      >
        {hasMultiple && !loading && (
          <>
            <Button
              size="small"
              variant="outlined"
              startIcon={<ChevronLeft size={14} />}
              disabled={!canPrev}
              onClick={onPrev}
              data-testid="result-trail-prev"
              sx={{ borderRadius: '8px', minHeight: 32 }}
            >
              {t('reader.trail.prev')}
            </Button>
            <Button
              size="small"
              variant="outlined"
              endIcon={<ChevronRight size={14} />}
              disabled={!canNext}
              onClick={onNext}
              data-testid="result-trail-next"
              sx={{ borderRadius: '8px', minHeight: 32 }}
            >
              {t('reader.trail.next')}
            </Button>
            <Button
              size="small"
              variant={onlyTrail ? 'contained' : 'text'}
              startIcon={<Filter size={13} />}
              onClick={onToggleFilter}
              data-testid="result-trail-toggle-filter"
              sx={{ borderRadius: '8px', minHeight: 32 }}
            >
              {onlyTrail ? t('reader.trail.showAll') : t('reader.trail.onlyTrail')}
            </Button>
          </>
        )}
        <Button
          size="small"
          variant="text"
          startIcon={<X size={13} />}
          onClick={onClear}
          data-testid="result-trail-clear"
          sx={{ borderRadius: '8px', minHeight: 32 }}
        >
          {t('reader.trail.clear')}
        </Button>
      </Stack>
    </Box>
  );
}
