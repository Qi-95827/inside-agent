import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import FloatingDock from './FloatingDock';
import { I18nProvider } from '../i18n/I18nProvider';
import { ThemeModeProvider } from '../theme/ThemeModeProvider';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="dock-location">{location.pathname}</div>;
}

function renderDock(initialPath = '/workspaces') {
  return render(
    <ThemeModeProvider>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={[initialPath]}>
          <FloatingDock />
          <LocationProbe />
        </MemoryRouter>
      </I18nProvider>
    </ThemeModeProvider>
  );
}

describe('FloatingDock 竖向悬浮布局与分组高亮', () => {
  it('桌面端主导航与底部工具区均为纵向单列，避免撑出 56px 胶囊左边缘', () => {
    renderDock('/workspaces');

    const desktopDock = screen.getByTestId('floating-dock');
    const desktopNav = screen.getByTestId('floating-dock-nav');
    const utility = screen.getByTestId('floating-dock-utility');
    const compactNav = screen.getByTestId('floating-dock-compact-nav');

    expect(getComputedStyle(desktopDock).flexDirection).toBe('column');
    expect(getComputedStyle(desktopDock).width).toBe('56px');
    expect(getComputedStyle(desktopNav).flexDirection).toBe('column');
    expect(getComputedStyle(utility).flexDirection).toBe('column');
    expect(getComputedStyle(compactNav).flexDirection).toBe('row');
  });

  it('子域路由高亮对应主入口且点击正常跳转', async () => {
    const user = userEvent.setup();
    renderDock('/monitoring');

    const desktopDock = screen.getByTestId('floating-dock');
    expect(within(desktopDock).getByTestId('dock-lab')).toHaveAttribute('aria-current', 'page');
    expect(within(desktopDock).getByTestId('dock-home')).not.toHaveAttribute('aria-current');

    await user.click(within(desktopDock).getByTestId('dock-home'));
    expect(screen.getByTestId('dock-location')).toHaveTextContent('/');
    expect(within(desktopDock).getByTestId('dock-home')).toHaveAttribute('aria-current', 'page');
  });

  it('/agents 归属创作分组，/settings 激活设置工具按钮', () => {
    const { unmount } = renderDock('/agents');
    const dock1 = screen.getByTestId('floating-dock');
    expect(within(dock1).getByTestId('dock-build')).toHaveAttribute('aria-current', 'page');
    unmount();

    renderDock('/settings');
    const dock2 = screen.getByTestId('floating-dock');
    expect(within(dock2).getByTestId('dock-settings')).toHaveAttribute('aria-current', 'page');
  });
});
