import {
  Box,
  Button,
  Chip,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import { useI18n } from '../i18n/I18nProvider';

export type IslandTab = 'delivery' | 'space' | 'timeline';

interface Props {
  active: IslandTab;
  onChange: (tab: IslandTab) => void;
  primaryAction?: { label: string; onClick: () => void; disabled?: boolean };
  badge?: string;
}

const TAB_KEYS: Record<IslandTab, string> = {
  delivery: 'island.delivery',
  space: 'island.space',
  timeline: 'island.timeline'
};

/**
 * 单灵动岛标题条：`交付 | 空间 | 时间轨` 三态拨片 + 唯一场景主动作。
 *
 * <p>玻璃材质只通过 `.ia-glass` 类消费主题变量；同一时刻只渲染一个主按钮，避免出现两个竞争性主动作。
 */
export default function DynamicIslandHeader({ active, onChange, primaryAction, badge }: Props) {
  const { t } = useI18n();
  return (
    <Box
      className="ia-glass"
      data-testid="dynamic-island-header"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: { xs: 0.75, lg: 1 },
        flexWrap: { xs: 'wrap', lg: 'nowrap' },
        px: 1,
        py: 0.65,
        borderRadius: '22px'
      }}
    >
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
        <Box
          aria-hidden
          sx={{
            width: 7,
            height: 7,
            borderRadius: '9999px',
            bgcolor: 'var(--ia-accent-main)',
            flexShrink: 0
          }}
        />
        <Typography sx={{ fontSize: 13, fontWeight: 600 }} noWrap>
          InsideAgent
        </Typography>
        {badge && (
          <Chip
            size="small"
            label={badge}
            sx={{ height: 20, bgcolor: 'var(--ia-accent-soft)', color: 'var(--ia-accent-main)' }}
          />
        )}
      </Stack>
      <Box sx={{ flex: 1, minWidth: 4 }} />
      <ToggleButtonGroup
        exclusive
        size="small"
        value={active}
        onChange={(_, value) => value && onChange(value as IslandTab)}
        aria-label={t('island.primaryAction')}
        sx={{ flexShrink: 0 }}
      >
        {(Object.keys(TAB_KEYS) as IslandTab[]).map(tab => (
          <ToggleButton
            key={tab}
            value={tab}
            sx={{ px: { xs: 1, xl: 1.35 }, py: 0.35, whiteSpace: 'nowrap' }}
          >
            {t(TAB_KEYS[tab])}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {primaryAction && (
        <Button
          size="small"
          variant="contained"
          disabled={primaryAction.disabled}
          onClick={primaryAction.onClick}
          sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
        >
          {primaryAction.label}
        </Button>
      )}
    </Box>
  );
}
