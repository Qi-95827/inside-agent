import { useState } from 'react';
import {
  Box,
  Button,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  ToggleButton,
  ToggleButtonGroup
} from '@mui/material';
import PauseRounded from '@mui/icons-material/PauseRounded';
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import TaskAltRounded from '@mui/icons-material/TaskAltRounded';
import ReplayRounded from '@mui/icons-material/ReplayRounded';
import MoreVertRounded from '@mui/icons-material/MoreVertRounded';
import HealthAndSafetyOutlined from '@mui/icons-material/HealthAndSafetyOutlined';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import ArchitectureLensButton from '../architecture/ArchitectureLensButton';
import { RUN_VIEW_MODES } from './runViewMode';

const actionIcons = {
  PAUSE: <PauseRounded fontSize="small" />,
  RESUME: <PlayArrowRounded fontSize="small" />,
  RECOVER: <ReplayRounded fontSize="small" />,
  APPROVE_PLAN: <TaskAltRounded fontSize="small" />,
  TAKE_OVER: <PlayArrowRounded fontSize="small" />,
  RETURN_HANDOVER: <ReplayRounded fontSize="small" />
};

/**
 * 主行动优先级：与 V9 Phase 1 详细设计 §5.4 一致，最多只直出 1 个可用主行动。
 */
const PRIMARY_ACTION_PRIORITY = [
  'APPROVE_PLAN',
  'RETURN_HANDOVER',
  'RESUME',
  'PAUSE',
  'TAKE_OVER',
  'RECOVER'
];

function actionRank(code) {
  const index = PRIMARY_ACTION_PRIORITY.indexOf(code);
  return index === -1 ? PRIMARY_ACTION_PRIORITY.length : index;
}

/**
 * 运行顶部：三档视角切换器 + 按档位过滤的 Tabs + 单一主行动 + 溢出菜单 + 导出与分享。
 *
 * <p>「更多操作 ▾」承接其余全部动作（含 CANCEL 与当前不可用项），不可用原因通过 `title`
 * 与菜单项内的次要文案如实呈现，不隐藏也不伪造成可点。
 */
export default function RunHeader({
  view,
  tab,
  onTab,
  onAction,
  busy,
  workspaceId,
  onOpenWorkspace,
  mode,
  onModeChange,
  visibleTabs,
  shareMenu = null,
  diagnoseVisible = false,
  onDiagnose
}) {
  const { t, locale } = useI18n();
  const [moreAnchor, setMoreAnchor] = useState(null);
  const actionLabel = action => {
    if (locale !== 'en-US') return action.label;
    const key = `run.action.${action.actionCode}`;
    const translated = t(key);
    return translated === key ? action.label : translated;
  };

  const actions = (view?.availableActions ?? []).filter(
    action => action.actionCode !== 'SUBMIT_SUPPLEMENT'
  );
  const ordered = [...actions].sort(
    (left, right) => actionRank(left.actionCode) - actionRank(right.actionCode)
  );
  const primary =
    ordered.find(action => action.enabled && PRIMARY_ACTION_PRIORITY.includes(action.actionCode)) ??
    null;
  const more = ordered.filter(action => action !== primary);

  return (
    <Box
      sx={{
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        px: { xs: 1, sm: 2 },
        bgcolor: 'background.paper',
        borderBottom: `1px solid ${googleTokens.outline}`
      }}
    >
      <ToggleButtonGroup
        size="small"
        exclusive
        value={mode}
        onChange={(_, value) => {
          if (value) onModeChange?.(value);
        }}
        aria-label={t('run.viewMode.aria')}
        sx={{ flexShrink: 0 }}
      >
        {RUN_VIEW_MODES.map(value => (
          <ToggleButton key={value} value={value} sx={{ px: 1.15, py: 0.2, fontSize: 12 }}>
            {t(`run.viewMode.${value}`)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      <Tabs
        value={tab}
        onChange={(_, value) => onTab(value)}
        variant="scrollable"
        scrollButtons={false}
        aria-label={t('run.viewSwitch')}
        sx={{ flex: 1, minWidth: 0, '& .MuiTabs-indicator': { bgcolor: googleTokens.primary } }}
      >
        {(visibleTabs ?? []).map(value => (
          <Tab key={value} value={value} label={t(`run.tab.${value}`)} />
        ))}
      </Tabs>

      <Stack direction="row" spacing={0.9} sx={{ flexShrink: 0, alignItems: 'center' }}>
        <ArchitectureLensButton topic="run-lifecycle" />
        {diagnoseVisible && onDiagnose && (
          <Button
            size="small"
            variant="outlined"
            color="warning"
            startIcon={<HealthAndSafetyOutlined fontSize="small" />}
            onClick={onDiagnose}
            sx={{ whiteSpace: 'nowrap' }}
          >
            {t('run.quickTriage')}
          </Button>
        )}
        {primary && (
          <Button
            size="small"
            variant={primary.actionCode === 'APPROVE_PLAN' ? 'contained' : 'outlined'}
            startIcon={actionIcons[primary.actionCode]}
            disabled={busy}
            title={primary.disabledReason || ''}
            onClick={() => onAction(primary)}
            // 主行动在窄屏也必须可达：不再按断点隐藏，交由 Tabs 的横向滚动让位。
            sx={{ whiteSpace: 'nowrap' }}
          >
            {actionLabel(primary)}
            {primary.targetLabel && primary.actionCode !== 'APPROVE_PLAN'
              ? ` · ${primary.targetLabel}`
              : ''}
          </Button>
        )}
        {more.length > 0 && (
          <>
            <IconButton
              size="small"
              aria-label={t('run.moreActions')}
              onClick={event => setMoreAnchor(event.currentTarget)}
            >
              <MoreVertRounded fontSize="small" />
            </IconButton>
            <Menu
              anchorEl={moreAnchor}
              open={Boolean(moreAnchor)}
              onClose={() => setMoreAnchor(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            >
              {more.map(action => (
                <MenuItem
                  key={action.actionCode}
                  disabled={!action.enabled || busy}
                  onClick={() => {
                    setMoreAnchor(null);
                    onAction(action);
                  }}
                >
                  <Stack sx={{ minWidth: 0 }}>
                    <span>
                      {actionLabel(action)}
                      {action.targetLabel ? ` · ${action.targetLabel}` : ''}
                    </span>
                    {action.disabledReason && (
                      <span style={{ fontSize: 11.5, color: 'inherit', opacity: 0.72 }}>
                        {action.disabledReason}
                      </span>
                    )}
                  </Stack>
                </MenuItem>
              ))}
            </Menu>
          </>
        )}
        <Button
          size="small"
          variant="contained"
          startIcon={<TaskAltRounded fontSize="small" />}
          onClick={() => {
            if (tab !== 'output') {
              onTab('output');
            } else if (workspaceId && onOpenWorkspace) {
              onOpenWorkspace();
            } else {
              onTab('output');
            }
          }}
          sx={{ whiteSpace: 'nowrap' }}
        >
          {tab === 'output' && workspaceId ? t('run.submitWorkspace') : t('run.acceptDelivery')}
        </Button>
        {shareMenu}
      </Stack>
    </Box>
  );
}
