import { useCallback, useLayoutEffect, useRef, useState } from 'react';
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
import MoreHorizRounded from '@mui/icons-material/MoreHorizRounded';
import HealthAndSafetyOutlined from '@mui/icons-material/HealthAndSafetyOutlined';
import { m } from 'motion/react';
import { googleTokens } from '../../theme/googleTheme';
import { indicatorTransition } from '../../components/motionPresets';
import { useI18n } from '../../i18n/I18nProvider';
import ArchitectureLensButton from '../architecture/ArchitectureLensButton';
import BiotechOutlined from '@mui/icons-material/BiotechOutlined';
import DynamicIslandHeader from '../../layout/DynamicIslandHeader';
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
 * 测量轨道容器内当前选中项的相对水平位置与宽度，供单实例 `m.span` 驱动真实位移动画。
 *
 * <p>`LazyMotion(domAnimation, strict)` 不包含重型 layout 投影特征，直接用 `animate={{ x, width }}`
 * 既能保持轻包体，又能在 `domAnimation` 下产生真实的补间位移，并自动遵守 `MotionConfig reducedMotion="user"`。
 */
function useSlidingIndicator(containerRef, activeSelector, inset, signature) {
  const [rect, setRect] = useState(null);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const target = container.querySelector(activeSelector);
    if (!target) {
      setRect(null);
      return;
    }
    const containerBox = container.getBoundingClientRect();
    const targetBox = target.getBoundingClientRect();
    if (targetBox.width <= 0) {
      setRect(null);
      return;
    }
    const nextX = Math.round((targetBox.left - containerBox.left + inset) * 100) / 100;
    const nextWidth = Math.max(0, Math.round((targetBox.width - inset * 2) * 100) / 100);
    setRect(previous =>
      previous && previous.x === nextX && previous.width === nextWidth
        ? previous
        : { x: nextX, width: nextWidth }
    );
  }, [activeSelector, containerRef, inset]);

  useLayoutEffect(() => {
    measure();
    const container = containerRef.current;
    if (!container) return undefined;
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
    observer?.observe(container);
    const scroller = container.querySelector('.MuiTabs-scroller');
    scroller?.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer?.disconnect();
      scroller?.removeEventListener('scroll', measure);
    };
  }, [containerRef, measure, signature]);

  return rect;
}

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
  onDiagnose,
  onOpenMicroscope,
  stageBar = false
}) {
  const { t, locale } = useI18n();
  const [moreAnchor, setMoreAnchor] = useState(null);
  const [viewsAnchor, setViewsAnchor] = useState(null);
  const modeWrapRef = useRef(null);
  const tabsWrapRef = useRef(null);
  const visibleTabsKey = (visibleTabs ?? []).join(',');
  const modeIndicator = useSlidingIndicator(
    modeWrapRef,
    'button[aria-pressed="true"]',
    10,
    `${mode}:${locale}`
  );
  const tabIndicator = useSlidingIndicator(
    tabsWrapRef,
    '[role="tab"][aria-selected="true"]',
    12,
    `${tab}:${visibleTabsKey}:${locale}`
  );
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

  // 灵动岛三态拨片：交付 / 空间 / 时间轨；其余视图（回放、对照、列表）收进「视图」溢出菜单。
  const STAGE_TABS = ['flow', 'output', 'timeline'];
  const stage = tab === 'output' ? 'delivery' : tab === 'timeline' ? 'timeline' : 'space';
  const handleStage = next => {
    if (next === 'delivery') onTab('output');
    else if (next === 'timeline') onTab('timeline');
    else onTab('flow');
  };
  const extraTabs = (visibleTabs ?? []).filter(value => !STAGE_TABS.includes(value));
  const deliveryAction = () => {
    if (tab !== 'output') onTab('output');
    else if (workspaceId && onOpenWorkspace) onOpenWorkspace();
    else onTab('output');
  };
  const islandPrimary = primary
    ? {
        label:
          actionLabel(primary) +
          (primary.targetLabel && primary.actionCode !== 'APPROVE_PLAN'
            ? ` · ${primary.targetLabel}`
            : ''),
        disabled: busy || !primary.enabled,
        onClick: () => onAction(primary)
      }
    : {
        label: tab === 'output' && workspaceId ? t('run.submitWorkspace') : t('run.acceptDelivery'),
        disabled: false,
        onClick: deliveryAction
      };

  return (
    <Box
      sx={{
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        px: { xs: 1, sm: 2 },
        py: stageBar ? 0.65 : 0,
        bgcolor: 'background.paper',
        borderBottom: `1px solid ${googleTokens.outline}`
      }}
    >
      <Box ref={modeWrapRef} sx={{ position: 'relative', flexShrink: 0 }}>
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
        {/* 单实例轨道滑动指示条：由 domAnimation 真实驱动 x/width 位移动画，不侵入按钮 DOM。 */}
        <m.span
          data-testid="run-view-indicator"
          data-active-mode={mode}
          aria-hidden="true"
          initial={false}
          animate={
            modeIndicator
              ? { x: modeIndicator.x, width: modeIndicator.width, opacity: 1 }
              : { opacity: 0 }
          }
          transition={indicatorTransition}
          style={{
            position: 'absolute',
            left: 0,
            bottom: 3,
            height: 2,
            borderRadius: 2,
            background: googleTokens.primary,
            pointerEvents: 'none'
          }}
        />
      </Box>

      {stageBar ? (
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <DynamicIslandHeader
            active={stage}
            onChange={handleStage}
            badge={view?.status}
            primaryAction={islandPrimary}
          />
        </Box>
      ) : (
        <Box
          ref={tabsWrapRef}
          sx={{ position: 'relative', flex: 1, minWidth: 0, overflow: 'hidden' }}
        >
          <Tabs
            value={tab}
            onChange={(_, value) => onTab(value)}
            variant="scrollable"
            scrollButtons={false}
            aria-label={t('run.viewSwitch')}
            sx={{ width: '100%', '& .MuiTabs-indicator': { display: 'none' } }}
          >
            {(visibleTabs ?? []).map(value => (
              <Tab key={value} value={value} label={t(`run.tab.${value}`)} />
            ))}
          </Tabs>
          {/* 单实例 Tab 滑动指示条：位于 Tabs 外层轨道，tab.textContent 永远保持纯标题。 */}
          <m.span
            data-testid="run-tab-indicator"
            data-active-tab={tab}
            aria-hidden="true"
            initial={false}
            animate={
              tabIndicator
                ? { x: tabIndicator.x, width: tabIndicator.width, opacity: 1 }
                : { opacity: 0 }
            }
            transition={indicatorTransition}
            style={{
              position: 'absolute',
              left: 0,
              bottom: 0,
              height: 3,
              borderRadius: '3px 3px 0 0',
              background: googleTokens.primary,
              pointerEvents: 'none'
            }}
          />
        </Box>
      )}

      <Stack direction="row" spacing={0.9} sx={{ flexShrink: 0, alignItems: 'center' }}>
        {onOpenMicroscope && (
          <IconButton
            size="small"
            data-testid="run-open-microscope"
            aria-label={t('microPrimitive.title')}
            title={t('microPrimitive.title')}
            onClick={() => onOpenMicroscope()}
          >
            <BiotechOutlined fontSize="small" />
          </IconButton>
        )}
        <ArchitectureLensButton topic="run-lifecycle" />
        {stageBar && extraTabs.length > 0 && (
          <>
            <IconButton
              size="small"
              aria-label={t('run.viewSwitch')}
              onClick={event => setViewsAnchor(event.currentTarget)}
            >
              <MoreHorizRounded fontSize="small" />
            </IconButton>
            <Menu
              anchorEl={viewsAnchor}
              open={Boolean(viewsAnchor)}
              onClose={() => setViewsAnchor(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            >
              {extraTabs.map(value => (
                <MenuItem
                  key={value}
                  selected={value === tab}
                  onClick={() => {
                    setViewsAnchor(null);
                    onTab(value);
                  }}
                >
                  {t(`run.tab.${value}`)}
                </MenuItem>
              ))}
            </Menu>
          </>
        )}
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
        {!stageBar && primary && (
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
        {!stageBar && (
          <Button
            size="small"
            variant="contained"
            startIcon={<TaskAltRounded fontSize="small" />}
            onClick={deliveryAction}
            sx={{ whiteSpace: 'nowrap' }}
          >
            {tab === 'output' && workspaceId ? t('run.submitWorkspace') : t('run.acceptDelivery')}
          </Button>
        )}
        {shareMenu}
      </Stack>
    </Box>
  );
}
