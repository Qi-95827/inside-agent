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
import { Monitor, Moon, Sun } from 'lucide-react';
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
import { useThemeMode } from '../theme/ThemeModeProvider';
import { useI18n } from '../i18n/I18nProvider';
import { tasksApi } from '../api/tasks';
import { inboxApi, type InboxItem } from '../api/inbox';
import useDocumentVisible from '../hooks/useDocumentVisible';
import { splitAttentionTasks, type AttentionTask } from './attentionTasks';
import { timeAgo } from '../utils/format';

export interface TopBarProps {
  onOpenNav: () => void;
  onOpenCommandPalette?: (() => void) | null;
}

interface TrailItem {
  label: string;
  mono?: boolean;
}

interface AuthUserView {
  displayName?: string;
  username?: string;
  role?: string;
}

interface AuthContextView {
  user?: AuthUserView | null;
  logout: () => void;
  loggingOut?: boolean;
}

interface ChromeContextView {
  page?: {
    trail?: TrailItem[];
    status?: string;
  } | null;
}

const NOTIFICATION_POLL_MS = 60_000;

/** 快捷键提示的平台判定：只影响展示文案，不改变实际按键绑定。 */
const isMacPlatform =
  typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || '');

/** 查询未就绪或失败时的空清单：红点与列表都按“无待处理”处理，不制造假告警。 */
const EMPTY_ATTENTION = {
  actionRequired: [] as AttentionTask[],
  abnormal: [] as AttentionTask[],
  totalCount: 0,
  visibleCount: 0,
  truncated: false
};

const sectionKeys: Record<string, string> = {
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

function fallbackTrail(
  pathname: string,
  t: (key: string, params?: Record<string, unknown>) => string
): TrailItem[] {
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

function Breadcrumb({ trail }: { trail: TrailItem[] }) {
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
            <Box component="span" sx={{ mx: 1, color: 'var(--wb-text-disabled)', fontSize: 12 }}>
              /
            </Box>
          )}
          <Typography
            noWrap
            sx={{
              fontSize: 12.5,
              fontWeight: index === trail.length - 1 ? 500 : 400,
              color: index === trail.length - 1 ? 'var(--wb-text)' : googleTokens.textSecondary,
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
function AttentionGroupLabel({ label }: { label: string }) {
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
function AttentionMenuItem({
  task,
  locale,
  label,
  onOpen
}: {
  task: AttentionTask;
  locale: string;
  label: string;
  onOpen: (task: AttentionTask) => void;
}) {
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

export default function TopBar({ onOpenNav, onOpenCommandPalette = null }: TopBarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const auth = useAuth() as AuthContextView | null;
  const user = auth?.user ?? null;
  const logout = auth?.logout ?? (() => {});
  const loggingOut = Boolean(auth?.loggingOut);
  const chrome = useChrome() as ChromeContextView | null;
  const page = chrome?.page ?? null;
  const { t, locale, toggleLocale, isEnglish } = useI18n();
  const { mode, cycleMode } = useThemeMode();
  const [userAnchor, setUserAnchor] = useState<HTMLElement | null>(null);
  const [notifyAnchor, setNotifyAnchor] = useState<HTMLElement | null>(null);
  const visible = useDocumentVisible();

  // 红点只反映服务端真实任务状态；查询失败时按「无待处理」处理，不制造假告警。
  const attention = useQuery({
    queryKey: ['tasks', 'attention-count'],
    queryFn: tasksApi.list,
    enabled: Boolean(user),
    refetchInterval: visible ? NOTIFICATION_POLL_MS : false,
    // 计数与清单来自同一次分类结果，避免角标与列表对不上。
    select: rows => splitAttentionTasks(rows as Parameters<typeof splitAttentionTasks>[0])
  });
  const attentionGroups = attention.data ?? EMPTY_ATTENTION;
  const attentionCount = attentionGroups.totalCount;

  /*
    3D 跨运行「待我确认」：独立查询键 ['inbox']（受 AuthGate 换号清空非 auth 缓存保护）。
    失败时 data 为 undefined，按 0 处理并静默降级为纯任务清单，不制造假告警、不阻塞菜单。
  */
  const inboxQuery = useQuery({
    queryKey: ['inbox'],
    queryFn: () => inboxApi.get(),
    enabled: Boolean(user),
    refetchInterval: visible ? NOTIFICATION_POLL_MS : false,
    retry: 0
  });
  // 刷新进入错误态时停止展示 React Query 保留的旧收件箱缓存，静默降级为纯任务清单。
  const inbox = inboxQuery.isError ? null : inboxQuery.data;
  const inboxTotal = inbox?.totalCount ?? 0;
  const inboxItems = inbox?.items ?? [];
  // 红点口径：两区任一非空即亮；计数分项展示，绝不跨粒度相加。
  const hasNotifications = inboxTotal > 0 || attentionCount > 0;

  const openInboxItem = (item: InboxItem) => {
    setNotifyAnchor(null);
    navigate(item.targetRoute);
  };

  const inboxTypeLabel = (item: InboxItem) =>
    t(
      item.itemType === 'TOOL_APPROVAL'
        ? 'topbar.inbox.type.TOOL_APPROVAL'
        : item.itemType === 'SUPPLEMENT'
          ? 'topbar.inbox.type.SUPPLEMENT'
          : 'topbar.inbox.type.GIT_DELIVERY'
    );

  const trail = page?.trail?.length ? page.trail : fallbackTrail(location.pathname, t);
  const initial = (user?.displayName || user?.username || 'A').slice(0, 1).toUpperCase();

  const openAttentionTask = (task: AttentionTask) => {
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
        gap: { xs: 0.75, sm: 1.5 },
        px: { xs: 1, sm: 2.5 },
        bgcolor: 'var(--wb-surface)',
        borderBottom: `1px solid ${googleTokens.outline}`,
        minWidth: 0,
        maxWidth: '100%'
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
              borderRadius: 8,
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

      {/* M1：删除冗余只读模型胶囊；模型类别由首页/运行页就地展示，顶栏只保留状态、外观与双区通知。 */}

      {/*
        三态外观切换（浅色 / 深色 / 跟随系统）：单键循环，图标与文案同步当前模式，
        无障碍名称描述“切换外观”，不做只换图标不换状态的假控件。
      */}
      <Tooltip title={t('topbar.themeCycle', { mode: t(`appearance.${mode}`) })}>
        <ButtonBase
          onClick={cycleMode}
          aria-label={t('topbar.appearance')}
          data-testid="topbar-theme-toggle"
          sx={{
            height: 30,
            minWidth: 30,
            px: 0.9,
            gap: 0.5,
            borderRadius: 2,
            border: `1px solid ${googleTokens.outlineStrong}`,
            color: 'var(--wb-text-secondary)',
            fontSize: 12,
            fontWeight: 500
          }}
        >
          {mode === 'dark' ? (
            <Moon size={16} aria-hidden />
          ) : mode === 'light' ? (
            <Sun size={16} aria-hidden />
          ) : (
            <Monitor size={16} aria-hidden />
          )}
          <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>
            {t(`appearance.${mode}`)}
          </Box>
        </ButtonBase>
      </Tooltip>

      <Tooltip title={t('topbar.help')}>
        <IconButton size="small" onClick={() => navigate('/docs')} aria-label={t('topbar.help')}>
          <HelpOutlineRounded fontSize="small" />
        </IconButton>
      </Tooltip>
      <Tooltip
        title={
          inboxTotal > 0
            ? t('topbar.notificationsInbox', { inbox: inboxTotal, attention: attentionCount })
            : attentionCount > 0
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
            invisible={!hasNotifications}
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
            {inboxTotal > 0
              ? t('topbar.inbox.summary', { inbox: inboxTotal, attention: attentionCount })
              : t('topbar.attention.title')}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {attentionCount > 0
              ? t('topbar.notificationsPending', { count: attentionCount })
              : t('topbar.attention.empty')}
          </Typography>
        </Box>
        <Divider />
        {/*
          区块 1 ·「待我确认」（跨运行审批/补充/Git 交付，来自 GET /api/inbox）；
          区块 2 ·「需关注的任务」（既有 7 态任务分类）。两区计数分项展示，绝不跨粒度相加。
        */}
        {inboxTotal > 0 && (
          <>
            <AttentionGroupLabel label={t('topbar.inbox.title')} />
            <List dense disablePadding>
              {inboxItems.map(item => (
                <MenuItem
                  key={`inbox-${item.itemType}-${item.id}`}
                  data-testid={`inbox-item-${item.id}`}
                  onClick={() => openInboxItem(item)}
                  sx={{ display: 'block', py: 0.9 }}
                >
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
                    <Typography noWrap sx={{ fontSize: 12.5, fontWeight: 600, minWidth: 0 }}>
                      {inboxTypeLabel(item)}
                    </Typography>
                    {item.riskLevel && (
                      <Box
                        component="span"
                        sx={{
                          px: 0.5,
                          borderRadius: 1,
                          bgcolor:
                            item.riskLevel === 'HIGH'
                              ? 'var(--wb-error-bg)'
                              : 'var(--wb-warning-bg)',
                          color:
                            item.riskLevel === 'HIGH'
                              ? 'var(--wb-error-fg)'
                              : 'var(--wb-warning-fg)',
                          fontSize: 10,
                          fontWeight: 600,
                          flexShrink: 0
                        }}
                      >
                        {t(
                          item.riskLevel === 'HIGH'
                            ? 'topbar.inbox.risk.HIGH'
                            : 'topbar.inbox.risk.MEDIUM'
                        )}
                      </Box>
                    )}
                  </Stack>
                  <Typography noWrap variant="caption" color="text.secondary">
                    {item.titleSummary}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    {item.createdAt ? timeAgo(item.createdAt, locale) : '—'}
                  </Typography>
                </MenuItem>
              ))}
            </List>
            <Divider />
          </>
        )}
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
          data-testid="topbar-language-toggle"
          lang={locale}
          sx={{
            height: 30,
            px: { xs: 0.85, sm: 1 },
            minWidth: 'auto',
            flexShrink: 0,
            whiteSpace: 'nowrap',
            borderRadius: 8,
            border: `1px solid ${googleTokens.outlineStrong}`,
            color: 'var(--wb-text-secondary)',
            fontSize: 12,
            fontWeight: 500,
            gap: 0.4
          }}
        >
          <TranslateRounded sx={{ fontSize: 16, flexShrink: 0 }} />
          {isEnglish ? '中文' : 'EN'}
        </ButtonBase>
      </Tooltip>

      <ButtonBase
        onClick={event => setUserAnchor(event.currentTarget)}
        aria-label={t('topbar.accountMenu')}
        sx={{ borderRadius: '50%', flexShrink: 0 }}
      >
        <Avatar
          sx={{
            width: 30,
            height: 30,
            bgcolor: 'var(--wb-primary-softer)',
            color: 'var(--wb-info-fg)',
            fontSize: 13,
            fontWeight: 600,
            border: '1px solid var(--wb-primary-border-soft)'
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
        slotProps={{
          paper: {
            sx: {
              bgcolor: 'background.paper',
              backgroundImage: 'none',
              opacity: 1
            }
          }
        }}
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
