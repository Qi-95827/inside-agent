import { Suspense, useState } from 'react';
import { Box, Drawer } from '@mui/material';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import RouteFallback from './RouteFallback';
import ErrorBoundary from '../components/ErrorBoundary';
import CommandPalette from '../components/CommandPalette';
import { PageChromeProvider } from './pageChrome';
import { googleTokens } from '../theme/googleTheme';
import { readSidebarCollapsed, writeSidebarCollapsed } from './navPreferences';

/**
 * 极简双栏应用壳：左侧导航（240px，可折叠为 64px）+ 56px 扁平顶栏。
 *
 * <p>路由内容外面套了「错误边界 → Suspense」：单个页面渲染失败或懒加载 chunk 报错时，
 * 只有主区域降级，导航与顶栏仍然可用；边界以 `location.key` 复位，切换即可重试。
 */
export default function WorkbenchShell() {
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => readSidebarCollapsed());
  // 命令面板由壳层持有开关：顶栏按钮与全局 Ctrl/⌘+K 共用同一份状态。
  const [paletteOpen, setPaletteOpen] = useState(false);
  const location = useLocation();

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
        <Box
          component="aside"
          sx={{
            width: { md: collapsed ? 64 : 240 },
            flexShrink: 0,
            display: { xs: 'none', md: 'block' },
            bgcolor: googleTokens.sidebar,
            transition: 'width 150ms ease'
          }}
        >
          <Sidebar collapsed={collapsed} onToggleCollapsed={handleToggleCollapsed} />
        </Box>

        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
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
          onClose={() => setNavOpen(false)}
          slotProps={{
            paper: { sx: { width: 260, bgcolor: googleTokens.sidebar, backgroundImage: 'none' } }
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
