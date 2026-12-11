import { Suspense, useEffect, useRef, useState } from 'react';
import { Box, Drawer } from '@mui/material';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import FloatingDock from './FloatingDock';
import RouteFallback from './RouteFallback';
import ErrorBoundary from '../components/ErrorBoundary';
import CommandPalette from '../components/CommandPalette';
import { isTop, pop, push } from '../components/overlayStack';
import { PageChromeProvider } from './pageChrome';
import { googleTokens } from '../theme/googleTheme';
import { DESKTOP_MEDIA_QUERY } from '../theme/breakpoints';
import { readSidebarCollapsed, writeSidebarCollapsed } from './navPreferences';

/**
 * InsideAgent 液态玻璃应用壳：左侧 56px 悬浮 Dock（>=760px）/ 底部 54px 五标签栏（<=759px）+ 极轻顶栏。
 *
 * <p>路由内容外面套了「错误边界 → Suspense」：单个页面渲染失败或懒加载 chunk 报错时，
 * 只有主区域降级，导航与顶栏仍然可用；边界以 `location.key` 复位，切换即可重试。
 * 桌面端 Dock 悬浮在内容之上，主区域保留 80px 安全区，避免遮挡正文与焦点环。
 */
export default function WorkbenchShell() {
  const [navOpen, setNavOpen] = useState(false);
  const [, setCollapsed] = useState(() => readSidebarCollapsed());
  // 命令面板由壳层持有开关：顶栏按钮与全局 Ctrl/⌘+K 共用同一份状态。
  const [paletteOpen, setPaletteOpen] = useState(false);
  const navDrawerRef = useRef(null);
  const location = useLocation();

  // 移动导航抽屉也入栈：其上方打开 ⌘K 时，命令面板关闭只弹自己，不连带关闭抽屉。
  useEffect(() => {
    if (!navOpen) return undefined;
    push(
      'mobile-nav-drawer',
      document.activeElement instanceof HTMLElement ? document.activeElement : null,
      navDrawerRef
    );
    return () => pop('mobile-nav-drawer');
  }, [navOpen]);

  const handleToggleCollapsed = () => {
    setCollapsed(previous => {
      const next = !previous;
      writeSidebarCollapsed(next);
      return next;
    });
  };

  return (
    <PageChromeProvider>
      <Box
        sx={{
          height: '100dvh',
          display: 'flex',
          overflow: 'hidden',
          bgcolor: googleTokens.canvas
        }}
      >
        <FloatingDock />

        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            // 桌面（>=760px）Dock 悬浮在最左侧：给正文留出 80px 安全区，窄屏留出底栏高度。
            pl: 0,
            pb: '64px',
            [`@media ${DESKTOP_MEDIA_QUERY}`]: {
              pl: '80px',
              pb: 0
            }
          }}
        >
          <TopBar
            onOpenNav={() => setNavOpen(true)}
            onOpenCommandPalette={() => setPaletteOpen(true)}
          />
          <Box
            component="main"
            id="workspace"
            // 可程序化聚焦：命令面板关闭时若原触发元素已卸载，焦点回退到这里。
            tabIndex={-1}
            sx={{
              flex: 1,
              minHeight: 0,
              overflow: 'auto',
              position: 'relative',
              outline: 'none'
            }}
          >
            <ErrorBoundary scope="global" resetKeys={[location.key]}>
              <Suspense fallback={<RouteFallback />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </Box>
        </Box>

        <Drawer
          open={navOpen}
          onClose={(_event, reason) => {
            if (reason === 'escapeKeyDown' && !isTop('mobile-nav-drawer')) return;
            setNavOpen(false);
          }}
          slotProps={{
            paper: {
              ref: navDrawerRef,
              sx: { width: 260, bgcolor: googleTokens.sidebar, backgroundImage: 'none' }
            }
          }}
        >
          <Sidebar onNavigate={() => setNavOpen(false)} />
        </Drawer>

        {/* 未登录时 AuthGate 不渲染本壳层，因此登录/初始化页天然不会挂载命令面板。 */}
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          onToggleCollapsed={handleToggleCollapsed}
        />
      </Box>
    </PageChromeProvider>
  );
}
