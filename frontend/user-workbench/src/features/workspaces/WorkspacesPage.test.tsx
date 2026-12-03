import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WorkspacesPage from './WorkspacesPage';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';

const hooks = vi.hoisted(() => ({
  useWorkspaces: vi.fn(),
  useWorkspaceStatus: vi.fn()
}));

vi.mock('../../hooks/useWorkspaces', () => hooks);
vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => {} }));
vi.mock('../architecture/ArchitectureLensButton', () => ({ default: () => null }));
vi.mock('./NewWorkspaceDialog', () => ({ default: () => null }));
vi.mock('./WorkspaceFileEditor', () => ({ default: () => null }));
vi.mock('./WorkspaceMemoryPanel', () => ({ default: () => null }));
vi.mock('./WorkspaceKnowledgePanel', () => ({ default: () => null }));
vi.mock('./WorkspaceGitPanel', () => ({ default: () => null }));
vi.mock('../memory/MemoryAndChunksPanel', () => ({ default: () => null }));

const PATCH = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
-const a = 1;
+const a = 2;
 export default a;
`;

const workspace = {
  id: 'ws-1',
  branchName: 'agent/work-1',
  repositoryPath: 'D:/repo',
  workspacePath: 'D:/repo-workspaces/ws-1',
  baseCommit: 'a'.repeat(40),
  createdAt: '2026-12-03T08:00:00Z'
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={['/workspaces?id=ws-1']}>
          <WorkspacesPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('WorkspacesPage 已跟踪差异展示', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    hooks.useWorkspaces.mockReturnValue({ data: [workspace], isLoading: false });
    hooks.useWorkspaceStatus.mockReturnValue({
      data: { changes: 'M src/a.ts', diff: PATCH, baseChanged: false },
      isLoading: false,
      isError: false
    });
  });

  it('用 CodeDiffViewer 渲染补丁并做语义高亮', async () => {
    renderPage();

    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    expect(screen.getByTestId('workspace-tracked-diff')).toBeInTheDocument();
    expect(document.querySelector('.wb-patch-add')).not.toBeNull();
    expect(document.querySelector('.wb-patch-del')).not.toBeNull();
  });

  it('空差异展示空补丁文案而不是空白编辑器', () => {
    hooks.useWorkspaceStatus.mockReturnValue({
      data: { changes: '', diff: '', baseChanged: false },
      isLoading: false,
      isError: false
    });
    renderPage();

    expect(screen.getByTestId('workspace-tracked-diff-empty')).toHaveTextContent('无差异');
    expect(document.querySelector('.cm-editor')).toBeNull();
  });

  it('changes 含文件路径而 diff 为空时，Git 状态明细与空差异两块信息同时可见', () => {
    hooks.useWorkspaceStatus.mockReturnValue({
      data: { changes: '?? untracked.txt\n M src/a.ts', diff: '', baseChanged: false },
      isLoading: false,
      isError: false
    });
    renderPage();

    expect(screen.getByText('Git 状态')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-git-status')).toHaveTextContent('untracked.txt');
    expect(screen.getByTestId('workspace-git-status')).toHaveTextContent('src/a.ts');
    expect(screen.getByText('已跟踪文件差异')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-tracked-diff-empty')).toHaveTextContent('无差异');
  });
});
