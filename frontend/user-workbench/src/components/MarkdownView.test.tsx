import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MarkdownView from './MarkdownView';
import { hasUnclosedFenceSyntax, isTrailingInsideContainer } from './markdown/fences';
import { classifyImageSource, classifyLink } from './markdown/security';
import { resolveHighlightLanguage } from './markdown/highlight';
import { refractor } from 'refractor/core';
import theme, { syntaxTokens } from '../theme/googleTheme';
import { setModuleLocale } from '../i18n';

const ORIGINAL_CLIPBOARD = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function mockClipboard(writeText?: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText ? { writeText } : undefined
  });
}

function renderMarkdown(text: string, props: Record<string, unknown> = {}) {
  return render(<MarkdownView text={text} {...props} />);
}

async function openCodeBlock() {
  await waitFor(() => expect(screen.getByTestId('markdown-code-block')).toBeInTheDocument());
  return screen.getByTestId('markdown-code-block');
}

describe('MarkdownView 既有能力兼容', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => {
    if (ORIGINAL_CLIPBOARD) Object.defineProperty(navigator, 'clipboard', ORIGINAL_CLIPBOARD);
    else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    vi.restoreAllMocks();
  });

  it('安全渲染标题、列表、加粗、行内代码与围栏代码块', async () => {
    const sample = [
      '## 分析结论',
      '',
      '已定位 **`index.html`** 中的问题：',
      '- 缺少音效合成函数',
      '- 需要 `localStorage` 持久化',
      '',
      '```js',
      'const count = 1;',
      '```'
    ].join('\n');

    const { container } = renderMarkdown(sample);
    expect(screen.getByText('分析结论')).toBeInTheDocument();
    expect(screen.getByText('index.html')).toBeInTheDocument();
    expect(screen.getByText('localStorage')).toBeInTheDocument();
    await openCodeBlock();
    expect(container.querySelector('code.wb-md-code')?.textContent).toBe('const count = 1;');
    // 高亮后单行被拆成多个 token，文本仍必须完整且可复制。
    expect(container.querySelectorAll('code.wb-md-code span').length).toBeGreaterThan(0);
  });

  it('高亮后的 <code> 文本与复制写入内容完全一致', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    const { container } = renderMarkdown('```ts\nconst answer: number = 42;\n```');
    const block = await openCodeBlock();
    const raw = container.querySelector('code.wb-md-code')?.textContent ?? '';
    expect(raw).toBe('const answer: number = 42;');

    fireEvent.click(within(block).getByTestId('markdown-copy-code'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(raw));
    await waitFor(() =>
      expect(within(block).getByTestId('markdown-copy-code')).toHaveTextContent('已复制')
    );
  });

  it('GFM 表格与任务列表正常渲染，复选框为禁用态', () => {
    const sample = [
      '| 检查项 | 结果 |',
      '| --- | --- |',
      '| `index.html` | **空文件** |',
      '',
      '- [x] 已完成',
      '- [ ] 待处理'
    ].join('\n');

    const { container } = renderMarkdown(sample);
    expect(container.querySelector('table')).not.toBeNull();
    expect(screen.getByText('检查项')).toBeInTheDocument();
    expect(screen.getByText('空文件')).toBeInTheDocument();
    const checkboxes = container.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);
    checkboxes.forEach(box => expect(box).toBeDisabled());
    expect(checkboxes[0]).toBeChecked();
  });

  it('null / 空串 / 纯空白一律不渲染任何内容', () => {
    for (const value of [null, undefined, '', '   ', '\n\t  \n']) {
      const { container, unmount } = render(<MarkdownView text={value as string} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('未闭合围栏与未知语言均保留复制按钮', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    const block = await (async () => {
      renderMarkdown('```unknown-lang-xyz\nplain<>&"\n```');
      return openCodeBlock();
    })();
    expect(block).toHaveAttribute('data-plain', 'true');
    expect(within(block).getByTestId('markdown-copy-code')).toBeInTheDocument();
    fireEvent.click(within(block).getByTestId('markdown-copy-code'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('plain<>&"'));
  });
});

describe('MarkdownView 复制按钮生命周期', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => {
    if (ORIGINAL_CLIPBOARD) Object.defineProperty(navigator, 'clipboard', ORIGINAL_CLIPBOARD);
    else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    vi.restoreAllMocks();
  });

  it('剪贴板 writeText reject 时展示失败反馈且不抛未捕获异常', async () => {
    mockClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    renderMarkdown('```js\nconst a = 1;\n```');
    const block = await openCodeBlock();
    fireEvent.click(within(block).getByTestId('markdown-copy-code'));
    await waitFor(() =>
      expect(within(block).getByTestId('markdown-copy-code')).toHaveTextContent('复制失败')
    );
  });

  it('剪贴板 API 缺失时展示失败反馈而不是静默成功', async () => {
    mockClipboard(undefined);
    renderMarkdown('```js\nconst a = 1;\n```');
    const block = await openCodeBlock();
    fireEvent.click(within(block).getByTestId('markdown-copy-code'));
    await waitFor(() =>
      expect(within(block).getByTestId('markdown-copy-code')).toHaveTextContent('复制失败')
    );
  });

  it('代码正文变化时旧“已复制”反馈立即复位', async () => {
    mockClipboard(vi.fn().mockResolvedValue(undefined));
    const { rerender } = renderMarkdown('```js\nconst a = 1;\n```');
    const block = await openCodeBlock();
    fireEvent.click(within(block).getByTestId('markdown-copy-code'));
    await waitFor(() =>
      expect(within(block).getByTestId('markdown-copy-code')).toHaveTextContent('已复制')
    );

    rerender(<MarkdownView text={'```js\nconst a = 2;\n```'} />);
    await waitFor(() =>
      expect(screen.getByTestId('markdown-copy-code')).toHaveTextContent('复制代码')
    );
  });

  it('卸载时清理反馈计时器，不留下定时任务', async () => {
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    mockClipboard(vi.fn().mockResolvedValue(undefined));
    const { unmount } = renderMarkdown('```js\nconst a = 1;\n```');
    const block = await openCodeBlock();
    fireEvent.click(within(block).getByTestId('markdown-copy-code'));
    await waitFor(() =>
      expect(within(block).getByTestId('markdown-copy-code')).toHaveTextContent('已复制')
    );

    unmount();
    expect(clearSpy).toHaveBeenCalled();
  });

  it('在途复制期间切换代码正文或卸载，旧剪贴板 Promise 晚到不会污染新状态或残留定时器', async () => {
    let resolveCopy!: () => void;
    mockClipboard(
      vi.fn(
        () =>
          new Promise<void>(resolve => {
            resolveCopy = resolve;
          })
      )
    );
    const { rerender, unmount } = renderMarkdown('```js\nconst a = 1;\n```');
    const block = await openCodeBlock();
    fireEvent.click(within(block).getByTestId('markdown-copy-code'));

    // 复制未返回时切到另一段代码：旧 Promise 晚到不得把新块标成“已复制”。
    rerender(<MarkdownView text={'```js\nconst b = 2;\n```'} />);
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    await act(async () => {
      resolveCopy();
      await Promise.resolve();
    });
    expect(screen.getByTestId('markdown-copy-code')).toHaveTextContent('复制代码');
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    // 卸载场景同理：在途复制晚到不调度孤儿定时器。
    let resolveUnmountCopy!: () => void;
    mockClipboard(
      vi.fn(
        () =>
          new Promise<void>(resolve => {
            resolveUnmountCopy = resolve;
          })
      )
    );
    fireEvent.click(screen.getByTestId('markdown-copy-code'));
    unmount();
    await act(async () => {
      resolveUnmountCopy();
      await Promise.resolve();
    });
    expect(setTimeoutSpy).not.toHaveBeenCalled();
  });
});

describe('MarkdownView B1 不可信内容安全', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => vi.restoreAllMocks());

  it('原始 HTML 一律按转义文本处理，不生成危险元素', () => {
    const sample = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<iframe src="https://evil.example/frame"></iframe>',
      '<svg onload=alert(1)></svg>'
    ].join('\n\n');
    const { container } = renderMarkdown(sample);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('危险协议链接退化为不可点击纯文本，不输出危险 href', () => {
    const sample = [
      '[a](javascript:alert(1))',
      '[b](  JaVaScRiPt:alert(1))',
      '[c](data:text/html,<script>alert(1)</script>)',
      '[d](vbscript:msgbox(1))',
      '[e](//evil.example/a)',
      '[f](file:///etc/passwd)'
    ].join('\n\n');
    const { container } = renderMarkdown(sample);

    const links = [...container.querySelectorAll('a')];
    expect(links).toHaveLength(0);
    expect(container.querySelectorAll('.wb-md-blocked-link')).toHaveLength(6);
    // 控制字符混淆由纯函数层直接覆盖（markdown 链接语法本身通常不接受制表符）。
    expect(classifyLink('java\tscript:alert(1)')).toBeNull();
    expect(classifyLink(' \n javascript:alert(1)')).toBeNull();
    expect(classifyLink('\u0000https://example.com/x')?.kind).toBe('external');
    expect(classifyLink('http:foo')).toBeNull();
    expect(classifyLink('https://')).toBeNull();
    expect(classifyLink('https:///example.com/path')).toBeNull();
    expect(classifyLink('https://\\example.com/path')).toBeNull();
    expect(classifyLink('mailto:')).toBeNull();
    expect(classifyImageSource('http:foo')).toBeNull();
    expect(classifyImageSource('https://')).toBeNull();
    expect(classifyImageSource('https:///example.com/path')).toBeNull();
    expect(classifyImageSource('https://\\example.com/path')).toBeNull();
    expect(resolveHighlightLanguage('htm')).toBe('markup');
    expect(resolveHighlightLanguage('clike')).toBeNull();
    expect(container.querySelector('[href^="javascript"]')).toBeNull();
    expect(container.querySelector('[href^="data:"]')).toBeNull();
    expect(container.querySelector('[href^="vbscript"]')).toBeNull();
    // 纯文本仍保留原链接文字，便于用户识别而非静默吞掉。
    expect(container.textContent).toContain('a');
  });

  it('合法外链带 noopener noreferrer 与新标签页，站内路由保持当前页', () => {
    const { container } = renderMarkdown(
      ['[ok](https://example.com/a)', '[mail](mailto:a@example.com)', '[内部](#/runs/1)'].join(
        '\n\n'
      )
    );
    const external = container.querySelector('a[href="https://example.com/a"]');
    expect(external).toHaveAttribute('target', '_blank');
    expect(external).toHaveAttribute('rel', 'noopener noreferrer');

    const mail = container.querySelector('a[href="mailto:a@example.com"]');
    expect(mail).toHaveAttribute('rel', 'noopener noreferrer');

    const internal = container.querySelector('a[href="#/runs/1"]');
    expect(internal).not.toBeNull();
    expect(internal).not.toHaveAttribute('target');
  });

  it('缺少显式主机的畸形 HTTP 地址在链接与图片占位中均无可点击入口', () => {
    const sample = [
      '[畸形链接](https:///example.com/path)',
      '',
      '![畸形图片](https:///example.com/path)',
      '',
      '[反斜杠链接](https://\\example.com/path)',
      '',
      '![反斜杠图片](https://\\example.com/path)'
    ].join('\n');
    const { container } = renderMarkdown(sample);

    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.querySelectorAll('.wb-md-blocked-link')).toHaveLength(2);
    const placeholders = screen.getAllByTestId('markdown-image-blocked');
    expect(placeholders).toHaveLength(2);
    placeholders.forEach(item => {
      expect(within(item).queryByText('在新标签页打开图片')).not.toBeInTheDocument();
    });
  });
});

describe('MarkdownView 零外域图片请求与合法嵌套', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => vi.restoreAllMocks());

  it('远程/ data: / 嵌套图片都不渲染 <img>，仅提供显式外链', () => {
    const sample = [
      '![tracker](https://evil.example/pixel.png)',
      '',
      '![inline](data:image/png;base64,AAAA)',
      '',
      '[![nested](https://evil.example/nested.png)](https://example.com)'
    ].join('\n');
    const { container } = renderMarkdown(sample);

    // 零外域静默请求的硬指标：DOM 中不存在任何 <img>。
    expect(container.querySelectorAll('img')).toHaveLength(0);
    const placeholders = screen.getAllByTestId('markdown-image-blocked');
    expect(placeholders).toHaveLength(3);

    const tracker = placeholders[0];
    expect(within(tracker).getByText(/tracker/)).toBeInTheDocument();
    expect(within(tracker).getByText('在新标签页打开图片')).toHaveAttribute(
      'href',
      'https://evil.example/pixel.png'
    );
    expect(within(tracker).getByText('在新标签页打开图片')).toHaveAttribute(
      'rel',
      'noopener noreferrer'
    );

    const inline = placeholders[1];
    expect(within(inline).queryByText('在新标签页打开图片')).not.toBeInTheDocument();

    // 总锚点数 2：外层嵌套链接 + tracker 占位块的显式外链；不存在任何 <a> 嵌套 <a>。
    const nestedPlaceholder = placeholders[2];
    expect(container.querySelectorAll('a a')).toHaveLength(0);
    expect(nestedPlaceholder.querySelector('a')).toBeNull();
    expect(container.querySelectorAll('a')).toHaveLength(2);
  });

  it('未知语言代码块与图片混排时不触发任何远程语法/图片请求', async () => {
    const sample = [
      '![t](https://evil.example/p.png)',
      '',
      '```unknown-lang-xyz',
      'const x = 1;',
      '```'
    ].join('\n');
    const { container } = renderMarkdown(sample);
    await openCodeBlock();
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'true');
  });
});

describe('CommonMark 未闭合围栏判定（纯函数）', () => {
  it('识别标准三反引号、空围栏与已闭合块', () => {
    expect(hasUnclosedFenceSyntax('```js\nconst a = 1;\n', 'const a = 1;\n')).toBe(true);
    expect(hasUnclosedFenceSyntax('```js\nconst a = 1;\n```', 'const a = 1;\n')).toBe(false);
    expect(hasUnclosedFenceSyntax('```js\n\n```', '')).toBe(false);
  });

  it('四反引号与波浪号内嵌三反引号、4 空格伪闭合行均保持未闭合', () => {
    expect(hasUnclosedFenceSyntax('````js\n```\ncode\n```', '```\ncode\n```\n')).toBe(true);
    expect(hasUnclosedFenceSyntax('~~~md\n```js\ncode\n```', '```js\ncode\n```\n')).toBe(true);
    expect(hasUnclosedFenceSyntax('```js\nconst a = 1;\n    ```', 'const a = 1;\n    ```\n')).toBe(
      true
    );
  });

  it('4 空格缩进代码块与 info string 含反引号不误判未闭合', () => {
    expect(hasUnclosedFenceSyntax('    ```js\n    const a = 1;', '```js\nconst a = 1;\n')).toBe(
      false
    );
    expect(hasUnclosedFenceSyntax('```js`bad\ncode', 'code\n')).toBe(false);
  });

  it('尾部容器边界纯函数区分同一引用块续行与退出容器', () => {
    // 同一单层引用块内正在流出的空引用行：仍在原容器内。
    expect(isTrailingInsideContainer('> ', 1, 0, 'blockquote')).toBe(true);
    expect(isTrailingInsideContainer('>', 1, 0, 'blockquote')).toBe(true);
    // 引用块后出现空行或新建空引用块：已退出原容器。
    expect(isTrailingInsideContainer('\n\n>', 1, 0, 'blockquote')).toBe(false);
    expect(isTrailingInsideContainer('\n\n', 1, 0, 'blockquote')).toBe(false);
    // 嵌套引用块（深度 2）退回外层单 `>`：已退出内层容器。
    expect(isTrailingInsideContainer('\n> ', 2, 0, 'blockquote')).toBe(false);
    // 列表项内无引用块时出现新 `>`：已退出列表容器。
    expect(isTrailingInsideContainer('>', 0, 1, 'li')).toBe(false);
    // 引用块内嵌套列表项的裸 `> `（无缩进）：已退回外层引用块；带缩进 `>   ` 仍在列表内。
    expect(isTrailingInsideContainer('> ', 1, 1, 'li')).toBe(false);
    expect(isTrailingInsideContainer('>   ', 1, 1, 'li')).toBe(true);
  });
});

describe('MarkdownView 流式围栏集成', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => vi.restoreAllMocks());

  it('streaming=true 时末尾未闭合块纯文本，闭合后立即同步高亮', async () => {
    const partial = ['```js', 'const streaming = true;'].join('\n');
    const { rerender, container } = renderMarkdown(partial, { streaming: true });
    await openCodeBlock();
    expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'true');
    expect(container.querySelector('.wb-tok-keyword')).toBeNull();

    rerender(<MarkdownView text={`${partial}\n\`\`\``} streaming />);
    await waitFor(() =>
      expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'false')
    );
    expect(container.querySelector('.wb-tok-keyword')).not.toBeNull();
  });

  it('streaming 转 false 后未闭合块也同步高亮', async () => {
    const partial = ['```js', 'const streaming = false;'].join('\n');
    const { rerender } = renderMarkdown(partial, { streaming: true });
    await openCodeBlock();
    expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'true');

    rerender(<MarkdownView text={partial} streaming={false} />);
    await waitFor(() =>
      expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'false')
    );
  });

  it('仅末尾未闭合块退化，前面已闭合块仍正常高亮', async () => {
    const sample = ['```js', 'const closed = true;', '```', '', '```js', 'const open = true;'].join(
      '\n'
    );
    renderMarkdown(sample, { streaming: true });
    const blocks = await screen.findAllByTestId('markdown-code-block');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toHaveAttribute('data-plain', 'false');
    expect(blocks[1]).toHaveAttribute('data-plain', 'true');
  });

  it('四反引号内嵌三反引号时仍保持纯文本，真正闭合后才高亮', async () => {
    const sample = ['````js', '```', 'const x = 1;', '```'].join('\n');
    const { rerender } = renderMarkdown(sample, { streaming: true });
    await openCodeBlock();
    expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'true');

    rerender(<MarkdownView text={`${sample}\n\`\`\`\``} streaming />);
    await waitFor(() =>
      expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'false')
    );
  });

  it('波浪号围栏内嵌三反引号时保持纯文本', async () => {
    const sample = ['~~~js', '```', 'const x = 1;', '```'].join('\n');
    renderMarkdown(sample, { streaming: true });
    await openCodeBlock();
    expect(screen.getByTestId('markdown-code-block')).toHaveAttribute('data-plain', 'true');
  });

  it('引用块内“前方已闭合 + 末尾未闭合 → 补齐闭合”：期间仅末块纯文本且前方块持续高亮', async () => {
    const highlightSpy = vi.spyOn(refractor, 'highlight');
    const partial = [
      '> ```js',
      '> const closedInQuote = 1;',
      '> ```',
      '>',
      '> ~~~js',
      '> const openInQuote = 2;'
    ].join('\n');
    const { rerender } = renderMarkdown(partial, { streaming: true });

    let blocks = await screen.findAllByTestId('markdown-code-block');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toHaveAttribute('data-plain', 'false');
    expect(blocks[0].querySelector('.wb-tok-keyword')).not.toBeNull();
    expect(blocks[1]).toHaveAttribute('data-plain', 'true');
    expect(blocks[1].querySelector('.wb-tok-keyword')).toBeNull();
    // 末块在未闭合期间绝不能进入 refractor.highlight。
    expect(highlightSpy).toHaveBeenCalledTimes(1);

    rerender(<MarkdownView text={`${partial}\n> ~~~`} streaming />);
    await waitFor(() => {
      blocks = screen.getAllByTestId('markdown-code-block');
      expect(blocks[1]).toHaveAttribute('data-plain', 'false');
    });
    expect(blocks[0]).toHaveAttribute('data-plain', 'false');
    expect(blocks[1].querySelector('.wb-tok-keyword')).not.toBeNull();
  });

  it('列表项内“前方已闭合 + 末尾未闭合 → 补齐闭合”：期间仅末块纯文本且前方块持续高亮', async () => {
    const highlightSpy = vi.spyOn(refractor, 'highlight');
    const partial = [
      '- 第一步：',
      '',
      '  ```js',
      '  const closedInList = 1;',
      '  ```',
      '',
      '- 第二步：',
      '',
      '  ```js',
      '  const openInList = 2;'
    ].join('\n');
    const { rerender } = renderMarkdown(partial, { streaming: true });

    let blocks = await screen.findAllByTestId('markdown-code-block');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toHaveAttribute('data-plain', 'false');
    expect(blocks[0].querySelector('.wb-tok-keyword')).not.toBeNull();
    expect(blocks[1]).toHaveAttribute('data-plain', 'true');
    expect(blocks[1].querySelector('.wb-tok-keyword')).toBeNull();
    expect(highlightSpy).toHaveBeenCalledTimes(1);

    rerender(<MarkdownView text={`${partial}\n  \`\`\``} streaming />);
    await waitFor(() => {
      blocks = screen.getAllByTestId('markdown-code-block');
      expect(blocks[1]).toHaveAttribute('data-plain', 'false');
    });
    expect(blocks[0]).toHaveAttribute('data-plain', 'false');
    expect(blocks[1].querySelector('.wb-tok-keyword')).not.toBeNull();
  });

  it('列表代码块后顶格新起独立空引用块（>）：已退出容器，前面列表代码块恢复高亮', async () => {
    const highlightSpy = vi.spyOn(refractor, 'highlight');
    const sample = ['- ~~~js', '  const n = 1;', '', '>'].join('\n');
    const { container } = renderMarkdown(sample, { streaming: true });

    const block = await openCodeBlock();
    expect(block).toHaveAttribute('data-plain', 'false');
    expect(container.querySelector('.wb-tok-keyword')).not.toBeNull();
    expect(highlightSpy).toHaveBeenCalledTimes(1);
  });

  it('区分同一引用块内仍在流入的空引用行（保持纯文本）与新建独立空引用块（恢复高亮）', async () => {
    const highlightSpy = vi.spyOn(refractor, 'highlight');
    const sameQuoteTrailing = ['> ~~~js', '> const a = 1;', '> '].join('\n');
    const { rerender, container } = renderMarkdown(sameQuoteTrailing, { streaming: true });

    let block = await openCodeBlock();
    expect(block).toHaveAttribute('data-plain', 'true');
    expect(highlightSpy).not.toHaveBeenCalled();

    // 空行后新起的 `>` 已退出原引用块：原代码块恢复高亮。
    const exitedToNewQuote = ['> ~~~js', '> const a = 1;', '', '>'].join('\n');
    rerender(<MarkdownView text={exitedToNewQuote} streaming />);
    await waitFor(() => {
      block = screen.getByTestId('markdown-code-block');
      expect(block).toHaveAttribute('data-plain', 'false');
    });
    expect(container.querySelector('.wb-tok-keyword')).not.toBeNull();
  });

  it('退出嵌套引用块回外层或列表新起空列表项时，前面未闭合历史块均恢复高亮', async () => {
    const exitedNestedQuote = ['> > ~~~js', '> > const a = 1;', '> '].join('\n');
    const { rerender, container } = renderMarkdown(exitedNestedQuote, { streaming: true });
    let block = await openCodeBlock();
    expect(block).toHaveAttribute('data-plain', 'false');
    expect(container.querySelector('.wb-tok-keyword')).not.toBeNull();

    const exitedToNewListItem = ['- ~~~js', '  const n = 1;', '- '].join('\n');
    rerender(<MarkdownView text={exitedToNewListItem} streaming />);
    await waitFor(() => {
      block = screen.getByTestId('markdown-code-block');
      expect(block).toHaveAttribute('data-plain', 'false');
    });
    expect(container.querySelector('.wb-tok-keyword')).not.toBeNull();
  });
});

describe('MarkdownView 超长、白名单准入与高亮异常退化', () => {
  beforeEach(() => setModuleLocale('zh-CN'));
  afterEach(() => {
    if (ORIGINAL_CLIPBOARD) Object.defineProperty(navigator, 'clipboard', ORIGINAL_CLIPBOARD);
    else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    vi.restoreAllMocks();
  });

  it('已传递注册但不在公开白名单的 clike 不调用 highlight，保留原文与复制按钮', async () => {
    // 确认 clike 确实由 javascript/java 传递注册到了 refractor 注册表中，用于验证准入层独立拦截。
    expect(refractor.registered('clike')).toBe(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    const spy = vi.spyOn(refractor, 'highlight');

    renderMarkdown('```clike\nint main() { return 0; }\n```');
    const block = await openCodeBlock();

    expect(spy).not.toHaveBeenCalled();
    expect(block).toHaveAttribute('data-plain', 'true');
    expect(block.querySelector('code.wb-md-code')?.textContent).toBe('int main() { return 0; }');
    expect(within(block).getByText('该语言未启用本地高亮，已按纯文本展示。')).toBeInTheDocument();

    fireEvent.click(within(block).getByTestId('markdown-copy-code'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('int main() { return 0; }'));
  });

  it('超过 20,000 字符的代码块跳过 refractor.highlight 并保留复制', async () => {
    const spy = vi.spyOn(refractor, 'highlight');
    const longCode = 'const value = 1;\n'.repeat(1200);
    renderMarkdown(`\`\`\`js\n${longCode}\n\`\`\``);
    const block = await openCodeBlock();

    expect(spy).not.toHaveBeenCalled();
    expect(block).toHaveAttribute('data-plain', 'true');
    expect(within(block).getByTestId('markdown-copy-code')).toBeInTheDocument();
    expect(within(block).getByText('代码过长，已切换纯文本')).toBeInTheDocument();
  });

  it('超过 500 行的代码块同样直接退化（不调用高亮）', async () => {
    const spy = vi.spyOn(refractor, 'highlight');
    const manyLines = Array.from({ length: 501 }, (_, index) => `line ${index}`).join('\n');
    renderMarkdown(`\`\`\`js\n${manyLines}\n\`\`\``);
    const block = await openCodeBlock();

    expect(spy).not.toHaveBeenCalled();
    expect(block).toHaveAttribute('data-plain', 'true');
    expect(within(block).getByTestId('markdown-copy-code')).toBeInTheDocument();
  });

  it('refractor 抛错时安全退化纯文本并保留复制按钮', async () => {
    vi.spyOn(refractor, 'highlight').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    renderMarkdown('```js\nconst broken = true;\n```');
    const block = await openCodeBlock();

    expect(block).toHaveAttribute('data-plain', 'true');
    expect(within(block).getByTestId('markdown-copy-code')).toBeInTheDocument();
    expect(within(block).getByText('该语言未启用本地高亮，已按纯文本展示。')).toBeInTheDocument();
    expect(block.textContent).toContain('const broken = true;');
  });

  it('未声明语言的纯文本代码块不误显“该语言未启用本地高亮”提示', async () => {
    renderMarkdown('```\nplain output\n```');
    const block = await openCodeBlock();

    expect(block).toHaveAttribute('data-plain', 'true');
    expect(within(block).getByTestId('markdown-copy-code')).toBeInTheDocument();
    expect(
      within(block).queryByText('该语言未启用本地高亮，已按纯文本展示。')
    ).not.toBeInTheDocument();
  });
});

describe('语法高亮主题令牌（Phase 3A 双主题预留）', () => {
  it('CSS 变量注入 :root，高亮类只消费 var(--wb-syn-*)', () => {
    const overrides = theme.components!.MuiCssBaseline!.styleOverrides as unknown as Record<
      string,
      Record<string, unknown>
    >;
    expect(overrides[':root']['--wb-syn-keyword']).toBe(syntaxTokens.keyword);
    expect(overrides[':root']['--wb-syn-comment']).toBe(syntaxTokens.comment);
    expect(overrides['.wb-tok-keyword']).toEqual({ color: 'var(--wb-syn-keyword)' });
    expect(overrides['.wb-tok-string']).toEqual({ color: 'var(--wb-syn-string)' });
  });
});
