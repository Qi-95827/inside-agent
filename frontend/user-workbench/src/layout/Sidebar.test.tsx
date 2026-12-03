import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import { I18nProvider } from '../i18n/I18nProvider';
import { setModuleLocale } from '../i18n';
import { NAV_LAB_OPEN_KEY } from './navPreferences';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

interface RenderSidebarOptions {
  path?: string;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onNavigate?: () => void;
}

function renderSidebar({
  path = '/',
  collapsed = false,
  onToggleCollapsed,
  onNavigate
}: RenderSidebarOptions = {}) {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <MemoryRouter initialEntries={[path]}>
        <Sidebar
          collapsed={collapsed}
          onToggleCollapsed={onToggleCollapsed}
          onNavigate={onNavigate}
        />
        <LocationProbe />
      </MemoryRouter>
    </I18nProvider>
  );
}

describe('Sidebar 三分组导航与迷你折叠', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
  });

  it('默认展示两组常驻分组，内核分组收起', () => {
    renderSidebar();

    expect(screen.getByText('日常使用')).toBeInTheDocument();
    expect(screen.getByText('自定义 AI')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '内核与实验室' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.getByRole('button', { name: '观察运行' })).toBeInTheDocument();
    // 收起态不渲染分组内条目，避免隐藏内容仍可被键盘聚焦。
    expect(screen.queryByRole('button', { name: '系统监控' })).not.toBeInTheDocument();
  });

  it('命中 /monitoring 等内核子路由时自动展开分组', () => {
    renderSidebar({ path: '/monitoring' });

    expect(screen.getByRole('button', { name: '内核与实验室' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByRole('button', { name: '系统监控' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '评测实验室' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '架构图谱' })).toBeInTheDocument();
  });

  it('手动展开内核分组并持久化偏好', async () => {
    const user = userEvent.setup();
    renderSidebar();

    await user.click(screen.getByRole('button', { name: '内核与实验室' }));

    expect(screen.getByRole('button', { name: '系统监控' })).toBeInTheDocument();
    expect(window.localStorage.getItem(NAV_LAB_OPEN_KEY)).toBe('1');
  });

  it('迷你模式只显示图标，并带 aria-label 与 aria-current', () => {
    renderSidebar({ path: '/runs', collapsed: true });

    expect(screen.queryByText('Agent Studio')).not.toBeInTheDocument();
    expect(screen.queryByText('日常使用')).not.toBeInTheDocument();
    const runs = screen.getByRole('button', { name: '观察运行' });
    expect(runs).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument();
    // 迷你态也要能进入折叠在分组内的页面。
    expect(screen.getByRole('button', { name: '系统监控' })).toBeInTheDocument();
  });

  it('展开/收起按钮反映当前状态，抽屉场景不渲染切换按钮', async () => {
    const user = userEvent.setup();
    const onToggleCollapsed = vi.fn();
    const { unmount } = renderSidebar({ onToggleCollapsed });

    const collapse = screen.getByRole('button', { name: '收起侧栏' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapse);
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);

    unmount();
    renderSidebar({ collapsed: true, onToggleCollapsed });
    expect(screen.getByRole('button', { name: '展开侧栏' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );

    unmount();
    renderSidebar();
    expect(screen.queryByRole('button', { name: '收起侧栏' })).not.toBeInTheDocument();
  });

  it('点击导航项跳转并回调 onNavigate', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    renderSidebar({ onNavigate });

    await user.click(screen.getByRole('button', { name: '观察运行' }));

    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location')).toHaveTextContent('/runs');
  });
});
