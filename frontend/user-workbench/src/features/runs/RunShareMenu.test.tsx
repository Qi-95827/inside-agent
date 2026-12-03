import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RunShareMenu from './RunShareMenu';
import { runsApiExtras } from '../../api/traceExport';
import { useAuth } from '../auth/AuthGate';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

vi.mock('../auth/AuthGate', () => ({ useAuth: vi.fn() }));

// JS 组件与 API 模块的推断类型过窄，这里按测试桩重定型。
const mockedUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

const preview = {
  datasetId: 'ds-1',
  datasetCode: 'run-distilled',
  sampleKey: 'run-abcdef12-345',
  titleZh: '运行沉淀： abcdef12-345',
  titleEn: 'Distilled from run abcdef12-345',
  prompt: '把排序网页做出来',
  setup: { sourceRunId: 'abcdef12-3456' },
  assertions: [
    { type: 'RUN_STATUS_MATCH', expected: 'COMPLETED' },
    { type: 'OUTPUT_CONTAINS', expected: '排序完成' }
  ],
  limitations: ['模型原始回复不会进入评测数据集。']
};

function renderMenu(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <RunShareMenu runId="abcdef12-3456" {...props} />
      </I18nProvider>
    </QueryClientProvider>
  );
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('run-share-menu'));
  return screen.findByRole('menu');
}

describe('RunShareMenu 导出与分享', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    mockedUseAuth.mockReturnValue({ user: { role: 'USER' } });
    vi.spyOn(runsApiExtras, 'evalCasePreview').mockResolvedValue(preview);
    vi.spyOn(runsApiExtras, 'exportEvalCase').mockResolvedValue({
      datasetId: 'ds-1',
      datasetCode: 'run-distilled',
      sampleKey: 'run-abcdef12-345',
      total: '1 题'
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('三版离线报告置顶且清晰区分 FULL / SUMMARY / REDACTED', async () => {
    const user = userEvent.setup();
    renderMenu();
    const menu = await openMenu(user);

    const full = within(menu).getByTestId('report-full');
    expect(full).toHaveAttribute('href', '/api/runs/abcdef12-3456/report');
    expect(full).toHaveTextContent('完整报告');
    expect(full).toHaveTextContent('本地留档（FULL）');

    const summary = within(menu).getByTestId('report-summary');
    expect(summary).toHaveAttribute('href', '/api/runs/abcdef12-3456/report?view=SUMMARY');
    expect(summary).toHaveTextContent('精简摘要报告');

    const redacted = within(menu).getByTestId('report-redacted');
    expect(redacted).toHaveAttribute('href', '/api/runs/abcdef12-3456/report?view=REDACTED');
    expect(redacted).toHaveTextContent('对外发送推荐（REDACTED）');
  });

  it('两个工程导出都指向服务端只读导出地址', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderMenu();
    await openMenu(user);

    fireEvent.click(screen.getByTestId('export-otel'));
    expect(open).toHaveBeenCalledWith(
      '/api/runs/abcdef12-3456/trace-export?format=otel',
      '_blank',
      'noopener'
    );

    await openMenu(user);
    fireEvent.click(screen.getByTestId('export-glassbox'));
    expect(open).toHaveBeenLastCalledWith(
      '/api/runs/abcdef12-3456/trace-export?format=glassbox',
      '_blank',
      'noopener'
    );
  });

  it('沉淀前先展示脱敏预览，确认后才写库', async () => {
    const user = userEvent.setup();
    const onOpenEvalLab = vi.fn();
    renderMenu({ onOpenEvalLab });
    await openMenu(user);
    fireEvent.click(screen.getByTestId('distill-eval-case'));

    expect(await screen.findByText('把排序网页做出来')).toBeInTheDocument();
    expect(screen.getByText(/RUN_STATUS_MATCH = COMPLETED/)).toBeInTheDocument();
    expect(screen.getByText(/模型原始回复不会进入评测数据集/)).toBeInTheDocument();
    expect(runsApiExtras.exportEvalCase).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('distill-eval-confirm'));
    await waitFor(() => expect(runsApiExtras.exportEvalCase).toHaveBeenCalledWith('abcdef12-3456'));
    fireEvent.click(await screen.findByText('去评测实验室'));
    expect(onOpenEvalLab).toHaveBeenCalledWith('ds-1');
  });

  it('预览未返回前确认按钮禁用且绝不触发写库，返回后才允许提交', async () => {
    const user = userEvent.setup();
    let resolvePreview!: (value: typeof preview) => void;
    vi.mocked(runsApiExtras.evalCasePreview).mockImplementation(
      () =>
        new Promise(resolve => {
          resolvePreview = resolve;
        })
    );

    renderMenu();
    await openMenu(user);
    fireEvent.click(screen.getByTestId('distill-eval-case'));

    const confirmBtn = await screen.findByTestId('distill-eval-confirm');
    expect(confirmBtn).toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(runsApiExtras.exportEvalCase).toHaveBeenCalledTimes(0);

    resolvePreview(preview);
    expect(await screen.findByText('把排序网页做出来')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('distill-eval-confirm')).toBeEnabled());
  });

  it('预览失败时确认按钮禁用，点击绝不触发写库', async () => {
    const user = userEvent.setup();
    vi.mocked(runsApiExtras.evalCasePreview).mockRejectedValue(new Error('预览接口失败'));

    renderMenu();
    await openMenu(user);
    fireEvent.click(screen.getByTestId('distill-eval-case'));

    expect(await screen.findByText('预览接口失败')).toBeInTheDocument();
    const confirmBtn = screen.getByTestId('distill-eval-confirm');
    expect(confirmBtn).toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(runsApiExtras.exportEvalCase).toHaveBeenCalledTimes(0);
  });

  it('沉淀失败时如实报错，不假装成功', async () => {
    const user = userEvent.setup();
    vi.mocked(runsApiExtras.exportEvalCase).mockRejectedValue(new Error('数据集写入失败'));
    renderMenu();
    await openMenu(user);
    fireEvent.click(screen.getByTestId('distill-eval-case'));
    await screen.findByText('把排序网页做出来');
    fireEvent.click(screen.getByTestId('distill-eval-confirm'));

    expect(await screen.findByText('数据集写入失败')).toBeInTheDocument();
  });

  it('管理员可以从运行直达任务监控，并带上任务标识', async () => {
    const user = userEvent.setup();
    mockedUseAuth.mockReturnValue({ user: { role: 'ADMIN' } });
    const onOpenMonitoring = vi.fn();
    renderMenu({ taskId: 'task-1', onOpenMonitoring });
    await openMenu(user);

    fireEvent.click(screen.getByTestId('open-task-monitoring'));
    expect(onOpenMonitoring).toHaveBeenCalledWith('task-1');
  });

  it('管理员缺 taskId 时任务监控禁用并说明原因', async () => {
    const user = userEvent.setup();
    mockedUseAuth.mockReturnValue({ user: { role: 'ADMIN' } });
    renderMenu({ taskId: null });
    await openMenu(user);

    const item = screen.getByTestId('open-task-monitoring');
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveAttribute('title', '当前运行还没有关联任务，无法打开任务监控。');
  });

  it('普通用户看不到任务监控入口，避免点出 403', async () => {
    const user = userEvent.setup();
    mockedUseAuth.mockReturnValue({ user: { role: 'USER' } });
    renderMenu({ taskId: 'task-1' });
    await openMenu(user);

    expect(screen.queryByTestId('open-task-monitoring')).not.toBeInTheDocument();
  });
});
