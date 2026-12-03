import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RunHeader from './RunHeader';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

const RunHeaderAny = RunHeader as unknown as (props: Record<string, unknown>) => ReactElement;

const view = {
  availableActions: [
    { actionCode: 'CANCEL', enabled: true, label: '取消运行' },
    { actionCode: 'RESUME', enabled: true, label: '继续运行' },
    {
      actionCode: 'PAUSE',
      enabled: false,
      label: '暂停运行',
      disabledReason: '当前不可暂停'
    },
    { actionCode: 'SUBMIT_SUPPLEMENT', enabled: true, label: '提交补充' }
  ]
};

function renderHeader(overrides = {}) {
  const props = {
    view,
    tab: 'flow',
    onTab: vi.fn(),
    onAction: vi.fn(),
    busy: false,
    mode: 'simple',
    onModeChange: vi.fn(),
    visibleTabs: ['flow', 'output'],
    shareMenu: <span data-testid="share-slot" />,
    workspaceId: 'ws-1',
    onOpenWorkspace: vi.fn(),
    diagnoseVisible: false,
    onDiagnose: vi.fn(),
    ...overrides
  };
  return {
    props,
    ...render(
      <I18nProvider initialLocale="zh-CN">
        <RunHeaderAny {...props} />
      </I18nProvider>
    )
  };
}

describe('RunHeader 三档视角与动作收敛', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => vi.restoreAllMocks());

  it('三档切换器反映当前档位并回调 onModeChange', async () => {
    const user = userEvent.setup();
    const { props } = renderHeader();

    expect(screen.getByRole('button', { name: '简洁使用' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await user.click(screen.getByRole('button', { name: '工程调试' }));
    expect(props.onModeChange).toHaveBeenCalledWith('debug');
  });

  it('只渲染当前档位可见的 Tab', () => {
    renderHeader({ mode: 'simple', visibleTabs: ['flow', 'output'] });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual(['观察流程', '交付说明']);
  });

  it('最多直出 1 个可用主行动，其余动作收进更多操作', async () => {
    const user = userEvent.setup();
    renderHeader({
      mode: 'debug',
      visibleTabs: ['flow', 'replay', 'timeline', 'compare', 'output', 'list']
    });

    // RESUME 优先级高于 CANCEL，应作为唯一主行动；CANCEL 与不可用的 PAUSE 进入溢出菜单。
    expect(screen.getByRole('button', { name: /继续运行/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /取消运行/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '更多运行操作' }));
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map(item => item.textContent)).toEqual(['暂停运行当前不可暂停', '取消运行']);
    expect(items[0]).toHaveAttribute('aria-disabled', 'true');
  });

  it('没有启用的主行动时只保留溢出菜单', async () => {
    renderHeader({
      view: {
        availableActions: [
          { actionCode: 'PAUSE', enabled: false, label: '暂停运行', disabledReason: '不可用' }
        ]
      }
    });
    expect(screen.queryByRole('button', { name: /暂停运行/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '更多运行操作' })).toBeInTheDocument();
  });

  it('诊断入口按权限隐藏，交付与分享入口常驻', () => {
    const { rerender, props } = renderHeader();
    expect(screen.queryByRole('button', { name: /快速排查/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('share-slot')).toBeInTheDocument();

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <RunHeaderAny {...props} diagnoseVisible />
      </I18nProvider>
    );
    expect(screen.getByRole('button', { name: /快速排查/ })).toBeInTheDocument();
  });
});
