import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WorkspaceFileEditor from './WorkspaceFileEditor';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

const api = vi.hoisted(() => ({
  files: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn()
}));
vi.mock('../../api/workspaces', () => ({ workspacesApi: api }));
vi.mock('../../components/useToastMessage', () => ({
  useToastMessage: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() })
}));

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function findEditorView(): EditorView {
  const dom = document.querySelector('.cm-editor');
  expect(dom).not.toBeNull();
  const view = EditorView.findFromDOM(dom as HTMLElement);
  expect(view).not.toBeNull();
  return view as EditorView;
}

let client: QueryClient;

function page(workspaceId: string) {
  return (
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <WorkspaceFileEditor workspaceId={workspaceId} />
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('WorkspaceFileEditor 跨工作区保存竞态（可控 Promise）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    api.files.mockImplementation((workspaceId: string) =>
      Promise.resolve({
        paths: workspaceId === 'ws-A' ? ['src/a.ts'] : ['src/b.ts'],
        truncated: false
      })
    );
    api.readFile.mockImplementation((workspaceId: string) =>
      Promise.resolve(
        workspaceId === 'ws-A'
          ? { content: 'const a = 1;', sha256: HASH_A }
          : { content: 'const b = 100;', sha256: HASH_B }
      )
    );
  });

  async function startSavingInA() {
    const rendered = render(page('ws-A'));
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });
    const pending = deferred<{ content: string; sha256: string }>();
    api.writeFile.mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(api.writeFile).toHaveBeenCalledTimes(1));
    return { ...rendered, pending };
  }

  it('A 的成功响应迟到时只更新 A 缓存，绝不覆写 B 的正文与错误条', async () => {
    const { rerender, pending } = await startSavingInA();
    rerender(page('ws-B'));
    fireEvent.click(await screen.findByTestId('workspace-confirm-workspace-switch'));
    fireEvent.click(await screen.findByText('src/b.ts'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const b = 100;'));
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 13, insert: '200' } });
    });
    const bDraft = findEditorView().state.sliceDoc();

    await act(async () => {
      pending.resolve({ content: 'const a = 2;', sha256: 'c'.repeat(64) });
      await pending.promise;
    });

    expect(findEditorView().state.sliceDoc()).toBe(bDraft);
    expect(screen.queryByTestId('workspace-file-error')).not.toBeInTheDocument();
    expect(api.writeFile).toHaveBeenCalledTimes(1);

    // 切回 A：必须只恢复 A 自己的迟到保存结果，绝不能把 B 的正文写进 A 缓存。
    rerender(page('ws-A'));
    fireEvent.click(await screen.findByTestId('workspace-confirm-workspace-switch'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const a = 2;'));
    expect(screen.getByText(/cccccccccccccccc/)).toBeInTheDocument();
    expect(screen.queryByText('const b = 100200;')).not.toBeInTheDocument();
    expect(screen.getByTestId('workspace-save')).toBeDisabled();
  });

  it('A 保存挂起 → B 保存完成 → 切回 A 释放：屏上 SHA/干净态与下一次 expectedHash 全部按 A 新代际', async () => {
    const { rerender, pending } = await startSavingInA();
    const HASH_A_SAVED = 'c'.repeat(64);
    const HASH_A_SECOND = 'e'.repeat(64);
    const HASH_B_SAVED = 'f'.repeat(64);

    // 切到 B 并发起一次完整保存，制造 A/B 交错的全局保存序号。
    rerender(page('ws-B'));
    fireEvent.click(await screen.findByTestId('workspace-confirm-workspace-switch'));
    fireEvent.click(await screen.findByText('src/b.ts'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const b = 100;'));
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 13, insert: '200' } });
    });
    api.writeFile.mockResolvedValueOnce({ content: 'const b = 200;', sha256: HASH_B_SAVED });
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(api.writeFile).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('workspace-save')).toBeDisabled());

    // 切回 A 时 A 仍在途，屏上先恢复 A 的旧快照与草稿；随后释放 A 的迟到成功响应。
    rerender(page('ws-A'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const a = 2;'));
    await act(async () => {
      pending.resolve({ content: 'const a = 2;', sha256: HASH_A_SAVED });
      await pending.promise;
    });
    await waitFor(() => expect(screen.getByText(/cccccccccccccccc/)).toBeInTheDocument());
    expect(findEditorView().state.sliceDoc()).toBe('const a = 2;');
    expect(screen.getByTestId('workspace-save')).toBeDisabled();

    // 再切离并切回：缓存里的 A 必须已是新 SHA + 干净正文，不能复活旧快照。
    rerender(page('ws-B'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const b = 200;'));
    rerender(page('ws-A'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const a = 2;'));
    expect(screen.getByText(/cccccccccccccccc/)).toBeInTheDocument();
    expect(screen.getByTestId('workspace-save')).toBeDisabled();

    // 在 A 的新基线上再保存：expectedHash 必须严格是新 SHA，而不是 A 打开时的旧 SHA。
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '3' } });
    });
    api.writeFile.mockResolvedValueOnce({ content: 'const a = 3;', sha256: HASH_A_SECOND });
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(api.writeFile).toHaveBeenCalledTimes(3));
    expect(api.writeFile).toHaveBeenLastCalledWith('ws-A', {
      path: 'src/a.ts',
      expectedHash: HASH_A_SAVED,
      content: 'const a = 3;'
    });
    await waitFor(() => expect(screen.getByText(/eeeeeeeeeeeeeeee/)).toBeInTheDocument());
    expect(screen.getByTestId('workspace-save')).toBeDisabled();

    rerender(page('ws-B'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const b = 200;'));
    rerender(page('ws-A'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const a = 3;'));
    expect(screen.getByText(/eeeeeeeeeeeeeeee/)).toBeInTheDocument();
    expect(screen.queryByText(/cccccccccccccccc/)).not.toBeInTheDocument();
  });

  it('A 的失败响应迟到时不得在 B 上显示 A 的错误条', async () => {
    const { rerender, pending } = await startSavingInA();
    rerender(page('ws-B'));
    fireEvent.click(await screen.findByTestId('workspace-confirm-workspace-switch'));
    fireEvent.click(await screen.findByText('src/b.ts'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const b = 100;'));

    await act(async () => {
      pending.reject(new Error('A 保存冲突'));
      await pending.promise.catch(() => {});
    });

    expect(findEditorView().state.sliceDoc()).toBe('const b = 100;');
    expect(screen.queryByTestId('workspace-file-error')).not.toBeInTheDocument();
    expect(screen.queryByText('A 保存冲突')).not.toBeInTheDocument();
  });

  it('409 冲突：保留本地草稿，自动重读磁盘并在 Diff 左栏展示磁盘最新正文与 SHA', async () => {
    const DISK = 'const a = 999;';
    const HASH_D = 'd'.repeat(64);
    api.files.mockReset();
    api.files.mockResolvedValue({ paths: ['src/a.ts'], truncated: false });
    api.readFile.mockReset();
    api.readFile
      .mockResolvedValueOnce({ content: 'const a = 1;', sha256: HASH_A })
      .mockResolvedValueOnce({ content: DISK, sha256: HASH_D });
    api.writeFile.mockRejectedValueOnce(
      Object.assign(new Error('版本冲突'), { status: 409, errorCode: 'WRITE_CONFLICT' })
    );

    render(page('ws-A'));
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });
    fireEvent.click(screen.getByTestId('workspace-save'));

    const conflict = await screen.findByTestId('workspace-file-conflict');
    await waitFor(() =>
      expect(screen.getByTestId('workspace-conflict-disk-sha')).toHaveTextContent(
        'dddddddddddddddd'
      )
    );
    expect(conflict).toHaveTextContent('本地草稿已完整保留');
    const diff = await screen.findByTestId('workspace-code-diff');
    await waitFor(() => expect(diff).toHaveTextContent(DISK));
    expect(diff).toHaveTextContent('const a = 2;');
    expect(api.readFile).toHaveBeenCalledTimes(2);
    expect(api.readFile).toHaveBeenLastCalledWith('ws-A', 'src/a.ts');
  });

  it('409 冲突且磁盘重读失败：保留本地草稿并展示真实读取失败原因', async () => {
    api.files.mockReset();
    api.files.mockResolvedValue({ paths: ['src/a.ts'], truncated: false });
    api.readFile.mockReset();
    api.readFile
      .mockResolvedValueOnce({ content: 'const a = 1;', sha256: HASH_A })
      .mockRejectedValueOnce(new Error('磁盘文件不可读'));
    api.writeFile.mockRejectedValueOnce(
      Object.assign(new Error('版本冲突'), { status: 409, errorCode: 'WRITE_CONFLICT' })
    );

    render(page('ws-A'));
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });
    fireEvent.click(screen.getByTestId('workspace-save'));

    await screen.findByTestId('workspace-file-conflict');
    await waitFor(() =>
      expect(screen.getByTestId('workspace-file-conflict')).toHaveTextContent(
        '磁盘最新版本读取失败：磁盘文件不可读'
      )
    );
    expect(findEditorView().state.sliceDoc()).toBe('const a = 2;');
    expect(screen.queryByTestId('workspace-conflict-adopt')).not.toBeInTheDocument();
  });
});
