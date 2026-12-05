import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import AuthGate from './AuthGate';
import WorkbenchShell from '../../layout/WorkbenchShell';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';
import { get } from '../../api/client';
import type { QueryClient as QueryClientType } from '@tanstack/react-query';

const authApiMock = vi.hoisted(() => ({
  status: vi.fn(),
  login: vi.fn(),
  initialize: vi.fn(),
  logout: vi.fn()
}));
const tasksMock = vi.hoisted(() => ({ list: vi.fn() }));
const workspacesMock = vi.hoisted(() => ({ list: vi.fn() }));
const inboxMock = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../api/auth', () => ({ authApi: authApiMock }));
vi.mock('../../api/tasks', () => ({ tasksApi: tasksMock }));
vi.mock('../../api/workspaces', () => ({ workspacesApi: workspacesMock }));
vi.mock('../../api/inbox', () => ({ inboxApi: inboxMock }));

const ACCOUNTS = {
  alice: { id: 'u-alice', username: 'alice', displayName: 'Alice', role: 'USER' },
  bob: { id: 'u-bob', username: 'bob', displayName: 'Bob', role: 'USER' }
} as const;

const TASKS_BY_USER: Record<string, unknown[]> = {
  alice: [{ id: 'task-alice', goal: 'Alice 的私密任务', runId: 'run-alice', taskStatus: 'PAUSED' }],
  bob: [{ id: 'task-bob', goal: 'Bob 的私有任务', runId: 'run-bob', taskStatus: 'PAUSED' }]
};
const WORKSPACES_BY_USER: Record<string, unknown[]> = {
  alice: [{ id: 'ws-alice', branchName: 'alice/branch', repositoryPath: '/alice' }],
  bob: [{ id: 'ws-bob', branchName: 'bob/branch', repositoryPath: '/bob' }]
};
const INBOX_BY_USER: Record<string, unknown> = {
  alice: {
    schemaVersion: 1,
    totalCount: 1,
    countsByType: { TOOL_APPROVAL: 1, SUPPLEMENT: 0, GIT_DELIVERY: 0 },
    limit: 20,
    offset: 0,
    hasMore: false,
    items: [
      {
        id: 'TOOL_APPROVAL:alice-1',
        itemType: 'TOOL_APPROVAL',
        resourceId: 'alice-1',
        titleSummary: 'Alice 私密工具审批',
        status: 'PENDING',
        riskLevel: 'HIGH',
        createdAt: '2026-12-04T06:00:00Z',
        expiresAt: '2026-12-04T07:00:00Z',
        targetType: 'RUN',
        targetId: 'run-alice',
        targetRoute: '/runs/run-alice'
      }
    ]
  },
  bob: {
    schemaVersion: 1,
    totalCount: 1,
    countsByType: { TOOL_APPROVAL: 1, SUPPLEMENT: 0, GIT_DELIVERY: 0 },
    limit: 20,
    offset: 0,
    hasMore: false,
    items: [
      {
        id: 'TOOL_APPROVAL:bob-1',
        itemType: 'TOOL_APPROVAL',
        resourceId: 'bob-1',
        titleSummary: 'Bob 专属工具审批',
        status: 'PENDING',
        riskLevel: 'MEDIUM',
        createdAt: '2026-12-04T06:05:00Z',
        expiresAt: '2026-12-04T07:05:00Z',
        targetType: 'RUN',
        targetId: 'run-bob',
        targetRoute: '/runs/run-bob'
      }
    ]
  }
};

let currentUser: 'alice' | 'bob' = 'alice';
/** fetch 行为开关：expired = 会话确认失效；ok = 正常；transient = 首次 401 但会话仍有效。 */
let fetchMode: 'ok' | 'expired' | 'transient' = 'ok';
let taskFetchCount = 0;

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  } as unknown as Response;
}

function installFetch() {
  const impl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/auth/status')) {
      if (fetchMode === 'expired') return jsonResponse(401, { message: 'expired' });
      return jsonResponse(200, { initialized: true, currentUser: ACCOUNTS[currentUser] });
    }
    if (url.includes('/tasks')) {
      taskFetchCount += 1;
      if (fetchMode === 'expired') return jsonResponse(401, { message: 'expired' });
      if (fetchMode === 'transient' && taskFetchCount === 1) {
        return jsonResponse(401, { message: 'rotating session' });
      }
      return jsonResponse(200, []);
    }
    return jsonResponse(200, {});
  });
  vi.stubGlobal('fetch', impl);
  return impl;
}

function renderApp(client: QueryClientType) {
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={['/']}>
          <AuthGate>
            <WorkbenchShell />
          </AuthGate>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

async function openPalette() {
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  return screen.findByTestId('command-palette');
}

describe('AuthGate 跨账号缓存安全闭环', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    currentUser = 'alice';
    fetchMode = 'ok';
    taskFetchCount = 0;
    vi.clearAllMocks();
    installFetch();
    authApiMock.status.mockImplementation(async () => ({
      initialized: true,
      currentUser: ACCOUNTS[currentUser]
    }));
    authApiMock.login.mockResolvedValue({ ok: true });
    tasksMock.list.mockImplementation(async () => TASKS_BY_USER[currentUser]);
    workspacesMock.list.mockImplementation(async () => WORKSPACES_BY_USER[currentUser]);
    inboxMock.get.mockImplementation(async () => INBOX_BY_USER[currentUser]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('会话确认失效 → 清空业务缓存并置空身份；B 登录后首次打开面板只见 B 的对象', async () => {
    const client = newClient();
    renderApp(client);

    // 1. A 登录态挂载，打开面板能看到 A 的任务与工作区。
    await screen.findByTestId('topbar-command-trigger');
    await openPalette();
    expect(await screen.findByTestId('command-task-task:task-alice')).toBeInTheDocument();
    expect(await screen.findByTestId('command-workspace-workspace:ws-alice')).toBeInTheDocument();

    // 2. 会话确认失效：client.js 的 recoverSession 也返回 401，才会触发 unauthorizedHandler。
    // 同时监控调用顺序：必须先同步移除非 auth 业务缓存，再把 ['auth', 'status'] 置空。
    const order: string[] = [];
    const removeSpy = vi.spyOn(client, 'removeQueries').mockImplementation(function (
      this: unknown,
      ...args: Parameters<typeof client.removeQueries>
    ) {
      order.push('removeQueries');
      return QueryClient.prototype.removeQueries.apply(this, args);
    });
    const setDataSpy = vi.spyOn(client, 'setQueryData').mockImplementation(function (
      this: unknown,
      ...args: Parameters<typeof client.setQueryData>
    ) {
      if (Array.isArray(args[0]) && args[0][0] === 'auth') order.push('setAuthStatus');
      return QueryClient.prototype.setQueryData.apply(this, args);
    });

    fetchMode = 'expired';
    await expect(get('/tasks')).rejects.toThrow();

    // 3. 先清缓存再置空身份：业务缓存必须一条不剩，且 removeQueries 严格早于 setAuthStatus。
    expect(order.indexOf('removeQueries')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('setAuthStatus')).toBeGreaterThan(order.indexOf('removeQueries'));
    removeSpy.mockRestore();
    setDataSpy.mockRestore();

    await waitFor(() => expect(client.getQueryData(['tasks'])).toBeUndefined());
    expect(client.getQueryData(['workspaces'])).toBeUndefined();
    expect(client.getQueryData(['inbox'])).toBeUndefined();
    await waitFor(() => {
      const status = client.getQueryData(['auth', 'status']) as
        { currentUser?: unknown } | undefined;
      expect(status?.currentUser ?? null).toBeNull();
    });

    // 4. B 登录：finish() 先清残留缓存再发布新身份。
    fetchMode = 'ok';
    currentUser = 'bob';
    const username = document.querySelector('input[autocomplete="username"]') as HTMLInputElement;
    const password = document.querySelector(
      'input[autocomplete="current-password"]'
    ) as HTMLInputElement;
    expect(username).not.toBeNull();
    fireEvent.change(username, { target: { value: 'bob' } });
    fireEvent.change(password, { target: { value: 'password123' } });
    fireEvent.click(document.querySelector('button[type="submit"]') as HTMLButtonElement);

    await screen.findByTestId('topbar-command-trigger');
    await waitFor(() => {
      const status = client.getQueryData(['auth', 'status']) as
        { currentUser?: { username?: string } } | undefined;
      expect(status?.currentUser?.username).toBe('bob');
    });

    // 5. B 首次打开面板：只有 B 的条目，A 的条目与标题零残留。
    await openPalette();
    expect(await screen.findByTestId('command-task-task:task-bob')).toBeInTheDocument();
    expect(screen.queryByTestId('command-task-task:task-alice')).toBeNull();
    expect(screen.queryByText('Alice 的私密任务')).toBeNull();
    expect(screen.queryByTestId('command-workspace-workspace:ws-alice')).toBeNull();
  });

  it('瞬态 401 由 recoverSession() 确认后重试成功，不误判为换号、不清缓存', async () => {
    const client = newClient();
    renderApp(client);
    await screen.findByTestId('topbar-command-trigger');

    // 预置一条业务缓存，用来证明清理没有被误触发。
    client.setQueryData(['marker', 'keep'], { kept: true });
    fetchMode = 'transient';
    taskFetchCount = 0;

    await expect(get('/tasks')).resolves.toEqual([]);

    const status = client.getQueryData(['auth', 'status']) as { currentUser?: { id?: string } };
    expect(status?.currentUser?.id).toBe('u-alice');
    expect(client.getQueryData(['marker', 'keep'])).toEqual({ kept: true });
    expect(screen.getByTestId('topbar-command-trigger')).toBeInTheDocument();
  });

  it('跨标签页会话直接刷新从 A 切换为 B（无 401、无本页登录）时先清缓存再发布 B，B 首次打开面板不可见 A', async () => {
    const client = newClient();
    renderApp(client);

    // 1. A 登录态挂载，打开面板加载并形成 30 秒内新鲜缓存。
    await screen.findByTestId('topbar-command-trigger');
    await openPalette();
    expect(await screen.findByTestId('command-task-task:task-alice')).toBeInTheDocument();
    expect(await screen.findByTestId('command-workspace-workspace:ws-alice')).toBeInTheDocument();
    // 面板关闭，A 的 tasks / workspaces 仍留在新鲜缓存中。
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    expect(client.getQueryData(['tasks'])).toEqual(TASKS_BY_USER.alice);
    expect(client.getQueryData(['workspaces'])).toEqual(WORKSPACES_BY_USER.alice);
    await waitFor(() => expect(client.getQueryData(['inbox'])).toEqual(INBOX_BY_USER.alice));

    // 2. 模拟另一标签页已切换为 B：本页无 401、无本页登录，直接经会话查询刷新拿到 B。
    currentUser = 'bob';
    await act(async () => {
      await client.refetchQueries({ queryKey: ['auth', 'status'] });
    });

    // 等待旧账号新鲜缓存清零且新身份 B 发布完成并重新挂出壳层（避免命中 A 卸载前的旧按钮）。
    await waitFor(() => {
      expect(client.getQueryData(['tasks'])).toBeUndefined();
      expect(client.getQueryData(['workspaces'])).toBeUndefined();
      expect(client.getQueryData(['inbox'])).not.toEqual(INBOX_BY_USER.alice);
      expect(screen.getByTestId('topbar-command-trigger')).toBeInTheDocument();
    });

    // 3. B 首次打开面板与顶栏通知菜单：A 的任务、工作区与待办收件箱新鲜缓存均零残留。
    await openPalette();
    expect(await screen.findByTestId('command-task-task:task-bob')).toBeInTheDocument();
    expect(await screen.findByTestId('command-workspace-workspace:ws-bob')).toBeInTheDocument();
    expect(screen.queryByTestId('command-task-task:task-alice')).toBeNull();
    expect(screen.queryByText('Alice 的私密任务')).toBeNull();
    expect(screen.queryByTestId('command-workspace-workspace:ws-alice')).toBeNull();
    expect(screen.queryByText('alice/branch')).toBeNull();

    // 关闭面板后打开顶栏通知菜单，验证 ['inbox'] 同样只展示 B 的待确认项、绝无 A 残留。
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '通知' }));
    expect(await screen.findByTestId('inbox-item-TOOL_APPROVAL:bob-1')).toBeInTheDocument();
    expect(screen.queryByTestId('inbox-item-TOOL_APPROVAL:alice-1')).toBeNull();
    expect(screen.queryByText('Alice 私密工具审批')).toBeNull();
  });

  it('同一用户正常刷新会话状态时保留已有业务缓存，不误清理', async () => {
    const client = newClient();
    renderApp(client);
    await screen.findByTestId('topbar-command-trigger');

    client.setQueryData(['marker', 'same-user'], { intact: true });
    await client.refetchQueries({ queryKey: ['auth', 'status'] });

    expect(client.getQueryData(['marker', 'same-user'])).toEqual({ intact: true });
    expect(screen.getByTestId('topbar-command-trigger')).toBeInTheDocument();
  });
});
