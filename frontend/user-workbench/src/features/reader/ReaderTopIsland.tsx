import { phase as localPhase } from './teaching';
import {
  Box,
  Button,
  Chip,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import { Bell, ExternalLink } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider';
import { oneLine } from '../../utils/format';

export type ReaderNavTab = 'run' | 'experiments' | 'mechanisms';

interface Props {
  goal: string;
  phase: string;
  workspaceSummary: string;
  navTab: ReaderNavTab;
  onChangeTab: (tab: ReaderNavTab) => void;
  pendingCount: number;
  onOpenPending: () => void;
  onSwitchToClassic: () => void;
}

/**
 * InsideAgent 2.0 顶部液态玻璃任务岛（对齐 Figma F03）。
 *
 * <p>聚焦「运行 | 实验 | 机制索引」三段式导航、当前运行范围与待办胶囊；
 * 「1.x 工程透视」保留在右侧次级入口。
 */
export default function ReaderTopIsland({
  goal,
  phase,
  workspaceSummary,
  navTab,
  onChangeTab,
  pendingCount,
  onOpenPending,
  onSwitchToClassic
}: Props) {
  const { t } = useI18n();

  return (
    <Box
      className="ia-glass"
      data-testid="reader-top-island"
      sx={{
        borderRadius: '20px',
        border: '1px solid var(--ia-glass-border)',
        boxShadow:
          'inset 0 1px 0 var(--ia-glass-highlight),0 4px 16px rgba(var(--wb-shadow-rgb),0.07)',
        px: { xs: 1.5, md: 2.25 },
        py: 1,
        display: 'flex',
        flexDirection: { xs: 'column', lg: 'row' },
        alignItems: { xs: 'stretch', lg: 'center' },
        justifyContent: 'space-between',
        gap: 1.25
      }}
    >
      {/* 左侧：任务标题与工作范围 */}
      <Stack spacing={0.25} sx={{ minWidth: 0, flex: { xs: '0 0 auto', lg: '1 1 220px' } }}>
        <Typography
          component="h1"
          noWrap
          sx={{ fontSize: 15, fontWeight: 600, letterSpacing: '-0.01em' }}
        >
          {oneLine(goal, 64) || t('common.unnamedTask')}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap>
          {workspaceSummary}
        </Typography>
      </Stack>

      {/* 中间：三段式主导航 */}
      <Box sx={{ display: 'flex', justifyContent: 'center', flexShrink: 0 }}>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={navTab}
          onChange={(_, value) => value && onChangeTab(value as ReaderNavTab)}
          aria-label={t('reader.navGroupAria')}
          sx={{
            bgcolor: 'var(--wb-hover)',
            p: 0.45,
            '& .MuiToggleButton-root.Mui-selected': {
              borderRadius: '16px',
              bgcolor: 'var(--wb-surface)',
              boxShadow: 'var(--wb-shadow-sm)',
              color: 'var(--wb-primary-text)',
              fontWeight: 600
            },
            borderRadius: '9999px',
            '& .MuiToggleButton-root': {
              border: 0,
              borderRadius: '9999px',
              px: { xs: 1.5, md: 2 },
              py: 0.45,
              fontSize: 13,
              whiteSpace: 'nowrap'
            }
          }}
        >
          <ToggleButton value="run" data-testid="reader-tab-run">
            {t('reader.tabRun')}
          </ToggleButton>
          <ToggleButton value="experiments" data-testid="reader-tab-experiments">
            {t('reader.tabExperiments')}
          </ToggleButton>
          <ToggleButton value="mechanisms" data-testid="reader-tab-mechanisms">
            {t('reader.tabMechanisms')}
          </ToggleButton>
        </ToggleButtonGroup>
      </Box>

      {/* 右侧：现场状态 + 待办胶囊 + 1.x 切换 */}
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: 'center',
          justifyContent: { xs: 'space-between', lg: 'flex-end' },
          flex: { xs: '0 0 auto', lg: '1 1 220px' },
          flexWrap: 'wrap',
          rowGap: 0.75
        }}
      >
        <Chip
          size="small"
          label={t('reader.liveStatus', { phase: localPhase(phase, t) })}
          data-testid="reader-phase-chip"
          sx={{
            height: 26,
            fontSize: 12,
            bgcolor: 'var(--wb-hover)',
            color: 'var(--ia-text-secondary)'
          }}
        />

        {pendingCount > 0 && (
          <Button
            size="small"
            variant="contained"
            color="warning"
            startIcon={<Bell size={13} />}
            onClick={onOpenPending}
            data-testid="reader-pending-pill"
            sx={{ borderRadius: '9999px', px: 1.5, py: 0.35, fontSize: 12 }}
          >
            {t('reader.pendingCountPill', { count: pendingCount })}
          </Button>
        )}

        <Button
          size="small"
          variant="text"
          endIcon={<ExternalLink size={13} />}
          onClick={onSwitchToClassic}
          data-testid="switch-to-classic-view"
          sx={{ fontSize: 12, color: 'var(--ia-text-secondary)', borderRadius: '10px' }}
        >
          {t('reader.switchToClassic')}
        </Button>
      </Stack>
    </Box>
  );
}
