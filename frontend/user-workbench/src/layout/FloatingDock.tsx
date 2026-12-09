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
import { useThemeMode } from '../theme/ThemeModeProvider';

interface DockItem {
  to: string;
  icon: typeof Home;
  key: string;
  testId: string;
}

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
    { to: '/studio', icon: Boxes, key: 'dock.build', testId: 'dock-build' },
    { to: '/architecture', icon: FlaskConical, key: 'dock.lab', testId: 'dock-lab' }
  ];

  const active = (to: string) =>
    to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);

  const navItems = (
    <Box
      component="nav"
      aria-label={t('dock.aria')}
      sx={{ display: 'flex', alignItems: 'stretch', gap: 0.5 }}
    >
      {items.map(item => {
        const Icon = item.icon;
        const selected = active(item.to);
        return (
          <Tooltip key={item.to} title={t(item.key)} placement="right" disableInteractive>
            <ButtonBase
              data-testid={item.testId}
              aria-label={t(item.key)}
              aria-current={selected ? 'page' : undefined}
              onClick={() => navigate(item.to)}
              sx={{
                flex: { xs: 1, md: 'none' },
                width: { xs: 'auto', md: 44 },
                height: { xs: 46, md: 44 },
                mx: { xs: 0, md: 'auto' },
                borderRadius: { xs: 2.5, md: '9999px' },
                flexDirection: { xs: 'column', md: 'row' },
                gap: { xs: 0.25, md: 0 },
                color: selected ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
                bgcolor: selected ? 'var(--ia-accent-soft)' : 'transparent',
                '&:hover': { bgcolor: 'var(--ia-hover)' }
              }}
            >
              <Icon size={19} aria-hidden />
              <Box
                component="span"
                sx={{
                  display: { xs: 'block', md: 'none' },
                  fontSize: 10.5,
                  lineHeight: 1.2,
                  fontWeight: 500
                }}
              >
                {t(item.key)}
              </Box>
            </ButtonBase>
          </Tooltip>
        );
      })}
    </Box>
  );

  const utility = (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.25 }}>
      <Tooltip title={t('dock.settings')} placement="right" disableInteractive>
        <ButtonBase
          aria-label={t('dock.settings')}
          onClick={() => navigate('/settings')}
          sx={{ width: 34, height: 34, borderRadius: '9999px', color: 'var(--ia-text-secondary)' }}
        >
          <Settings size={17} aria-hidden />
        </ButtonBase>
      </Tooltip>
      <Tooltip title={t('dock.docs')} placement="right" disableInteractive>
        <ButtonBase
          aria-label={t('dock.docs')}
          onClick={() => navigate('/docs')}
          sx={{ width: 34, height: 34, borderRadius: '9999px', color: 'var(--ia-text-secondary)' }}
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
          sx={{ width: 34, height: 34, borderRadius: '9999px', color: 'var(--ia-text-secondary)' }}
        >
          {mode === 'dark' ? <Moon size={17} aria-hidden /> : <Sun size={17} aria-hidden />}
        </ButtonBase>
      </Tooltip>
    </Box>
  );

  return (
    <>
      {/* 桌面：左侧 56px 悬浮玻璃 Dock。 */}
      <Box
        className="ia-glass"
        data-testid="floating-dock"
        sx={{
          display: { xs: 'none', md: 'flex' },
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
          borderRadius: '9999px',
          zIndex: theme => theme.zIndex.appBar + 1
        }}
      >
        {navItems}
        <Divider flexItem sx={{ my: 0.5, borderColor: 'var(--ia-glass-border)' }} />
        {utility}
      </Box>

      {/* 移动端：底部 54px 五标签玻璃栏。 */}
      <Box
        className="ia-glass"
        data-testid="floating-dock-compact"
        sx={{
          display: { xs: 'flex', md: 'none' },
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
        {navItems}
      </Box>
    </>
  );
}
