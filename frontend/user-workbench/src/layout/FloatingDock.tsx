import { Box, ButtonBase, Divider, Tooltip } from '@mui/material';
import {
  BookOpen,
  Boxes,
  FlaskConical,
  FolderGit2,
  Home,
  Moon,
  PlayCircle,
  Settings,
  Sun
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n/I18nProvider';
import { DESKTOP_MEDIA_QUERY } from '../theme/breakpoints';
import { useThemeMode } from '../theme/ThemeModeProvider';

interface DockItem {
  to: string;
  matchPrefixes?: string[];
  icon: typeof Home;
  key: string;
  testId: string;
}

const DESKTOP_MEDIA = `@media ${DESKTOP_MEDIA_QUERY}`;

/**
 * InsideAgent 五图标悬浮液态玻璃 Dock。
 *
 * <p>`>=760px` 为左侧 56px 竖向悬浮 Dock；`<=759px` 自动切为底部 54px 五标签栏。玻璃表面、描边、高光与
 * 模糊半径全部来自 `src/theme` 的 `.ia-glass` 与 `var(--ia-*)`，组件内不写任何色值；「降低透明度」偏好由
 * `MuiCssBaseline` 的 `prefers-reduced-transparency` 规则统一降级为不透明底。
 */
export default function FloatingDock() {
  const { t } = useI18n();
  const { mode, cycleMode } = useThemeMode();
  const location = useLocation();
  const navigate = useNavigate();

  const items: DockItem[] = [
    { to: '/', icon: Home, key: 'dock.home', testId: 'dock-home' },
    { to: '/runs', icon: PlayCircle, key: 'dock.runs', testId: 'dock-runs' },
    { to: '/workspaces', icon: FolderGit2, key: 'dock.repo', testId: 'dock-repo' },
    {
      to: '/studio',
      matchPrefixes: ['/studio', '/agents'],
      icon: Boxes,
      key: 'dock.build',
      testId: 'dock-build'
    },
    {
      to: '/architecture',
      matchPrefixes: ['/architecture', '/monitoring', '/evaluations'],
      icon: FlaskConical,
      key: 'dock.lab',
      testId: 'dock-lab'
    }
  ];

  const isSelected = (item: DockItem) => {
    if (item.to === '/') return location.pathname === '/';
    const prefixes = item.matchPrefixes ?? [item.to];
    return prefixes.some(
      prefix => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`)
    );
  };

  const settingsSelected =
    location.pathname === '/settings' || location.pathname.startsWith('/settings/');
  const docsSelected = location.pathname === '/docs' || location.pathname.startsWith('/docs/');

  const renderNavItems = (orientation: 'vertical' | 'horizontal') => {
    const vertical = orientation === 'vertical';
    return (
      <Box
        component="nav"
        aria-label={t('dock.aria')}
        data-testid={vertical ? 'floating-dock-nav' : 'floating-dock-compact-nav'}
        sx={{
          display: 'flex',
          flexDirection: vertical ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: vertical ? 'flex-start' : 'space-between',
          width: '100%',
          gap: 0.5
        }}
      >
        {items.map(item => {
          const Icon = item.icon;
          const selected = isSelected(item);
          return (
            <Tooltip
              key={item.to}
              title={t(item.key)}
              placement={vertical ? 'right' : 'top'}
              disableInteractive
            >
              <ButtonBase
                data-testid={item.testId}
                aria-label={t(item.key)}
                aria-current={selected ? 'page' : undefined}
                onClick={() => navigate(item.to)}
                sx={{
                  flex: vertical ? 'none' : 1,
                  width: vertical ? 40 : 'auto',
                  height: vertical ? 40 : 46,
                  borderRadius: vertical ? '9999px' : 2.5,
                  display: 'flex',
                  flexDirection: vertical ? 'row' : 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: vertical ? 0 : 0.25,
                  color: selected ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
                  bgcolor: selected ? 'var(--ia-accent-soft)' : 'transparent',
                  '&:hover': { bgcolor: selected ? 'var(--ia-accent-soft)' : 'var(--ia-hover)' }
                }}
              >
                <Icon size={19} aria-hidden />
                {!vertical && (
                  <Box
                    component="span"
                    sx={{
                      fontSize: 10.5,
                      lineHeight: 1.2,
                      fontWeight: 500
                    }}
                  >
                    {t(item.key)}
                  </Box>
                )}
              </ButtonBase>
            </Tooltip>
          );
        })}
      </Box>
    );
  };

  const utility = (
    <Box
      data-testid="floating-dock-utility"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        gap: 0.5
      }}
    >
      <Tooltip title={t('dock.settings')} placement="right" disableInteractive>
        <ButtonBase
          data-testid="dock-settings"
          aria-label={t('dock.settings')}
          aria-current={settingsSelected ? 'page' : undefined}
          onClick={() => navigate('/settings')}
          sx={{
            width: 36,
            height: 36,
            borderRadius: '9999px',
            color: settingsSelected ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
            bgcolor: settingsSelected ? 'var(--ia-accent-soft)' : 'transparent',
            '&:hover': { bgcolor: settingsSelected ? 'var(--ia-accent-soft)' : 'var(--ia-hover)' }
          }}
        >
          <Settings size={17} aria-hidden />
        </ButtonBase>
      </Tooltip>
      <Tooltip title={t('dock.docs')} placement="right" disableInteractive>
        <ButtonBase
          data-testid="dock-docs"
          aria-label={t('dock.docs')}
          aria-current={docsSelected ? 'page' : undefined}
          onClick={() => navigate('/docs')}
          sx={{
            width: 36,
            height: 36,
            borderRadius: '9999px',
            color: docsSelected ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
            bgcolor: docsSelected ? 'var(--ia-accent-soft)' : 'transparent',
            '&:hover': { bgcolor: docsSelected ? 'var(--ia-accent-soft)' : 'var(--ia-hover)' }
          }}
        >
          <BookOpen size={17} aria-hidden />
        </ButtonBase>
      </Tooltip>
      <Tooltip
        title={t('dock.appearance', { mode: t(`appearance.${mode}`) })}
        placement="right"
        disableInteractive
      >
        <ButtonBase
          data-testid="dock-theme-toggle"
          aria-label={t('dock.appearance', { mode: t(`appearance.${mode}`) })}
          onClick={cycleMode}
          sx={{
            width: 36,
            height: 36,
            borderRadius: '9999px',
            color: 'var(--ia-text-secondary)',
            '&:hover': { bgcolor: 'var(--ia-hover)' }
          }}
        >
          {mode === 'dark' ? <Moon size={17} aria-hidden /> : <Sun size={17} aria-hidden />}
        </ButtonBase>
      </Tooltip>
    </Box>
  );

  return (
    <>
      {/* 桌面（>=760px）：左侧 56px 竖向悬浮液态玻璃 Dock。 */}
      <Box
        className="ia-glass"
        data-testid="floating-dock"
        sx={{
          display: 'none',
          [DESKTOP_MEDIA]: { display: 'flex' },
          position: 'fixed',
          left: 12,
          top: '50%',
          transform: 'translateY(-50%)',
          width: 56,
          maxHeight: 'calc(100dvh - 48px)',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 0.75,
          py: 1,
          borderRadius: '28px',
          overflowY: 'auto',
          overflowX: 'hidden',
          zIndex: theme => theme.zIndex.appBar + 1
        }}
      >
        {renderNavItems('vertical')}
        <Divider flexItem sx={{ mx: 1.25, my: 0.25, borderColor: 'var(--wb-outline)' }} />
        {utility}
      </Box>

      {/* 移动端（<=759px）：底部 54px 横向五标签玻璃栏。 */}
      <Box
        className="ia-glass"
        data-testid="floating-dock-compact"
        sx={{
          display: 'flex',
          [DESKTOP_MEDIA]: { display: 'none' },
          position: 'fixed',
          left: 10,
          right: 10,
          bottom: 8,
          height: 54,
          alignItems: 'center',
          px: 0.75,
          borderRadius: 4.5,
          zIndex: theme => theme.zIndex.appBar + 1
        }}
      >
        {renderNavItems('horizontal')}
      </Box>
    </>
  );
}
