import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CodeDiffViewer from './CodeDiffViewer';
import { setModuleLocale } from '../i18n';
import { I18nProvider } from '../i18n/I18nProvider';

const PATCH = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
-const oldValue = 1;
+const newValue = 2;
 export const keep = true;
`;

function renderPatch(props: Partial<React.ComponentProps<typeof CodeDiffViewer>> = {}) {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <CodeDiffViewer mode="patch" patch={PATCH} {...props} />
    </I18nProvider>
  );
}

describe('CodeDiffViewer 薄封装', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => vi.restoreAllMocks());

  it('统一补丁真实挂载并做行级语义高亮', async () => {
    renderPatch();

    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    expect(document.querySelector('.cm-gutters')).not.toBeNull();
    // 新增/删除/hunk/文件头四类行都必须命中语义样式。
    expect(document.querySelector('.wb-patch-add')).not.toBeNull();
    expect(document.querySelector('.wb-patch-del')).not.toBeNull();
    expect(document.querySelector('.wb-patch-hunk')).not.toBeNull();
    expect(document.querySelector('.wb-patch-file')).not.toBeNull();
    expect(document.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false');
  });

  it('空补丁展示 emptyText，不创建编辑器实例', () => {
    renderPatch({ patch: '', emptyText: '无差异' });

    expect(screen.getByTestId('code-diff-patch-empty')).toHaveTextContent('无差异');
    expect(document.querySelector('.cm-editor')).toBeNull();
    expect(screen.queryByTestId('code-diff-patch-copy')).not.toBeInTheDocument();
  });

  it('一键复制补丁原文并给出成功反馈', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    renderPatch();
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());

    await user.click(screen.getByTestId('code-diff-patch-copy'));
    expect(writeText).toHaveBeenCalledWith(PATCH);
    await waitFor(() =>
      expect(screen.getByTestId('code-diff-patch-copy')).toHaveTextContent('已复制')
    );
  });

  it('并排模式真实渲染 MergeView，两侧均只读', async () => {
    render(
      <I18nProvider initialLocale="zh-CN">
        <CodeDiffViewer
          mode="side-by-side"
          original={'const a = 1;\nexport default a;\n'}
          modified={'const a = 2;\nexport default a;\n'}
          path="src/a.ts"
        />
      </I18nProvider>
    );

    await waitFor(() => expect(screen.getByTestId('code-diff-surface')).toBeInTheDocument());
    expect(document.querySelector('.cm-mergeView')).not.toBeNull();
    const contents = document.querySelectorAll('.cm-content');
    expect(contents).toHaveLength(2);
    contents.forEach(content => expect(content.getAttribute('contenteditable')).toBe('false'));
  });

  it('任一侧缺失时安全退化为只读单栏预览', () => {
    render(
      <I18nProvider initialLocale="zh-CN">
        <CodeDiffViewer mode="side-by-side" original={'const a = 1;'} modified={undefined} />
      </I18nProvider>
    );

    expect(screen.getByTestId('code-diff-side-by-side')).toHaveAttribute('data-degraded', 'true');
    expect(screen.getByText('缺少一侧文本，已退化为只读单栏预览。')).toBeInTheDocument();
    expect(screen.getByText('const a = 1;')).toBeInTheDocument();
    expect(document.querySelector('.cm-mergeView')).toBeNull();
  });

  it('两侧内容相同时给出明确提示但仍正常渲染', async () => {
    render(
      <I18nProvider initialLocale="zh-CN">
        <CodeDiffViewer mode="side-by-side" original={'same'} modified={'same'} />
      </I18nProvider>
    );
    expect(screen.getByText(/两侧内容一致/)).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.cm-mergeView')).not.toBeNull());
  });
});
