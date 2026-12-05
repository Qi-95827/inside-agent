/**
 * CodeMirror 6 双主题热切换回归（V9 Phase 3A）。
 *
 * <p>核心断言：Light ↔ Dark 切换**绝不销毁重建** `EditorView`，未保存草稿、光标选区与撤销栈
 * 全部保留；同时真实验证 `EditorView.theme(..., { dark })` 生效（根节点出现 `cm-dark`），
 * 证明切换走的是解析后真实色值而非残留的浅色主题。
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { ThemeModeProvider, useThemeMode } from '../theme/ThemeModeProvider';
import CodeEditorImpl from './CodeEditorImpl';
import CodeDiffViewerImpl from './CodeDiffViewerImpl';

/** 测试用外观开关：真实调用 Provider 的 `setMode`，不 mock 任何主题实现。 */
function ThemeSwitch() {
  const { resolvedMode, setMode } = useThemeMode();
  return (
    <div>
      <span data-testid="resolved-mode">{resolvedMode}</span>
      <button type="button" onClick={() => setMode('dark')}>
        to-dark
      </button>
      <button type="button" onClick={() => setMode('light')}>
        to-light
      </button>
    </div>
  );
}

function editorRoot(): HTMLElement | null {
  return document.querySelector('.cm-editor');
}

function editorContent(): HTMLElement | null {
  return document.querySelector('.cm-content');
}

describe('CodeEditor 双主题热切换', () => {
  it('切换 Light → Dark 不重建视图，未保存草稿与撤销栈完整保留', async () => {
    const viewRef: { current: EditorView | null } = { current: null };
    const onChange = vi.fn();
    render(
      <ThemeModeProvider>
        <ThemeSwitch />
        <CodeEditorImpl
          documentKey="ws-A:a.ts:1"
          value="const a = 1;"
          language="typescript"
          onChange={onChange}
          onReady={view => {
            viewRef.current = view;
          }}
        />
      </ThemeModeProvider>
    );

    await waitFor(() => expect(viewRef.current).not.toBeNull());
    const view = viewRef.current!;
    const contentBefore = editorContent();
    const rootBefore = editorRoot();
    expect(contentBefore).not.toBeNull();
    expect(view.state.facet(EditorView.darkTheme)).toBe(false);

    // 制造“未保存草稿”：只存在于编辑器内部，外部 value 仍是旧值。
    act(() => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: '\nconst b = 2;' } });
    });
    expect(onChange).toHaveBeenLastCalledWith('const a = 1;\nconst b = 2;');
    const draft = view.state.doc.toString();
    const selectionBefore = view.state.selection.main.head;

    await act(async () => {
      fireEvent.click(screen.getByText('to-dark'));
    });

    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-wb-theme')).toBe('dark')
    );

    // ① 同一个 EditorView 实例，同一批 DOM 节点：没有重建。
    expect(viewRef.current).toBe(view);
    expect(editorContent()).toBe(contentBefore);
    expect(editorRoot()).toBe(rootBefore);
    // ② 草稿原样保留。
    expect(view.state.doc.toString()).toBe(draft);
    // ③ 深色主题真实生效（`dark: true` 会置位 darkTheme 分面，驱动 CodeMirror 内置深色基座）。
    expect(view.state.facet(EditorView.darkTheme)).toBe(true);
    // ④ 选区没有丢：光标位置与切换前完全一致。
    expect(view.state.selection.main.head).toBe(selectionBefore);

    // ⑤ 撤销栈仍然可用：撤销后回到切换前的初始内容。
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe('const a = 1;');
  });

  it('Dark → Light 同样只重配主题，且切回后移除 cm-dark', async () => {
    window.localStorage.setItem('wb.ui.themeMode', 'dark');
    const viewRef: { current: EditorView | null } = { current: null };
    render(
      <ThemeModeProvider>
        <ThemeSwitch />
        <CodeEditorImpl
          value="let x = 1;"
          language="typescript"
          onReady={view => {
            viewRef.current = view;
          }}
        />
      </ThemeModeProvider>
    );

    await waitFor(() => expect(viewRef.current).not.toBeNull());
    const view = viewRef.current!;
    const contentBefore = editorContent();
    expect(view.state.facet(EditorView.darkTheme)).toBe(true);

    act(() => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: '\nlet y = 2;' } });
    });

    await act(async () => {
      fireEvent.click(screen.getByText('to-light'));
    });

    await waitFor(() => expect(screen.getByTestId('resolved-mode')).toHaveTextContent('light'));
    expect(viewRef.current).toBe(view);
    expect(editorContent()).toBe(contentBefore);
    expect(view.state.doc.toString()).toBe('let x = 1;\nlet y = 2;');
    expect(view.state.facet(EditorView.darkTheme)).toBe(false);
  });
});

describe('CodeDiffViewer 双主题热切换', () => {
  it('并排模式切换主题不重建 MergeView，两侧文本原样保留', async () => {
    const viewRef: { current: EditorView | null } = { current: null };
    const { container } = render(
      <ThemeModeProvider>
        <ThemeSwitch />
        <CodeDiffViewerImpl
          mode="side-by-side"
          original={'line1\nline2'}
          modified={'line1\nline2 changed'}
          language="typescript"
          onReady={view => {
            viewRef.current = view;
          }}
        />
      </ThemeModeProvider>
    );

    await waitFor(() => expect(viewRef.current).not.toBeNull());
    const mergeDom = container.querySelector('.cm-mergeView');
    expect(mergeDom).not.toBeNull();
    const editorsBefore = Array.from(document.querySelectorAll('.cm-editor'));
    expect(editorsBefore.length).toBeGreaterThanOrEqual(2);
    expect(viewRef.current?.state.facet(EditorView.darkTheme)).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByText('to-dark'));
    });

    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-wb-theme')).toBe('dark')
    );

    // MergeView 容器与两侧编辑器节点都没有被重建。
    expect(container.querySelector('.cm-mergeView')).toBe(mergeDom);
    const editorsAfter = Array.from(document.querySelectorAll('.cm-editor'));
    expect(editorsAfter.slice(0, 2)).toEqual(editorsBefore.slice(0, 2));
    expect(viewRef.current?.state.facet(EditorView.darkTheme)).toBe(true);
    expect(viewRef.current?.state.doc.toString()).toBe('line1\nline2');
  });
});
