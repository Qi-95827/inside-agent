import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TaskIdeaDialog from './TaskIdeaDialog';

function json(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function draftOf(goal) {
  return {
    entryKind: 'CODE',
    goal,
    deliverable: '可单步演示的排序网页',
    constraints: ['使用原生 JavaScript'],
    acceptanceCriteria: ['输入 5,1,4,2,8 后显示升序结果'],
    suggestedFiles: ['sort.js'],
    assumptions: [],
    questions: []
  };
}

/** 真实按钮点击：不 Mock TaskIdeaDialog，只替换 HTTP 与慢响应时序。 */
describe('TaskIdeaDialog 整理入口', () => {
  let drafts;
  let responses;
  let client;

  beforeEach(() => {
    drafts = [];
    responses = [];
    client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf-token' });
        if (url === '/api/model-connections') return json(200, { connections: [], builtIns: [] });
        if (url === '/api/task-ideas/draft' && options?.method === 'POST') {
          const body = JSON.parse(options.body);
          drafts.push(body);
          const gate = deferred();
          responses.push(gate);
          const value = await gate.promise;
          return json(200, value);
        }
        return json(200, {});
      })
    );
  });

  function tree({ open, idea, onClose }) {
    return (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TaskIdeaDialog open={open} initialIdea={idea} onClose={onClose} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  it('点击「整理成任务草稿」不会把点击事件当作文本，手动整理成功', async () => {
    const user = userEvent.setup({ delay: null });
    render(tree({ open: true, idea: '', onClose: vi.fn() }));

    expect(screen.getByRole('button', { name: '整理成任务草稿' })).toBeDisabled();
    await user.type(screen.getByLabelText('你想做什么？'), '做一个排序网页');
    await user.click(screen.getByRole('button', { name: '整理成任务草稿' }));

    await waitFor(() => expect(drafts).toHaveLength(1));
    expect(drafts[0]).toMatchObject({ idea: '做一个排序网页', mode: 'LOCAL' });
    await act(async () => responses[0].resolve(draftOf('做一个排序网页')));

    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();
    // 想法输入框与草稿目标框都显示同一文本，说明草稿确实回填。
    expect(screen.getAllByDisplayValue('做一个排序网页').length).toBeGreaterThanOrEqual(2);
  });

  it('预填想法自动整理一次，改文后旧草稿不可提交', async () => {
    const user = userEvent.setup({ delay: null });
    render(tree({ open: true, idea: '给排序网页加柱状图', onClose: vi.fn() }));

    await waitFor(() => expect(drafts).toHaveLength(1));
    await act(async () => responses[0].resolve(draftOf('给排序网页加柱状图')));
    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();

    await user.type(screen.getByLabelText('你想做什么？'), '，并支持暂停');
    expect(screen.getByText('想法已修改，请重新整理后再创建任务。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '填入完整表单' })).toBeDisabled();
  });

  it('关闭再打开后的迟到旧响应不得覆盖新草稿', async () => {
    const onClose = vi.fn();
    const view = render(tree({ open: true, idea: '旧想法', onClose }));
    await waitFor(() => expect(drafts).toHaveLength(1));

    // 关闭弹窗即作废旧纪元；再次打开产生第二次整理。
    view.rerender(tree({ open: false, idea: '旧想法', onClose }));
    view.rerender(tree({ open: true, idea: '新想法', onClose }));
    await waitFor(() => expect(drafts).toHaveLength(2));
    expect(drafts[1].idea).toBe('新想法');

    await act(async () => responses[1].resolve(draftOf('新想法')));
    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();

    // 旧请求后到：必须被丢弃，不能把新草稿改回旧文本。
    await act(async () => responses[0].resolve(draftOf('旧想法')));
    await waitFor(() => expect(screen.queryByDisplayValue('旧想法')).toBeNull());
    expect(screen.getAllByDisplayValue('新想法').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('想法已修改，请重新整理后再创建任务。')).toBeNull();
  });
});
