import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import TopBar from './TopBar';
import { PageChromeProvider } from './pageChrome';
import { I18nProvider } from '../i18n/I18nProvider';
import { setModuleLocale } from '../i18n';
import { useAuth } from '../features/auth/AuthGate';
import { tasksApi } from '../api/tasks';
import type { AttentionTaskRow } from './attentionTasks';

vi.mock('../features/auth/AuthGate', () => ({ useAuth: vi.fn() }));
vi.mock('../hooks/useDocumentVisible', () => ({ default: () => true }));

// `useAuth` 来自 JS 组件文件，类型被推断为 `() => null`；这里按测试桩重定型，
// 避免为了 mock 去给生产代码补类型。
const mockedUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderTopBar(rows: AttentionTaskRow[]) {
  vi.spyOn(tasksApi, 'list').mockResolvedValue(rows);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={['/']}>
          <PageChromeProvider>
            <TopBar onOpenNav={() => {}} />
            <LocationProbe />
          </PageChromeProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
}

/** 打开铃铛下拉；先等待真实查询完成，避免断言早于数据。 */
async function openBell(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(tasksApi.list).toHaveBeenCalled());
  await user.click(screen.getByRole('button', { name: '通知' }));
}

let sequence = 0;
function row(overrides: Partial<AttentionTaskRow> = {}): AttentionTaskRow {
  sequence += 1;
  return {
    id: `task-${sequence}`,
    runId: `run-${sequence}`,
    goal: `任务目标 ${sequence}`,
    taskStatus: 'PAUSED',
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
    archived: false,
    ...overrides
  };
}

describe('TopBar 需关注任务清单', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    sequence = 0;
    mockedUseAuth.mockReturnValue({ user: { role: 'USER' }, logout: vi.fn(), loggingOut: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('7 态全部进清单，角标与总数一致并分两组展示', async () => {
    const user = userEvent.setup();
    renderTopBar([
      row({ taskStatus: 'WAITING_TOOL_APPROVAL' }),
      row({ taskStatus: 'PAUSED' }),
      row({ taskStatus: 'BLOCKED' }),
      row({ taskStatus: 'AWAITING_REVIEW' }),
      row({ taskStatus: 'FAILED' }),
      row({ taskStatus: 'LIMITED' }),
      row({ taskStatus: 'INTERRUPTED' }),
      row({ taskStatus: 'COMPLETED' }),
      row({ taskStatus: 'PAUSED', archived: true })
    ]);

    const badge = await screen.findByTestId('topbar-notification-badge');
    // Badge 的可见性类名挂在内层徽标上，根节点只是容器。
    await waitFor(() => expect(badge.querySelector('.MuiBadge-invisible')).toBeNull());

    await openBell(user);
    expect(screen.getByText('有 7 个任务等待你处理')).toBeInTheDocument();
    expect(screen.getByText('待人工处理')).toBeInTheDocument();
    expect(screen.getByText('异常需关注')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^attention-task-/)).toHaveLength(7);
  });

  it('超过 8 条时展示前 8 条并如实说明总数', async () => {
    const user = userEvent.setup();
    renderTopBar(Array.from({ length: 10 }, () => row({ taskStatus: 'FAILED' })));

    await openBell(user);
    expect(screen.getByText('当前展示前 8 项，共 10 项需关注')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^attention-task-/)).toHaveLength(8);
  });

  it('单条点击直达对应运行，缺 runId 时回退运行列表', async () => {
    const user = userEvent.setup();
    renderTopBar([
      row({ id: 'has-run', runId: 'run-abc', taskStatus: 'FAILED' }),
      row({ id: 'no-run', runId: null, taskStatus: 'BLOCKED' })
    ]);

    await openBell(user);
    await user.click(screen.getByTestId('attention-task-no-run'));
    expect(screen.getByTestId('location')).toHaveTextContent('/runs');

    await openBell(user);
    await user.click(screen.getByTestId('attention-task-has-run'));
    expect(screen.getByTestId('location')).toHaveTextContent('/runs/run-abc');
  });

  it('底部按钮如实写「查看运行列表」并跳转 /runs', async () => {
    const user = userEvent.setup();
    renderTopBar([row({ taskStatus: 'BLOCKED' })]);

    await openBell(user);
    const menu = screen.getByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: /查看运行列表/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/runs');
  });

  it('没有需关注任务时红点隐藏且提示为空态', async () => {
    const user = userEvent.setup();
    renderTopBar([row({ taskStatus: 'COMPLETED' })]);

    await waitFor(() => expect(tasksApi.list).toHaveBeenCalled());
    const badge = screen.getByTestId('topbar-notification-badge');
    await waitFor(() => expect(badge.querySelector('.MuiBadge-invisible')).not.toBeNull());

    await user.click(screen.getByRole('button', { name: '通知' }));
    expect(screen.getByText(/当前没有需要处理的运行/)).toBeInTheDocument();
  });
});
