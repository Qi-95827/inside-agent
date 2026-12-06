import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import ArchitecturePage from './ArchitecturePage';
import { I18nProvider } from '../../i18n/I18nProvider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runsApi = vi.hoisted(() => ({ architectureXray: vi.fn() }));
const tasksApi = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock('../../api/runs', () => ({ runsApi }));
vi.mock('../../api/tasks', () => ({ tasksApi }));
vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => {} }));

const steps = Array.from({ length: 12 }, (_, index) => ({
  moduleId: 'run-lifecycle',
  kind: index === 0 ? 'RUN_STARTED' : 'TOOL_FINISHED',
  label: `步骤 ${index}`,
  nodeId: `node-${index}`
}));

const xray = {
  runId: 'run-1',
  summary: { activeModules: 1, modules: 1 },
  modules: [
    {
      id: 'run-lifecycle',
      status: 'ACTIVE',
      layer: 'orchestration',
      invocations: 2,
      durationMs: 120,
      gateBlocks: 0,
      anchorNodes: ['node-1']
    }
  ],
  steps,
  limitations: []
};

function RunProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <div data-testid="run-location">{location.pathname + location.search}</div>
      <button type="button" onClick={() => navigate(-1)}>
        返回
      </button>
    </div>
  );
}

function renderAt(entry) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <I18nProvider initialLocale="zh-CN">
          <Routes>
            <Route path="/architecture" element={<ArchitecturePage />} />
            <Route path="/runs/:runId" element={<RunProbe />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function sliderValue() {
  const slider = within(screen.getByTestId('xray-step-slider')).getByRole('slider');
  return Number(slider.value);
}

/** 真实页面 + MemoryRouter：X 光第 N 步跳转后浏览器后退必须恢复运行、步数与焦点。 */
describe('Architecture 实时 X 光导航状态', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runsApi.architectureXray.mockResolvedValue(xray);
    tasksApi.list.mockResolvedValue([]);
  });

  it('第 8 步跳转证据后后退，恢复 ?run&step&focus 与滑块位置', async () => {
    const user = userEvent.setup({ delay: null });
    renderAt('/architecture?mode=xray&run=run-1&step=8');

    const runInput = within(await screen.findByTestId('xray-run-input')).getByRole('textbox');
    expect(runInput).toHaveValue('run-1');
    await waitFor(() => expect(sliderValue()).toBe(8));

    await user.click(screen.getByTestId('xray-open-step'));
    expect(await screen.findByTestId('run-location')).toHaveTextContent('/runs/run-1');

    await user.click(screen.getByRole('button', { name: '返回' }));
    expect(within(await screen.findByTestId('xray-run-input')).getByRole('textbox')).toHaveValue(
      'run-1'
    );
    await waitFor(() => expect(sliderValue()).toBe(8));
    // 后退恢复后焦点回到发起跳转的控件。
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('xray-open-step')));
  });

  it('刷新有效深链可恢复；失效步号安全回退并提示', async () => {
    renderAt('/architecture?mode=xray&run=run-1&step=99');
    expect(within(await screen.findByTestId('xray-run-input')).getByRole('textbox')).toHaveValue(
      'run-1'
    );
    expect(await screen.findByTestId('xray-step-reset')).toBeInTheDocument();
    await waitFor(() => expect(sliderValue()).toBe(12));
  });

  it('切换运行 A→B 立即清空旧步数', async () => {
    const user = userEvent.setup({ delay: null });
    renderAt('/architecture?mode=xray&run=run-1&step=5');
    await waitFor(() => expect(sliderValue()).toBe(5));

    const input = within(screen.getByTestId('xray-run-input')).getByRole('textbox');
    await user.clear(input);
    await user.type(input, 'run-2');
    await user.click(screen.getByTestId('xray-load'));

    await waitFor(() => expect(runsApi.architectureXray).toHaveBeenLastCalledWith('run-2'));
    expect(sliderValue()).toBe(12);
  });

  it('后退回到 X 光且轨迹请求异步迟到时，待控件挂载后仍准确归还焦点', async () => {
    let resolveDelayed;
    runsApi.architectureXray.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveDelayed = resolve;
        })
    );
    renderAt('/architecture?mode=xray&run=run-1&step=8&focus=xray-open-step');

    // 首帧数据尚未到达，按钮尚未挂载。
    expect(screen.queryByTestId('xray-open-step')).toBeNull();

    // 异步轨迹返回后：滑块恢复第 8 步，焦点精准落在 xray-open-step。
    resolveDelayed(xray);
    const openBtn = await screen.findByTestId('xray-open-step');
    await waitFor(() => expect(sliderValue()).toBe(8));
    await waitFor(() => expect(document.activeElement).toBe(openBtn));
  });

  it('从模块卡锚点跳出后浏览器后退，焦点归还到对应模块锚点而非底部步骤按钮', async () => {
    const user = userEvent.setup({ delay: null });
    renderAt('/architecture?mode=xray&run=run-1&step=8');

    const anchor = await screen.findByTestId('xray-anchor-run-lifecycle');
    await user.click(anchor);
    expect(await screen.findByTestId('run-location')).toHaveTextContent('/runs/run-1');

    await user.click(screen.getByRole('button', { name: '返回' }));
    const restoredAnchor = await screen.findByTestId('xray-anchor-run-lifecycle');
    await waitFor(() => expect(sliderValue()).toBe(8));
    await waitFor(() => expect(document.activeElement).toBe(restoredAnchor));
  });
});
