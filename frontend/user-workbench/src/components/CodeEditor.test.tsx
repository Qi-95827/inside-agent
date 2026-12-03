import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { undo } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import CodeEditor from './CodeEditor';
import CodeEditorImpl from './CodeEditorImpl';
import { setModuleLocale } from '../i18n';
import { I18nProvider } from '../i18n/I18nProvider';

function renderEditor(props: Partial<React.ComponentProps<typeof CodeEditor>> = {}) {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <CodeEditor value="const answer = 42;" path="src/answer.ts" {...props} />
    </I18nProvider>
  );
}

describe('CodeEditor 薄封装', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('真实挂载 CodeMirror：只读态禁止编辑并渲染行号与内容', async () => {
    renderEditor({ readOnly: true });

    expect(await screen.findByTestId('code-editor-surface')).toBeInTheDocument();
    expect(document.querySelector('.cm-editor')).not.toBeNull();
    expect(document.querySelector('.cm-gutters')).not.toBeNull();
    expect(document.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false');
    expect(screen.getByTestId('code-editor')).toHaveAttribute('data-readonly', 'true');
  });

  it('可编辑态允许输入，并通过受控事务回传 onChange', async () => {
    let view: EditorView | null = null;
    const onChange = vi.fn();
    render(
      <I18nProvider initialLocale="zh-CN">
        <CodeEditorImpl
          value="const a = 1;"
          language="javascript"
          onChange={onChange}
          onReady={next => {
            view = next;
          }}
        />
      </I18nProvider>
    );

    await waitFor(() => expect(view).not.toBeNull());
    expect(document.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('true');

    act(() => {
      view?.dispatch({ changes: { from: 0, to: 0, insert: '// 头部注释\n' } });
    });
    expect(onChange).toHaveBeenCalledWith('// 头部注释\nconst a = 1;');
  });

  it('按扩展名识别语言，未知扩展名与空路径安全回退纯文本', async () => {
    const { rerender } = renderEditor();
    expect(screen.getByTestId('code-editor')).toHaveAttribute('data-language', 'typescript');

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <CodeEditor value="x" path="package/archive.bin" />
      </I18nProvider>
    );
    expect(screen.getByTestId('code-editor')).toHaveAttribute('data-language', 'text');
    await screen.findByTestId('code-editor-surface');
    expect(document.querySelector('.cm-editor')).not.toBeNull();

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <CodeEditor value="x" />
      </I18nProvider>
    );
    expect(screen.getByTestId('code-editor')).toHaveAttribute('data-language', 'text');
  });

  it('显式 language 覆盖路径推断，未知显式值仍按路径回退', () => {
    const { rerender } = renderEditor({ language: 'python' });
    expect(screen.getByTestId('code-editor')).toHaveAttribute('data-language', 'python');

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <CodeEditor value="x" path="a.json" language="not-a-language" />
      </I18nProvider>
    );
    expect(screen.getByTestId('code-editor')).toHaveAttribute('data-language', 'json');
  });

  it('超过 300 KB 自动降级纯文本并给出轻量提示', async () => {
    const huge = 'a'.repeat(300 * 1024 + 64);
    renderEditor({ value: huge, path: 'src/huge.ts', readOnly: true });

    const wrapper = screen.getByTestId('code-editor');
    expect(wrapper).toHaveAttribute('data-plain', 'true');
    expect(screen.getByText('大文件已切换纯文本模式')).toBeInTheDocument();
    await screen.findByTestId('code-editor-surface');
    expect(document.querySelector('.cm-editor')).not.toBeNull();
  });

  it('小文件不触发纯文本降级', async () => {
    renderEditor({ value: 'const a = 1;' });
    expect(screen.getByTestId('code-editor')).toHaveAttribute('data-plain', 'false');
    await screen.findByTestId('code-editor-surface');
  });

  it('一键复制写入剪贴板并给出成功反馈', async () => {
    // user-event 会安装自己的 clipboard 桩，必须在 setup 之后再取间谍。
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    renderEditor({ value: 'const copied = true;', showCopy: true });

    await user.click(screen.getByTestId('code-editor-copy'));
    expect(writeText).toHaveBeenCalledWith('const copied = true;');
    await waitFor(() => expect(screen.getByTestId('code-editor-copy')).toHaveTextContent('已复制'));
  });

  it('documentKey 切换后重建独立撤销历史：同语言切文件撤销绝不回退到旧文件', async () => {
    const viewRef: { current: EditorView | null } = { current: null };
    const onChange = vi.fn();
    const { rerender } = render(
      <I18nProvider initialLocale="zh-CN">
        <CodeEditorImpl
          documentKey="ws-A:a.ts:1"
          value="const a = 1;"
          language="typescript"
          onChange={onChange}
          onReady={next => {
            viewRef.current = next;
          }}
        />
      </I18nProvider>
    );

    await waitFor(() => expect(viewRef.current).not.toBeNull());
    act(() => {
      viewRef.current?.dispatch({ changes: { from: 0, to: 12, insert: 'const a = 99;' } });
    });
    expect(onChange).toHaveBeenLastCalledWith('const a = 99;');

    // 切换到同扩展名文件 b.ts：documentKey 变化后重建 EditorView 与独立历史。
    onChange.mockClear();
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <CodeEditorImpl
          documentKey="ws-A:b.ts:2"
          value="const b = 2;"
          language="typescript"
          onChange={onChange}
          onReady={next => {
            viewRef.current = next;
          }}
        />
      </I18nProvider>
    );

    await waitFor(() => expect(viewRef.current?.state.sliceDoc()).toBe('const b = 2;'));
    act(() => {
      if (viewRef.current) undo(viewRef.current);
    });
    expect(viewRef.current?.state.sliceDoc()).toBe('const b = 2;');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('CRLF 文件单字符编辑后保留完整 \\r\\n 行尾，不改写全文为 LF', async () => {
    const viewRef: { current: EditorView | null } = { current: null };
    const onChange = vi.fn();
    render(
      <I18nProvider initialLocale="zh-CN">
        <CodeEditorImpl
          documentKey="ws-A:crlf.ts:1"
          value={'line1\r\nline2\r\nline3'}
          lineSeparator={'\r\n'}
          language="typescript"
          onChange={onChange}
          onReady={next => {
            viewRef.current = next;
          }}
        />
      </I18nProvider>
    );

    await waitFor(() => expect(viewRef.current).not.toBeNull());
    // 只把第一行末尾的 "1" 改成 "X"，其余行尾必须保持 \r\n。
    act(() => {
      viewRef.current?.dispatch({ changes: { from: 4, to: 5, insert: 'X' } });
    });
    expect(onChange).toHaveBeenCalledWith('lineX\r\nline2\r\nline3');
    expect(viewRef.current?.state.sliceDoc()).toBe('lineX\r\nline2\r\nline3');
  });
});
