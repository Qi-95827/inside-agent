import { Box, Button, ButtonBase, Chip, Stack, Typography } from '@mui/material';
import { History, Layers, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import type { RecentRunItem } from './types';

interface StageSecondaryCardsProps {
  recentRuns: RecentRunItem[];
  advancedWorkbenchOpen: boolean;
  onOpenAdvancedWorkbench?: () => void;
  onNavigate: (path: string) => void;
}

/** 次级区域：最近真实运行返回 + 进阶工程工作台入口。 */
export function StageSecondaryCards({
  recentRuns,
  advancedWorkbenchOpen,
  onOpenAdvancedWorkbench,
  onNavigate
}: StageSecondaryCardsProps) {
  const { t } = useI18n();
  return (
    <Stack
      direction={{ xs: 'column', md: 'row' }}
      spacing={2}
      sx={{ mt: 2.5, alignItems: 'stretch' }}
    >
      <Box
        sx={{
          flex: 1,
          p: 2,
          borderRadius: '14px',
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`
        }}
      >
        <Stack
          direction="row"
          sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
        >
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
            <History size={15} />
            <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
              {t('lesson.recentRealRuns')}
            </Typography>
          </Stack>
          <Button size="small" onClick={() => onNavigate('/runs')} sx={{ fontSize: 12 }}>
            {t('common.viewAll')}
          </Button>
        </Stack>

        {recentRuns.length === 0 ? (
          <Typography variant="caption" color="text.secondary">
            {t('lesson.noRecentRuns')}
          </Typography>
        ) : (
          <Stack spacing={0.5}>
            {recentRuns.map(item => (
              <ButtonBase
                key={item.id || item.runId}
                onClick={() => onNavigate(`/runs/${item.runId}`)}
                sx={{
                  width: '100%',
                  textAlign: 'left',
                  px: 1.25,
                  py: 0.9,
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1,
                  '&:hover': { bgcolor: 'var(--wb-hover)' }
                }}
              >
                <Typography variant="body2" noWrap sx={{ flex: 1, fontSize: 13 }}>
                  {item.goal || t('common.unnamedTask')}
                </Typography>
                <Chip
                  size="small"
                  label={item.taskStatus || item.status || 'RUN'}
                  sx={{ height: 20, fontSize: 11 }}
                />
              </ButtonBase>
            ))}
          </Stack>
        )}
      </Box>

      <Box
        sx={{
          width: { xs: '100%', md: 280 },
          p: 2,
          borderRadius: '14px',
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 1.25
        }}
      >
        <Stack spacing={0.5}>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
            <SlidersHorizontal size={15} />
            <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
              {t('lesson.advancedEntryTitle')}
            </Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {t('lesson.advancedEntryDesc')}
          </Typography>
        </Stack>
        <Stack direction="row" spacing={1}>
          {onOpenAdvancedWorkbench && (
            <Button
              size="small"
              variant={advancedWorkbenchOpen ? 'contained' : 'outlined'}
              onClick={onOpenAdvancedWorkbench}
              startIcon={<Sparkles size={14} />}
              data-testid="toggle-advanced-workbench"
              sx={{ borderRadius: '10px', flex: 1, whiteSpace: 'nowrap' }}
            >
              {advancedWorkbenchOpen ? t('lesson.hideComposer') : t('lesson.openComposer')}
            </Button>
          )}
          <Button
            size="small"
            variant="text"
            onClick={() => onNavigate('/studio')}
            startIcon={<Layers size={14} />}
            sx={{ borderRadius: '10px', whiteSpace: 'nowrap' }}
          >
            {t('nav.studio')}
          </Button>
        </Stack>
      </Box>
    </Stack>
  );
}
