import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import WorkspaceFileEditor from './WorkspaceFileEditor';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } }
});

function withClient(ui: ReactNode) {
  return <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>;
}

const api = vi.hoisted(() => ({
  files: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn()
}));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn()
}));

vi.mock('../../api/workspaces', () => ({ workspacesApi: api }));
vi.mock('../../components/useToastMessage', () => ({ useToastMessage: () => toast }));

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_A2 = 'c'.repeat(64);

function findEditorView(): EditorView {
  const editorDom = document.querySelector('.cm-editor');
  expect(editorDom).not.toBeNull();
  const view = EditorView.findFromDOM(editorDom as HTMLElement);
  expect(view).not.toBeNull();
  return view as EditorView;
}

describe('WorkspaceFileEditor 真实 CodeMirror 回归（撤销隔离与 CRLF 保留）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    api.files.mockResolvedValue({ paths: ['src/a.ts', 'src/b.ts'], truncated: false });
  });

  it('连续打开同扩展名文件 a.ts → b.ts，在 b.ts 执行撤销绝不带回 a.ts 正文，且单文件保存保留本文件撤销历史', async () => {
    render(
      withClient(
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceFileEditor workspaceId="ws-A" />
        </I18nProvider>
      )
    );

    // 1. 读取 a.ts，在真实 CodeMirror 内修改并保存。
    api.readFile.mockResolvedValueOnce({ content: 'const a = 1;', sha256: HASH_A });
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');

    let view = findEditorView();
    expect(view.state.sliceDoc()).toBe('const a = 1;');

    act(() => {
      view.dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });
    expect(view.state.sliceDoc()).toBe('const a = 2;');

    api.writeFile.mockResolvedValueOnce({ content: 'const a = 2;', sha256: HASH_A2 });
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    // 保存后仍保持在同一文件实例：撤销仍可回退本次在 a.ts 中的修改（保留本文件历史）。
    act(() => {
      undo(findEditorView());
    });
    expect(findEditorView().state.sliceDoc()).toBe('const a = 1;');

    // 重新写回已保存态以便无脏草稿切到 b.ts。
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });
    await waitFor(() => expect(screen.getByTestId('workspace-save')).toBeDisabled());

    // 2. 切到同为 .ts 的 b.ts。
    api.readFile.mockResolvedValueOnce({ content: 'const b = 100;', sha256: HASH_B });
    fireEvent.click(screen.getByText('src/b.ts'));
    await waitFor(() => expect(findEditorView().state.sliceDoc()).toBe('const b = 100;'));

    // 3. 在 b.ts 中连续撤销：绝不得把 a.ts 正文带回 b.ts，保存按钮保持禁用。
    view = findEditorView();
    act(() => {
      undo(view);
      undo(view);
    });
    expect(view.state.sliceDoc()).toBe('const b = 100;');
    expect(screen.getByTestId('workspace-save')).toBeDisabled();

    // 4. 在 b.ts 内做修改再撤销，只回退到 b.ts 基线；修改后保存只提交 b.ts 自身正文。
    act(() => {
      view.dispatch({ changes: { from: 10, to: 13, insert: '200' } });
    });
    expect(view.state.sliceDoc()).toBe('const b = 200;');
    api.writeFile.mockResolvedValueOnce({ content: 'const b = 200;', sha256: 'd'.repeat(64) });
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() =>
      expect(api.writeFile).toHaveBeenLastCalledWith('ws-A', {
        path: 'src/b.ts',
        expectedHash: HASH_B,
        content: 'const b = 200;'
      })
    );
  });

  it('CRLF 文件单字符修改后，提交给后端的完整字符串保持 \\r\\n 换行符', async () => {
    render(
      withClient(
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceFileEditor workspaceId="ws-A" />
        </I18nProvider>
      )
    );

    const originalCrlf = 'const first = 1;\r\nconst second = 2;\r\n';
    api.readFile.mockResolvedValueOnce({ content: originalCrlf, sha256: HASH_A });
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');

    const view = findEditorView();
    expect(view.state.sliceDoc()).toBe(originalCrlf);

    // 仅将第一行的 "1" 改为 "9"。
    act(() => {
      view.dispatch({ changes: { from: 14, to: 15, insert: '9' } });
    });

    const expectedCrlf = 'const first = 9;\r\nconst second = 2;\r\n';
    api.writeFile.mockResolvedValueOnce({ content: expectedCrlf, sha256: HASH_B });
    fireEvent.click(screen.getByTestId('workspace-save'));

    await waitFor(() =>
      expect(api.writeFile).toHaveBeenCalledWith('ws-A', {
        path: 'src/a.ts',
        expectedHash: HASH_A,
        content: expectedCrlf
      })
    );
  });

  it('真实编辑事务后跨 900px 断点切换（宽 → 窄 → 宽），EditorView 不销毁且仍可撤销该次编辑与保留选区', async () => {
    const media = (
      globalThis as unknown as { __wbMedia: { set: (query: string, matches: boolean) => void } }
    ).__wbMedia;
    media.set('(min-width:900px)', true);

    render(
      withClient(
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceFileEditor workspaceId="ws-A" />
        </I18nProvider>
      )
    );

    expect(screen.getByTestId('workspace-file-split')).toHaveAttribute('data-split-mode', 'split');
    api.readFile.mockResolvedValueOnce({ content: 'const keep = 1;', sha256: HASH_A });
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');

    const initialView = findEditorView();
    // 在宽屏下执行一次真实编辑事务，并把选区停留在修改后的数字位置。
    act(() => {
      initialView.dispatch({
        changes: { from: 13, to: 14, insert: '99' },
        selection: { anchor: 13, head: 15 }
      });
    });
    expect(initialView.state.sliceDoc()).toBe('const keep = 99;');
    expect(initialView.state.selection.main.anchor).toBe(13);
    expect(initialView.state.selection.main.head).toBe(15);

    // 缩窄跨越 900px 断点：切入 stacked 堆叠态，EditorView 必须保持同一实例。
    act(() => {
      media.set('(min-width:900px)', false);
    });
    await waitFor(() =>
      expect(screen.getByTestId('workspace-file-split')).toHaveAttribute(
        'data-split-mode',
        'stacked'
      )
    );
    const stackedView = findEditorView();
    expect(stackedView).toBe(initialView);
    expect(stackedView.state.sliceDoc()).toBe('const keep = 99;');
    expect(stackedView.state.selection.main.anchor).toBe(13);
    expect(stackedView.state.selection.main.head).toBe(15);

    // 拉宽跨回 900px 断点：依然是同一实例，且 undo 能准确撤销跨越断点前的那次编辑事务。
    act(() => {
      media.set('(min-width:900px)', true);
    });
    await waitFor(() =>
      expect(screen.getByTestId('workspace-file-split')).toHaveAttribute('data-split-mode', 'split')
    );
    const restoredView = findEditorView();
    expect(restoredView).toBe(initialView);

    act(() => {
      undo(restoredView);
    });
    expect(restoredView.state.sliceDoc()).toBe('const keep = 1;');
  });

  it('保存后只精确失效目标工作区的 status/untracked 查询，A 的保存不牵连 B', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['workspace-status', 'ws-A'], { changes: '' });
    client.setQueryData(['workspace-untracked', 'ws-A'], { paths: [] });
    client.setQueryData(['workspace-status', 'ws-B'], { changes: '' });
    client.setQueryData(['workspace-untracked', 'ws-B'], { paths: [] });
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    render(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceFileEditor workspaceId="ws-A" />
        </I18nProvider>
      </QueryClientProvider>
    );

    api.readFile.mockResolvedValueOnce({ content: 'const a = 1;', sha256: HASH_A });
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });

    api.writeFile.mockResolvedValueOnce({ content: 'const a = 2;', sha256: HASH_A2 });
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    const invalidatedKeys = invalidate.mock.calls.map(call => {
      const options = call[0] as { queryKey?: unknown[]; exact?: boolean };
      return { key: JSON.stringify(options?.queryKey), exact: options?.exact };
    });
    expect(invalidatedKeys).toContainEqual({ key: '["workspace-status","ws-A"]', exact: true });
    expect(invalidatedKeys).toContainEqual({ key: '["workspace-untracked","ws-A"]', exact: true });
    expect(invalidatedKeys.some(item => item.key?.includes('ws-B'))).toBe(false);
    expect(client.getQueryState(['workspace-status', 'ws-B'])?.isInvalidated).toBe(false);
  });

  it('保存冲突保留草稿与快照哈希，可修正后重试', async () => {
    render(
      withClient(
        <I18nProvider initialLocale="zh-CN">
          <WorkspaceFileEditor workspaceId="ws-A" />
        </I18nProvider>
      )
    );

    api.readFile.mockResolvedValueOnce({ content: 'const a = 1;', sha256: HASH_A });
    fireEvent.click(await screen.findByText('src/a.ts'));
    await screen.findByTestId('workspace-code-editor-surface');
    act(() => {
      findEditorView().dispatch({ changes: { from: 10, to: 11, insert: '2' } });
    });

    api.writeFile.mockRejectedValueOnce(new Error('文件已被其他人修改，请重新读取。'));
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(screen.getByTestId('workspace-file-error')).toBeInTheDocument());

    expect(findEditorView().state.sliceDoc()).toBe('const a = 2;');
    expect(screen.getByTestId('workspace-save')).toBeEnabled();
  });
});
