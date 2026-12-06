import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import TopBar from './TopBar';
import { PageChromeProvider } from './pageChrome';
import { ThemeModeProvider } from '../theme/ThemeModeProvider';
import { THEME_MODE_STORAGE_KEY } from '../theme/workbenchTheme';
import { I18nProvider } from '../i18n/I18nProvider';
import { setModuleLocale } from '../i18n';
import { useAuth } from '../features/auth/AuthGate';
import { tasksApi } from '../api/tasks';
import { inboxApi } from '../api/inbox';
import type { AttentionTaskRow } from './attentionTasks';

vi.mock('../features/auth/AuthGate', () => ({ useAuth: vi.fn() }));
vi.mock('../hooks/useDocumentVisible', () => ({ default: () => true }));

// `useAuth` 来自 JS 组件文件，类型被推断为 `() => null`；这里按测试桩重定型，
// 避免为了 mock 去给生产代码补类型。
const mockedUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

const EMPTY_INBOX = {
  schemaVersion: 1,
  totalCount: 0,
  countsByType: { TOOL_APPROVAL: 0, SUPPLEMENT: 0, GIT_DELIVERY: 0 },
  limit: 20,
  offset: 0,
  hasMore: false,
  items: []
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderTopBar(rows: AttentionTaskRow[]) {
  vi.spyOn(tasksApi, 'list').mockResolvedValue(rows);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <ThemeModeProvider>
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
    </ThemeModeProvider>
  );
  return { ...result, client };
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
    vi.spyOn(inboxApi, 'get').mockResolvedValue(EMPTY_INBOX);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-wb-theme');
    document.documentElement.style.colorScheme = '';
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

describe('TopBar 三态外观切换', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    mockedUseAuth.mockReturnValue({ user: { role: 'USER' }, logout: vi.fn(), loggingOut: false });
    vi.spyOn(tasksApi, 'list').mockResolvedValue([]);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-wb-theme');
    document.documentElement.style.colorScheme = '';
  });

  it('单键循环 light → dark → system，并同步 html 属性与持久化键', async () => {
    const user = userEvent.setup();
    renderTopBar([]);

    const toggle = screen.getByTestId('topbar-theme-toggle');
    expect(toggle).toHaveAttribute('aria-label', '外观');
    expect(toggle).toHaveTextContent('跟随系统');

    await user.click(toggle);
    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-wb-theme')).toBe('light')
    );
    expect(toggle).toHaveTextContent('浅色');
    expect(window.localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('light');

    await user.click(screen.getByTestId('topbar-theme-toggle'));
    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-wb-theme')).toBe('dark')
    );
    expect(screen.getByTestId('topbar-theme-toggle')).toHaveTextContent('深色');
    expect(window.localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('dark');

    await user.click(screen.getByTestId('topbar-theme-toggle'));
    await waitFor(() => expect(window.localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('system'));
    expect(screen.getByTestId('topbar-theme-toggle')).toHaveTextContent('跟随系统');
  });

  it('跟随系统状态响应系统深色偏好，且按钮始终可点击（不置灰）', async () => {
    globalThis.__wbMedia.set('(prefers-color-scheme: dark)', true);
    renderTopBar([]);

    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-wb-theme')).toBe('dark')
    );
    const toggle = screen.getByTestId('topbar-theme-toggle');
    expect(toggle).toBeEnabled();
    // 显示的是“跟随系统”，但解析后的实际主题已经是深色：两者不混为一谈。
    expect(toggle).toHaveTextContent('跟随系统');

    globalThis.__wbMedia.set('(prefers-color-scheme: dark)', false);
    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-wb-theme')).toBe('light')
    );
  });
});

describe('TopBar 双区通知（待我确认 + 需关注的任务）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    sequence = 0;
    mockedUseAuth.mockReturnValue({ user: { role: 'USER' }, logout: vi.fn(), loggingOut: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('收件箱非空时双区分列、分项计数，点击条目直达目标路由', async () => {
    const user = userEvent.setup();
    vi.spyOn(inboxApi, 'get').mockResolvedValue({
      ...EMPTY_INBOX,
      totalCount: 1,
      countsByType: { TOOL_APPROVAL: 1, SUPPLEMENT: 0, GIT_DELIVERY: 0 },
      items: [
        {
          id: 'ap-1',
          itemType: 'TOOL_APPROVAL' as const,
          resourceId: 'ap-1',
          titleSummary: '修复登录 · workspace_write',
          status: 'PENDING',
          riskLevel: 'HIGH' as const,
          createdAt: '2026-01-01T00:00:05.000Z',
          expiresAt: '2026-01-01T00:05:00Z',
          targetType: 'RUN' as const,
          targetId: 'run-1',
          targetRoute: '/runs/run-1'
        }
      ]
    });
    renderTopBar([row({ taskStatus: 'BLOCKED' })]);

    await waitFor(() => expect(inboxApi.get).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.getByTestId('topbar-notification-badge').querySelector('.MuiBadge-invisible')
      ).toBeNull()
    );

    await user.click(screen.getByRole('button', { name: '通知' }));
    expect(await screen.findByText('待我确认')).toBeInTheDocument();
    // 两区计数分项展示，不做跨粒度相加。
    expect(screen.getByText('待我确认 1 项 · 需关注 1 项')).toBeInTheDocument();
    expect(screen.getByText('工具审批')).toBeInTheDocument();
    expect(screen.getByText('高风险')).toBeInTheDocument();
    expect(screen.getByText('修复登录 · workspace_write')).toBeInTheDocument();

    await user.click(screen.getByTestId('inbox-item-ap-1'));
    expect(screen.getByTestId('location')).toHaveTextContent('/runs/run-1');
  });

  it('/api/inbox 失败时静默降级为纯任务清单，不制造假告警', async () => {
    const user = userEvent.setup();
    vi.spyOn(inboxApi, 'get').mockRejectedValue(new Error('offline'));
    const { client } = renderTopBar([row({ taskStatus: 'FAILED' })]);

    await waitFor(() => {
      expect(client.getQueryState(['inbox'])?.status).toBe('error');
      expect(client.getQueryState(['tasks', 'attention-count'])?.status).toBe('success');
    });
    await user.click(screen.getByRole('button', { name: '通知' }));

    expect(await screen.findByText('需关注的任务')).toBeInTheDocument();
    expect(screen.queryByText('待我确认')).toBeNull();
    // 角标只反映真实任务态。
    await waitFor(() =>
      expect(
        screen.getByTestId('topbar-notification-badge').querySelector('.MuiBadge-invisible')
      ).toBeNull()
    );
  });

  it('先成功返回待审项后刷新失败：停止展示旧收件箱缓存、清零收件箱计数与红点，任务关注区独立工作（M4）', async () => {
    const user = userEvent.setup();
    const inboxSpy = vi
      .spyOn(inboxApi, 'get')
      .mockResolvedValueOnce({
        ...EMPTY_INBOX,
        totalCount: 1,
        countsByType: { TOOL_APPROVAL: 1, SUPPLEMENT: 0, GIT_DELIVERY: 0 },
        items: [
          {
            id: 'ap-stale',
            itemType: 'TOOL_APPROVAL' as const,
            resourceId: 'ap-stale',
            titleSummary: '已过期的工具审批',
            status: 'PENDING',
            riskLevel: 'HIGH' as const,
            createdAt: '2026-01-01T00:00:05.000Z',
            expiresAt: '2026-01-01T00:05:00Z',
            targetType: 'RUN' as const,
            targetId: 'run-stale',
            targetRoute: '/runs/run-stale'
          }
        ]
      })
      .mockRejectedValueOnce(new Error('network down'));

    // 场景 A：无需关注任务，红点仅由收件箱点亮。
    const { client, unmount } = renderTopBar([]);
    await waitFor(() => {
      expect(inboxSpy).toHaveBeenCalledTimes(1);
      expect(client.getQueryState(['inbox'])?.status).toBe('success');
      expect(client.getQueryState(['tasks', 'attention-count'])?.status).toBe('success');
    });
    await waitFor(() =>
      expect(
        screen.getByTestId('topbar-notification-badge').querySelector('.MuiBadge-invisible')
      ).toBeNull()
    );

    // 刷新进入错误态：React Query 虽保留旧 data，但顶栏不得继续展示旧条目、旧计数或假红点。
    await act(async () => {
      await client.refetchQueries({ queryKey: ['inbox'] });
    });
    await waitFor(() =>
      expect(
        screen.getByTestId('topbar-notification-badge').querySelector('.MuiBadge-invisible')
      ).not.toBeNull()
    );
    await user.click(screen.getByRole('button', { name: '通知' }));
    expect(screen.queryByTestId('inbox-item-ap-stale')).toBeNull();
    expect(screen.queryByText('已过期的工具审批')).toBeNull();
    expect(screen.queryByText('待我确认')).toBeNull();
    unmount();

    // 场景 B：有需关注任务时，收件箱刷新失败后任务关注区与红点继续独立工作。
    inboxSpy
      .mockResolvedValueOnce({
        ...EMPTY_INBOX,
        totalCount: 1,
        countsByType: { TOOL_APPROVAL: 1, SUPPLEMENT: 0, GIT_DELIVERY: 0 },
        items: [
          {
            id: 'ap-stale-2',
            itemType: 'TOOL_APPROVAL' as const,
            resourceId: 'ap-stale-2',
            titleSummary: '另一条过期审批',
            status: 'PENDING',
            riskLevel: 'MEDIUM' as const,
            createdAt: '2026-01-01T00:00:05.000Z',
            expiresAt: '2026-01-01T00:05:00Z',
            targetType: 'RUN' as const,
            targetId: 'run-stale-2',
            targetRoute: '/runs/run-stale-2'
          }
        ]
      })
      .mockRejectedValueOnce(new Error('timeout'));

    const second = renderTopBar([row({ taskStatus: 'FAILED', goal: '需要排查的失败任务' })]);
    await waitFor(() => {
      expect(inboxSpy).toHaveBeenCalledTimes(3);
      expect(second.client.getQueryState(['inbox'])?.status).toBe('success');
      expect(second.client.getQueryState(['tasks', 'attention-count'])?.status).toBe('success');
    });
    await act(async () => {
      await second.client.refetchQueries({ queryKey: ['inbox'] });
    });

    // 红点仍因失败任务亮起，菜单里旧收件箱条目消失而失败任务正常保留。
    await waitFor(() => {
      expect(second.client.getQueryState(['inbox'])?.status).toBe('error');
      expect(
        screen.getByTestId('topbar-notification-badge').querySelector('.MuiBadge-invisible')
      ).toBeNull();
    });
    await user.click(screen.getByRole('button', { name: '通知' }));
    expect(screen.queryByTestId('inbox-item-ap-stale-2')).toBeNull();
    expect(screen.queryByText('待我确认')).toBeNull();
    expect(screen.getByText('需关注的任务')).toBeInTheDocument();
    expect(screen.getByText('需要排查的失败任务')).toBeInTheDocument();
  });
});
