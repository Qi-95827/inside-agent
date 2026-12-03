import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import WorkspaceFileEditor from './WorkspaceFileEditor';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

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
      <I18nProvider initialLocale="zh-CN">
        <WorkspaceFileEditor workspaceId="ws-A" />
      </I18nProvider>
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
      <I18nProvider initialLocale="zh-CN">
        <WorkspaceFileEditor workspaceId="ws-A" />
      </I18nProvider>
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
});
