import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RunHeader from './RunHeader';
import MotionProvider from '../../components/MotionProvider';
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
      <MotionProvider>
        <I18nProvider initialLocale="zh-CN">
          <RunHeaderAny {...props} />
        </I18nProvider>
      </MotionProvider>
    )
  };
}

describe('RunHeader 三档视角与动作收敛', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => vi.restoreAllMocks());

  it('阶段条模式：单灵动岛 + 视图溢出菜单 + 唯一场景主动作', async () => {
    const user = userEvent.setup();
    const { props } = renderHeader({
      stageBar: true,
      mode: 'debug',
      visibleTabs: ['flow', 'replay', 'timeline', 'compare', 'output', 'list']
    });

    expect(screen.getByTestId('dynamic-island-header')).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    // 唯一场景主动作：RESUME 在岛内，CANCEL 只能从溢出菜单进入。
    expect(screen.getByRole('button', { name: /继续运行/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /取消运行/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '交付' }));
    expect(props.onTab).toHaveBeenCalledWith('output');
    await user.click(screen.getByRole('button', { name: '时间轨' }));
    expect(props.onTab).toHaveBeenCalledWith('timeline');

    await user.click(screen.getByRole('button', { name: '运行视图切换' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map(item => item.textContent)
    ).toEqual(['逐步回放', '分支对照', '列表视图']);
  });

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
      <MotionProvider>
        <I18nProvider initialLocale="zh-CN">
          <RunHeaderAny {...props} diagnoseVisible />
        </I18nProvider>
      </MotionProvider>
    );
    expect(screen.getByRole('button', { name: /快速排查/ })).toBeInTheDocument();
  });

  it('Tab 滑动指示条位于轨道容器内且不污染 tab.textContent，MUI 默认下划线被隐藏', () => {
    renderHeader({ mode: 'simple', visibleTabs: ['flow', 'output'] });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual(['观察流程', '交付说明']);

    // 轨道指示条是独立的无文本空元素，不侵入任何 Tab DOM。
    const indicator = screen.getByTestId('run-tab-indicator');
    expect(indicator).toHaveAttribute('aria-hidden', 'true');
    expect(indicator).toHaveAttribute('data-active-tab', 'flow');
    expect(indicator.textContent).toBe('');
    for (const tab of tabs) {
      expect(tab.querySelector('[data-testid="run-tab-indicator"]')).toBeNull();
      expect(tab.querySelector('.MuiTabs-indicator')).toBeNull();
    }
  });

  it('三档视角切换器挂有单实例轨道指示条，且保留 aria-pressed 语义', () => {
    renderHeader();
    expect(screen.getByRole('button', { name: '简洁使用' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: '工程调试' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );

    const indicator = screen.getByTestId('run-view-indicator');
    expect(indicator).toHaveAttribute('aria-hidden', 'true');
    expect(indicator).toHaveAttribute('data-active-mode', 'simple');
    expect(indicator.textContent).toBe('');
  });

  it('在 LazyMotion(domAnimation, strict) 下切换视角与 Tab 产生真实位移动画，而非静态直接跳现', async () => {
    // 构造稳定按钮与 Tab 几何位置，让 domAnimation 的补间驱动真实 x/width 过渡。
    const rects = new Map<string, { left: number; width: number }>([
      ['简洁使用', { left: 0, width: 76 }],
      ['过程透明', { left: 80, width: 76 }],
      ['工程调试', { left: 160, width: 84 }],
      ['观察流程', { left: 0, width: 92 }],
      ['交付说明', { left: 112, width: 96 }]
    ]);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      const label = (this.textContent ?? '').trim();
      const hit =
        (this.getAttribute('role') === 'tab' || this.tagName === 'BUTTON') && rects.get(label);
      const left = hit ? hit.left : 0;
      const width = hit ? hit.width : 400;
      return {
        x: left,
        y: 0,
        left,
        top: 0,
        right: left + width,
        bottom: 36,
        width,
        height: 36,
        toJSON: () => ({})
      } as DOMRect;
    });

    const parseTranslateX = (element: HTMLElement): number => {
      const match = /translateX\((-?\d+(?:\.\d+)?)px\)/.exec(element.style.transform || '');
      return match ? Number(match[1]) : 0;
    };

    const { props, rerender } = renderHeader({
      mode: 'simple',
      tab: 'flow',
      visibleTabs: ['flow', 'output']
    });
    const viewIndicator = screen.getByTestId('run-view-indicator');
    const tabIndicator = screen.getByTestId('run-tab-indicator');

    // 初帧直接落位到 simple(left=0, inset=10 → x=10) 与 flow(left=0, inset=12 → x=12)。
    await waitFor(() => expect(parseTranslateX(viewIndicator)).toBeCloseTo(10, 0));
    await waitFor(() => expect(parseTranslateX(tabIndicator)).toBeCloseTo(12, 0));

    // 切换到 debug(left=160 → 目标 x=170) 与 output(left=112 → 目标 x=124)。
    rerender(
      <MotionProvider>
        <I18nProvider initialLocale="zh-CN">
          <RunHeaderAny {...props} mode="debug" tab="output" visibleTabs={['flow', 'output']} />
        </I18nProvider>
      </MotionProvider>
    );

    // 1. 必须复用同一个 DOM 节点（不是旧项卸载、新项静态新建）。
    expect(screen.getByTestId('run-view-indicator')).toBe(viewIndicator);
    expect(screen.getByTestId('run-tab-indicator')).toBe(tabIndicator);

    // 2. 切换瞬间仍接近起点（尚未一步跳到终点 170 / 124），证明正在启动位移动画而非静态跳转。
    expect(parseTranslateX(viewIndicator)).toBeLessThan(170);
    expect(parseTranslateX(tabIndicator)).toBeLessThan(124);

    // 3. 过渡完成后精确抵达目标位置与目标宽度。
    await waitFor(() => expect(parseTranslateX(viewIndicator)).toBeCloseTo(170, 0));
    await waitFor(() => expect(parseTranslateX(tabIndicator)).toBeCloseTo(124, 0));
    expect(Number.parseFloat(viewIndicator.style.width)).toBeCloseTo(64, 0);
    expect(Number.parseFloat(tabIndicator.style.width)).toBeCloseTo(72, 0);
  });

  it('prefers-reduced-motion: reduce 下命中 Motion 订阅并在普通过渡(180ms)结束前瞬切到位', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(prefers-reduced-motion: reduce)', true);
    // 验证测试桩同步命中 motion-dom 实际订阅的无值媒体查询 `(prefers-reduced-motion)`。
    expect(window.matchMedia('(prefers-reduced-motion)').matches).toBe(true);

    const rects = new Map<string, { left: number; width: number }>([
      ['简洁使用', { left: 0, width: 76 }],
      ['过程透明', { left: 80, width: 76 }],
      ['工程调试', { left: 160, width: 84 }],
      ['观察流程', { left: 0, width: 92 }],
      ['交付说明', { left: 112, width: 96 }]
    ]);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      const label = (this.textContent ?? '').trim();
      const hit =
        (this.getAttribute('role') === 'tab' || this.tagName === 'BUTTON') && rects.get(label);
      const left = hit ? hit.left : 0;
      const width = hit ? hit.width : 400;
      return {
        x: left,
        y: 0,
        left,
        top: 0,
        right: left + width,
        bottom: 36,
        width,
        height: 36,
        toJSON: () => ({})
      } as DOMRect;
    });

    const parseTranslateX = (element: HTMLElement): number => {
      const match = /translateX\((-?\d+(?:\.\d+)?)px\)/.exec(element.style.transform || '');
      return match ? Number(match[1]) : 0;
    };

    const { props, rerender } = renderHeader({
      mode: 'simple',
      tab: 'flow',
      visibleTabs: ['flow', 'output']
    });
    const viewIndicator = screen.getByTestId('run-view-indicator');
    const tabIndicator = screen.getByTestId('run-tab-indicator');
    await waitFor(() => expect(parseTranslateX(viewIndicator)).toBeCloseTo(10, 0), { timeout: 60 });
    await waitFor(() => expect(parseTranslateX(tabIndicator)).toBeCloseTo(12, 0), { timeout: 60 });

    const switchedAt = performance.now();
    rerender(
      <MotionProvider>
        <I18nProvider initialLocale="zh-CN">
          <RunHeaderAny {...props} mode="debug" tab="output" visibleTabs={['flow', 'output']} />
        </I18nProvider>
      </MotionProvider>
    );

    // 普通过渡时长为 180ms（DURATION_BASE）；在远早于 180ms 结束前（<= 60ms）
    // 两侧指示条的 x 与 width 都必须已经瞬切抵达最终目标（普通补间动画在此窗口内无法完成）。
    await waitFor(
      () => {
        expect(parseTranslateX(viewIndicator)).toBeCloseTo(170, 0);
        expect(Number.parseFloat(viewIndicator.style.width)).toBeCloseTo(64, 0);
        expect(parseTranslateX(tabIndicator)).toBeCloseTo(124, 0);
        expect(Number.parseFloat(tabIndicator.style.width)).toBeCloseTo(72, 0);
      },
      { timeout: 60, interval: 5 }
    );
    expect(performance.now() - switchedAt).toBeLessThan(120);
  });
});
