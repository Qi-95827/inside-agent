import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import RunDiagnosticsBanner from './RunDiagnosticsBanner';
import { evaluationApi } from '../../api/evaluations';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderBanner(overrides = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const props = {
    runId: 'r1',
    view: { runStatus: 'FAILED', reason: '写节点缺少授权文件' },
    blocking: [{ code: 'RUN_BLOCKED', nodeId: 'write', message: '写节点被阻塞' }],
    workspaceDelivered: false,
    isAbnormal: true,
    canUseDiagnostics: false,
    onOpenDrawer: vi.fn(),
    onSelectNode: vi.fn(),
    ...overrides
  };
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={['/runs/r1']}>
          <RunDiagnosticsBanner {...props} />
          <LocationProbe />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  return { ...props, client };
}

const adminDiagnostics = {
  healthLevel: 'CRITICAL',
  primaryIssue: '工具调用被权限门禁拒绝',
  troubleshootingSteps: [
    { status: 'LOOKS_OK', actionLabel: '查看计划', targetRoute: '/runs/r1' },
    { status: 'ISSUE_FOUND', actionLabel: '定位被拒工具', targetRoute: '/runs/r1/timeline' }
  ]
};

describe('RunDiagnosticsBanner 分权与降级', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => vi.restoreAllMocks());

  it('普通用户绝不发诊断请求，只用已授权的原因与阻塞项', async () => {
    const spy = vi.spyOn(evaluationApi, 'runDiagnostics');
    const user = userEvent.setup();
    const props = renderBanner();

    expect(await screen.findByTestId('run-diagnostics-banner')).toBeInTheDocument();
    expect(screen.getByText('写节点缺少授权文件')).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('banner-locate'));
    expect(props.onSelectNode).toHaveBeenCalledWith('write');
    expect(screen.queryByTestId('banner-open-drawer')).not.toBeInTheDocument();
  });

  it('普通用户原因与阻塞项皆空时不伪造横幅', () => {
    renderBanner({ view: { runStatus: 'BLOCKED', reason: null }, blocking: [] });
    expect(screen.queryByTestId('run-diagnostics-banner')).not.toBeInTheDocument();
  });

  it('已交付运行即使仍有历史 reason 也不突出为当前故障', () => {
    renderBanner({ workspaceDelivered: true });
    expect(screen.queryByTestId('run-diagnostics-banner')).not.toBeInTheDocument();
  });

  it('管理员正常拿到 primaryIssue 与可执行步骤', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(evaluationApi, 'runDiagnostics').mockResolvedValue(adminDiagnostics);
    const props = renderBanner({ canUseDiagnostics: true });

    await waitFor(() => expect(spy).toHaveBeenCalledWith('r1'));
    expect(await screen.findByText('工具调用被权限门禁拒绝')).toBeInTheDocument();

    await user.click(screen.getByTestId('banner-step-action'));
    expect(screen.getByTestId('location')).toHaveTextContent('/runs/r1/timeline');

    await user.click(screen.getByTestId('banner-open-drawer'));
    expect(props.onOpenDrawer).toHaveBeenCalledTimes(1);
  });

  it('管理员归属失败或请求报错时平滑降级到原因横幅', async () => {
    vi.spyOn(evaluationApi, 'runDiagnostics').mockRejectedValue(new Error('403 无权访问'));
    renderBanner({ canUseDiagnostics: true });

    expect(await screen.findByText('写节点缺少授权文件')).toBeInTheDocument();
    expect(screen.queryByTestId('banner-open-drawer')).not.toBeInTheDocument();
    expect(screen.getByTestId('run-diagnostics-banner')).toHaveClass('MuiAlert-colorWarning');
  });

  it('管理员诊断返回空 primaryIssue 时平滑降级到原因横幅', async () => {
    vi.spyOn(evaluationApi, 'runDiagnostics').mockResolvedValue({
      healthLevel: 'WARNING',
      primaryIssue: '   ',
      troubleshootingSteps: []
    });
    renderBanner({ canUseDiagnostics: true });

    expect(await screen.findByText('写节点缺少授权文件')).toBeInTheDocument();
    expect(screen.queryByTestId('banner-open-drawer')).not.toBeInTheDocument();
  });

  it('诊断缓存成功后后续刷新报错（如 403）时立即降级，不保留过时结论', async () => {
    vi.spyOn(evaluationApi, 'runDiagnostics')
      .mockResolvedValueOnce(adminDiagnostics)
      .mockRejectedValueOnce(new Error('403 无权访问'));
    const { client } = renderBanner({ canUseDiagnostics: true });

    expect(await screen.findByText('工具调用被权限门禁拒绝')).toBeInTheDocument();
    expect(screen.getByTestId('banner-open-drawer')).toBeInTheDocument();

    await act(async () => {
      await client.refetchQueries();
    });

    expect(await screen.findByText('写节点缺少授权文件')).toBeInTheDocument();
    expect(screen.queryByText('工具调用被权限门禁拒绝')).not.toBeInTheDocument();
    expect(screen.queryByTestId('banner-open-drawer')).not.toBeInTheDocument();
    expect(screen.getByTestId('run-diagnostics-banner')).toHaveClass('MuiAlert-colorWarning');
  });
});
