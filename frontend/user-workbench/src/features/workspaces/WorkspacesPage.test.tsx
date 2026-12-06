import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { EditorView } from '@codemirror/view';
import WorkspacesPage from './WorkspacesPage';
import { ToastProvider } from '../../components/ToastProvider';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  status: vi.fn(),
  files: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  untracked: vi.fn(),
  approvals: vi.fn(),
  commits: vi.fn(),
  deliveries: vi.fn(),
  memories: vi.fn(),
  create: vi.fn()
}));

vi.mock('../../api/workspaces', () => ({ workspacesApi: api }));
vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => {} }));
vi.mock('../../components/useToastMessage', () => ({
  useToastMessage: () => ({ success: () => {}, error: () => {}, info: () => {}, warning: () => {} })
}));

const workspace = {
  id: 'ws-A',
  branchName: 'agent/work-1',
  workspacePath: 'D:/worktrees/ws-A',
  repositoryPath: 'D:/repos/demo',
  baseBranch: 'main',
  baseCommit: 'abcdef1234567890',
  createdAt: '2026-12-01T00:00:00Z',
  status: 'READY'
};

function deferred() {
  let resolve: (value: { changes: string }) => void = () => {};
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function findEditorView(): EditorView {
  const dom = document.querySelector('.cm-editor');
  expect(dom).not.toBeNull();
  const view = EditorView.findFromDOM(dom as HTMLElement);
  expect(view).not.toBeNull();
  return view as EditorView;
}

/** 真实页面 + 真实编辑器：保存后无需手动刷新，概览立即重拉并显示刷新中而不是旧「干净」。 */
describe('WorkspacesPage 保存后状态新鲜度', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    api.list.mockResolvedValue([workspace]);
    api.files.mockResolvedValue({ paths: ['src/a.ts'], truncated: false });
    api.readFile.mockResolvedValue({ content: 'const a = 1;', sha256: 'a'.repeat(64) });
    api.writeFile.mockResolvedValue({ content: 'const a = 2;', sha256: 'c'.repeat(64) });
    api.untracked.mockResolvedValue({ paths: [] });
    api.approvals.mockResolvedValue([]);
    api.commits.mockResolvedValue([]);
    api.deliveries.mockResolvedValue([]);
  });

  it('保存后切概览立即重拉状态，重拉在途时显示刷新中', async () => {
    const slowStatus = deferred();
    api.status
      .mockResolvedValueOnce({ changes: '' })
      .mockReturnValueOnce(slowStatus.promise)
      .mockResolvedValue({ changes: 'M src/a.ts' });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <I18nProvider initialLocale="zh-CN">
            <ToastProvider>
              <WorkspacesPage />
            </ToastProvider>
          </I18nProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // 首次概览读完「干净」。
    await waitFor(() =>
      expect(screen.getByTestId('workspace-clean-chip')).toHaveTextContent('工作区干净')
    );
    const before = api.status.mock.calls.length;

    fireEvent.click(screen.getByRole('tab', { name: '文件' }));
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(api.writeFile).toHaveBeenCalledTimes(1));

    // 精确失效触发重新拉取：不需要用户点「刷新」。
    await waitFor(() => expect(api.status.mock.calls.length).toBeGreaterThan(before));

    fireEvent.click(screen.getByRole('tab', { name: '概览与差异' }));
    expect(screen.getByTestId('workspace-status-refreshing')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-clean-chip')).toHaveTextContent('正在重新读取工作区状态…');

    await act(async () => slowStatus.resolve({ changes: 'M src/a.ts' }));
    await waitFor(() =>
      expect(screen.getByTestId('workspace-clean-chip')).toHaveTextContent('存在工作区变更')
    );
  });
});
