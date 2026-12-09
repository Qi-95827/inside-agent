import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useEffect } from 'react';
import AuthGate from './AuthGate';
import RequireAdmin from './RequireAdmin';
import { I18nProvider } from '../../i18n/I18nProvider';

const authApiMock = vi.hoisted(() => ({
  status: vi.fn(),
  login: vi.fn(),
  initialize: vi.fn(),
  logout: vi.fn()
}));

vi.mock('../../api/auth', () => ({ authApi: authApiMock }));

const ADMIN = { id: 'u-admin', username: 'admin', displayName: 'Admin', role: 'ADMIN' };
const USER = { id: 'u-user', username: 'user', displayName: 'User', role: 'USER' };

let statusUser: typeof ADMIN | typeof USER = ADMIN;
let adminRequests = 0;

function json(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  } as unknown as Response;
}

/** 管理员页面探针：挂载即发一次管理接口请求，用于证明「换号后 0 管理员请求」。 */
function AdminProbe() {
  useEffect(() => {
    adminRequests += 1;
    void fetch('/api/monitoring/summary');
  }, []);
  return <div data-testid="admin-probe">admin</div>;
}

function renderGuard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={['/evaluations']}>
          <AuthGate>
            <Routes>
              <Route
                path="/evaluations"
                element={
                  <RequireAdmin>
                    <AdminProbe />
                  </RequireAdmin>
                }
              />
              <Route path="/architecture" element={<div data-testid="architecture-page" />} />
            </Routes>
          </AuthGate>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  return client;
}

describe('RequireAdmin + AuthGate 换号', () => {
  beforeEach(() => {
    statusUser = ADMIN;
    adminRequests = 0;
    authApiMock.logout.mockResolvedValue({});
    authApiMock.status.mockImplementation(async () => ({
      initialized: true,
      currentUser: statusUser
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('/api/monitoring') ? json(403, {}) : json(200, {})
      )
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('ADMIN 挂载子页；切到 USER 后立即重定向且不再发任何管理员请求', async () => {
    const client = renderGuard();
    expect(await screen.findByTestId('admin-probe')).toBeInTheDocument();
    await waitFor(() => expect(adminRequests).toBe(1));

    statusUser = USER;
    await act(async () => {
      await client.refetchQueries({ queryKey: ['auth', 'status'] });
    });

    expect(await screen.findByTestId('architecture-page')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('admin-probe')).toBeNull());
    // 换号之后 RequireAdmin 不再挂载管理子页，因此管理员请求计数保持不变。
    expect(adminRequests).toBe(1);
  });

  it('身份尚未发布时渲染静默占位且不挂载子页', async () => {
    authApiMock.status.mockImplementation(() => new Promise(() => {}) as unknown as Promise<never>);
    renderGuard();
    await waitFor(() => expect(screen.queryByTestId('admin-probe')).toBeNull());
    expect(adminRequests).toBe(0);
  });
});
