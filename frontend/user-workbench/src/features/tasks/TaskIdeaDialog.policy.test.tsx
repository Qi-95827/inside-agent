import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ToastProvider } from '../../components/ToastProvider';
import TaskIdeaDialog from './TaskIdeaDialog';

const tasksApiMock = vi.hoisted(() => ({
  draftIdea: vi.fn(),
  create: vi.fn()
}));
const workspacesApiMock = vi.hoisted(() => ({ fromIdea: vi.fn() }));

vi.mock('../../api/tasks', () => ({ tasksApi: tasksApiMock }));
vi.mock('../../api/workspaces', () => ({ workspacesApi: workspacesApiMock }));

const connections = {
  connections: [
    { id: 'conn-1', displayName: '我的模型', modelName: 'deepseek-chat', enabled: true }
  ],
  builtIns: [],
  presets: []
};

describe('TaskIdeaDialog：切连接 0 请求，显式「重新整理」才外呼', () => {
  beforeEach(() => {
    tasksApiMock.draftIdea.mockReset();
    tasksApiMock.draftIdea.mockResolvedValue({
      entryKind: 'CODE',
      goal: '制作排序网页',
      deliverable: 'index.html',
      constraints: [],
      acceptanceCriteria: ['显示升序结果'],
      assumptions: [],
      questions: [],
      suggestedFiles: ['index.html']
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('/api/model-connections')
          ? {
              ok: true,
              status: 200,
              text: async () => JSON.stringify(connections)
            }
          : { ok: true, status: 200, text: async () => '{}' }
      )
    );
  });

  it('打开自动走 LOCAL；仅切换下拉不发请求；显式重新整理发送 USER + 连接', async () => {
    const user = userEvent.setup({ delay: null });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    render(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <MemoryRouter>
            <ToastProvider>
              <TaskIdeaDialog
                open
                initialIdea="制作可单步演示的冒泡排序网页"
                onClose={() => {}}
                onCreated={() => {}}
                onManual={() => {}}
              />
            </ToastProvider>
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>
    );

    // 打开即用本地规则整理一次（0 外呼）。
    await waitFor(() => expect(tasksApiMock.draftIdea).toHaveBeenCalledTimes(1));
    expect(tasksApiMock.draftIdea.mock.calls[0][0]).toMatchObject({
      mode: 'LOCAL',
      modelConnectionId: null
    });

    // 切换整理方式到自有连接：本身不发任何请求。
    await user.click(screen.getByRole('combobox', { name: '整理方式' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    expect(tasksApiMock.draftIdea).toHaveBeenCalledTimes(1);

    // 只有显式点击「重新整理」才发起 USER 外呼。
    await user.click(screen.getByRole('button', { name: '重新整理' }));
    await waitFor(() => expect(tasksApiMock.draftIdea).toHaveBeenCalledTimes(2));
    expect(tasksApiMock.draftIdea.mock.calls[1][0]).toMatchObject({
      mode: 'USER',
      modelConnectionId: 'conn-1'
    });
  });
});
