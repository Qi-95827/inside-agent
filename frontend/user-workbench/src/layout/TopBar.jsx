import { useState } from 'react';
import {
  Avatar,
  Badge,
  Box,
  ButtonBase,
  Divider,
  IconButton,
  List,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography
} from '@mui/material';
import MenuRounded from '@mui/icons-material/MenuRounded';
import HelpOutlineRounded from '@mui/icons-material/HelpOutlineRounded';
import NotificationsNoneRounded from '@mui/icons-material/NotificationsNoneRounded';
import SearchRounded from '@mui/icons-material/SearchRounded';
import LogoutRounded from '@mui/icons-material/LogoutRounded';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import FactCheckOutlined from '@mui/icons-material/FactCheckOutlined';
import TranslateRounded from '@mui/icons-material/TranslateRounded';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import StatusChip from '../components/StatusChip';
import { useAuth } from '../features/auth/AuthGate';
import { useChrome } from './pageChrome';
import { googleTokens } from '../theme/googleTheme';
import { useI18n } from '../i18n/I18nProvider';
import { tasksApi } from '../api/tasks';
import useDocumentVisible from '../hooks/useDocumentVisible';
import { splitAttentionTasks } from './attentionTasks';
import { timeAgo } from '../utils/format';

const NOTIFICATION_POLL_MS = 60_000;

/** 快捷键提示的平台判定：只影响展示文案，不改变实际按键绑定。 */
const isMacPlatform =
  typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || '');

/** 查询未就绪或失败时的空清单：红点与列表都按“无待处理”处理，不制造假告警。 */
const EMPTY_ATTENTION = {
  actionRequired: [],
  abnormal: [],
  totalCount: 0,
  visibleCount: 0,
  truncated: false
};

const sectionKeys = {
  '/': 'nav.home',
  '/runs': 'nav.runs',
  '/agents': 'nav.agents',
  '/workspaces': 'nav.workspaces',
  '/evaluations': 'nav.evaluations',
  '/monitoring': 'nav.monitoring',
  '/architecture': 'nav.architecture',
  '/settings': 'nav.settings',
  '/docs': 'nav.docs'
};

function fallbackTrail(pathname, t) {
  if (pathname.startsWith('/runs/')) {
    return [
      { label: t('nav.workspace') },
      { label: t('nav.runs') },
      {
        label: t('common.runId', { id: pathname.split('/')[2]?.slice(0, 8) ?? '' }),
        mono: true
      }
    ];
  }
  const base = Object.keys(sectionKeys).find(
    key => key !== '/' && (pathname === key || pathname.startsWith(`${key}/`))
  );
  return [{ label: t('nav.workspace') }, { label: t(sectionKeys[base || '/']) }];
}

function Breadcrumb({ trail }) {
  return (
    <Stack
      direction="row"
      sx={{
        minWidth: 0,
        overflow: 'hidden',
        color: googleTokens.textSecondary,
        alignItems: 'center'
      }}
    >
      {trail.map((item, index) => (
        <Stack
          key={`${item.label}:${index}`}
          direction="row"
          sx={{ minWidth: 0, alignItems: 'center' }}
        >
          {index > 0 && (
            <Box component="span" sx={{ mx: 1, color: '#BDC1C6', fontSize: 12 }}>
              /
            </Box>
          )}
          <Typography
            noWrap
            sx={{
              fontSize: 12.5,
              fontWeight: index === trail.length - 1 ? 500 : 400,
              color: index === trail.length - 1 ? '#1F1F1F' : googleTokens.textSecondary,
              fontFamily: item.mono ? googleTokens.mono : 'inherit',
              letterSpacing: item.mono ? '-0.02em' : 0
            }}
          >
            {item.label}
          </Typography>
        </Stack>
      ))}
    </Stack>
  );
}

/** 下拉清单的分组小标题；分组内条数由截断规则决定，这里不重复计数以免口径分叉。 */
function AttentionGroupLabel({ label }) {
  return (
    <Typography
      component="div"
      sx={{ px: 2, pt: 1.25, pb: 0.5, fontSize: 11.5, fontWeight: 600, color: 'text.secondary' }}
    >
      {label}
    </Typography>
  );
}

/** 单条需关注任务：状态徽标 + 目标摘要 + 相对时间，整行可点击直达具体运行。 */
function AttentionMenuItem({ task, locale, label, onOpen }) {
  return (
    <MenuItem
      data-testid={`attention-task-${task.id}`}
      onClick={() => onOpen(task)}
      sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', py: 0.9 }}
    >
      <StatusChip value={task.status} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography noWrap sx={{ fontSize: 12.5, lineHeight: 1.5 }}>
          {task.goal || label}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {task.updatedAt ? timeAgo(new Date(task.updatedAt).toISOString(), locale) : '—'}
        </Typography>
      </Box>
    </MenuItem>
  );
}

export default function TopBar({ onOpenNav, onOpenCommandPalette = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout, loggingOut } = useAuth();
  const { page } = useChrome();
  const { t, locale, toggleLocale, isEnglish } = useI18n();
  const [userAnchor, setUserAnchor] = useState(null);
  const [notifyAnchor, setNotifyAnchor] = useState(null);
  const visible = useDocumentVisible();

  // 红点只反映服务端真实任务状态；查询失败时按「无待处理」处理，不制造假告警。
  const attention = useQuery({
    queryKey: ['tasks', 'attention-count'],
    queryFn: tasksApi.list,
    enabled: Boolean(user),
    refetchInterval: visible ? NOTIFICATION_POLL_MS : false,
    // 计数与清单来自同一次分类结果，避免角标与列表对不上。
    select: rows => splitAttentionTasks(rows)
  });
  const attentionGroups = attention.data ?? EMPTY_ATTENTION;
  const attentionCount = attentionGroups.totalCount;

  const trail = page?.trail?.length ? page.trail : fallbackTrail(location.pathname, t);
  const initial = (user?.displayName || user?.username || 'A').slice(0, 1).toUpperCase();

  const openAttentionTask = task => {
    setNotifyAnchor(null);
    navigate(task.route);
  };

  return (
    <Box
      component="header"
      sx={{
        height: 56,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        px: { xs: 1.5, sm: 2.5 },
        bgcolor: '#FFFFFF',
        borderBottom: `1px solid ${googleTokens.outline}`
      }}
    >
      <IconButton
        aria-label={t('topbar.openNav')}
        onClick={onOpenNav}
        sx={{ display: { xs: 'inline-flex', md: 'none' } }}
        size="small"
      >
        <MenuRounded fontSize="small" />
      </IconButton>
      <Box sx={{ flex: 1, minWidth: 0, pl: { xs: 0, md: 1 } }}>
        <Breadcrumb trail={trail} />
      </Box>

      {/*
        轻量搜索入口：只有壳层传入回调时才渲染，未接线时不影响既有顶栏断言。
        快捷键提示按平台显示 Ctrl+K / ⌘K，颜色全部走主题语义令牌。
      */}
      {onOpenCommandPalette && (
        <Tooltip title={t('commandPalette.open')}>
          <ButtonBase
            onClick={onOpenCommandPalette}
            aria-label={t('commandPalette.open')}
            data-testid="topbar-command-trigger"
            sx={{
              height: 32,
              px: 1.25,
              gap: 0.75,
              borderRadius: 9999,
              border: `1px solid ${googleTokens.outline}`,
              color: 'text.secondary',
              display: { xs: 'none', sm: 'inline-flex' },
              maxWidth: 280,
              '&:hover': { bgcolor: 'action.hover' }
            }}
          >
            <SearchRounded sx={{ fontSize: 16 }} />
            <Typography noWrap sx={{ fontSize: 12.5 }}>
              {t('commandPalette.searchPlaceholder')}
            </Typography>
            <Box
              component="span"
              sx={{
                flexShrink: 0,
                px: 0.5,
                borderRadius: 1,
                border: '1px solid',
                borderColor: 'divider',
                fontSize: 11,
                lineHeight: 1.6
              }}
            >
              {t(isMacPlatform ? 'commandPalette.shortcutMac' : 'commandPalette.shortcut')}
            </Box>
          </ButtonBase>
        </Tooltip>
      )}

      {page?.status && <StatusChip value={page.status} />}

      {page?.model?.label && (
        <Tooltip title={page.model.readOnly ? t('topbar.modelReadonly') : t('topbar.modelHint')}>
          <Box
            sx={{
              height: 32,
              px: 1.5,
              borderRadius: 9999,
              border: `1px solid ${googleTokens.outlineStrong}`,
              display: { xs: 'none', sm: 'inline-flex' },
              alignItems: 'center',
              color: '#3C4043',
              fontSize: 12.5,
              whiteSpace: 'nowrap',
              maxWidth: 190,
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}
          >
            {page.model.label}
          </Box>
        </Tooltip>
      )}

      <Tooltip title={t('topbar.help')}>
        <IconButton size="small" onClick={() => navigate('/docs')} aria-label={t('topbar.help')}>
          <HelpOutlineRounded fontSize="small" />
        </IconButton>
      </Tooltip>
      <Tooltip
        title={
          attentionCount > 0
            ? t('topbar.notificationsPending', { count: attentionCount })
            : t('topbar.notifications')
        }
      >
        <IconButton
          size="small"
          aria-label={t('topbar.notifications')}
          onClick={event => setNotifyAnchor(event.currentTarget)}
        >
          <Badge
            variant="dot"
            color="error"
            overlap="circular"
            invisible={attentionCount === 0}
            data-testid="topbar-notification-badge"
          >
            <NotificationsNoneRounded fontSize="small" />
          </Badge>
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={notifyAnchor}
        open={Boolean(notifyAnchor)}
        onClose={() => setNotifyAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        slotProps={{ paper: { sx: { width: 360, maxWidth: '94vw' } } }}
      >
        <Box sx={{ px: 2, py: 1.2 }}>
          <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
            {t('topbar.attention.title')}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {attentionCount > 0
              ? t('topbar.notificationsPending', { count: attentionCount })
              : t('topbar.attention.empty')}
          </Typography>
        </Box>
        <Divider />
        {attentionGroups.truncated && (
          <Box sx={{ px: 2, pt: 1 }}>
            <Typography variant="caption" color="text.secondary">
              {t('topbar.attention.showingTop', {
                shown: attentionGroups.visibleCount,
                total: attentionCount
              })}
            </Typography>
          </Box>
        )}
        {attentionGroups.actionRequired.length > 0 && (
          <>
            <AttentionGroupLabel label={t('topbar.attention.actionRequired')} />
            <List dense disablePadding>
              {attentionGroups.actionRequired.map(task => (
                <AttentionMenuItem
                  key={task.id}
                  task={task}
                  locale={locale}
                  label={t('topbar.attention.untitled')}
                  onOpen={openAttentionTask}
                />
              ))}
            </List>
          </>
        )}
        {attentionGroups.abnormal.length > 0 && (
          <>
            <AttentionGroupLabel label={t('topbar.attention.abnormal')} />
            <List dense disablePadding>
              {attentionGroups.abnormal.map(task => (
                <AttentionMenuItem
                  key={task.id}
                  task={task}
                  locale={locale}
                  label={t('topbar.attention.untitled')}
                  onOpen={openAttentionTask}
                />
              ))}
            </List>
          </>
        )}
        <Divider sx={{ mt: 0.5 }} />
        <MenuItem
          onClick={() => {
            setNotifyAnchor(null);
            navigate('/runs');
          }}
        >
          <FactCheckOutlined fontSize="small" sx={{ mr: 1 }} />
          {t('topbar.attention.viewRuns')}
        </MenuItem>
      </Menu>

      <Tooltip
        title={
          isEnglish ? t('topbar.languageSwitchToChinese') : t('topbar.languageSwitchToEnglish')
        }
      >
        <ButtonBase
          onClick={toggleLocale}
          aria-label={t('topbar.language')}
          lang={locale}
          sx={{
            height: 30,
            px: 1,
            borderRadius: 9999,
            border: `1px solid ${googleTokens.outlineStrong}`,
            color: '#3C4043',
            fontSize: 12,
            fontWeight: 500,
            gap: 0.4
          }}
        >
          <TranslateRounded sx={{ fontSize: 16 }} />
          {isEnglish ? '中文' : 'EN'}
        </ButtonBase>
      </Tooltip>

      <ButtonBase
        onClick={event => setUserAnchor(event.currentTarget)}
        aria-label={t('topbar.accountMenu')}
        sx={{ borderRadius: '50%' }}
      >
        <Avatar
          sx={{
            width: 30,
            height: 30,
            bgcolor: '#E8F0FE',
            color: '#1967D2',
            fontSize: 13,
            fontWeight: 600,
            border: '1px solid #D2E3FC'
          }}
        >
          {initial}
        </Avatar>
      </ButtonBase>
      <Menu
        anchorEl={userAnchor}
        open={Boolean(userAnchor)}
        onClose={() => setUserAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Box sx={{ px: 2, py: 1.2, minWidth: 220 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 500 }}>{user?.displayName}</Typography>
          <Typography variant="caption" color="text.secondary">
            {user?.username} ·{' '}
            {user?.role === 'ADMIN' ? t('topbar.roleAdmin') : t('topbar.roleUser')}
          </Typography>
        </Box>
        <Divider />
        <MenuItem
          onClick={() => {
            setUserAnchor(null);
            navigate('/settings');
          }}
        >
          <SettingsOutlined fontSize="small" sx={{ mr: 1 }} />
          {t('topbar.settings')}
        </MenuItem>
        <MenuItem
          disabled={loggingOut}
          onClick={() => {
            setUserAnchor(null);
            logout();
          }}
        >
          <LogoutRounded fontSize="small" sx={{ mr: 1 }} />
          {t('topbar.logout')}
        </MenuItem>
      </Menu>
    </Box>
  );
}
