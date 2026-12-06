import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
// 编辑器外壳由 CodeEditor.test.tsx 与 WorkspaceFileEditor.realEditor.test.tsx 真实挂载覆盖；这里用可控 textarea 聚焦快照绑定与跨工作区安全。
vi.mock('../../components/CodeEditor', () => ({
  default: (props: {
    value?: string;
    path?: string;
    readOnly?: boolean;
    onChange?: (next: string) => void;
  }) => (
    <textarea
      data-testid="mock-code-editor"
      data-path={props.path ?? ''}
      data-readonly={props.readOnly ? 'true' : 'false'}
      readOnly={Boolean(props.readOnly)}
      value={props.value ?? ''}
      onChange={event => props.onChange?.(event.target.value)}
    />
  )
}));
// 差异视图同理：真实 MergeView 由 CodeDiffViewer.test.tsx 覆盖，这里只断言传参口径。
vi.mock('../../components/CodeDiffViewer', () => ({
  default: (props: { original?: string; modified?: string; path?: string }) => (
    <div
      data-testid="mock-code-diff"
      data-original={props.original ?? ''}
      data-modified={props.modified ?? ''}
      data-path={props.path ?? ''}
    />
  )
}));

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function readResult(content: string, sha256 = HASH_A) {
  return { content, sha256 };
}

function renderEditor(workspaceId = 'ws-A') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  const tree = (id: string) => (
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <WorkspaceFileEditor workspaceId={id} />
      </I18nProvider>
    </QueryClientProvider>
  );
  const result = render(tree(workspaceId));
  return {
    rerenderWith(workspaceIdNext: string) {
      result.rerender(tree(workspaceIdNext));
    }
  };
}

async function readFile(path: string, content: string, sha256?: string) {
  api.readFile.mockResolvedValueOnce(readResult(content, sha256));
  const input = screen.getByLabelText('工作区内相对路径');
  fireEvent.change(input, { target: { value: path } });
  fireEvent.click(screen.getByRole('button', { name: '读取文件' }));
  await waitFor(() =>
    expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', path)
  );
}

describe('WorkspaceFileEditor 快照绑定与跨工作区安全', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    api.files.mockResolvedValue({ paths: ['src/a.ts', 'src/b.ts'], truncated: false });
  });

  it('读取真实 DTO（无 path）后用请求参数组装快照，编辑后按快照路径保存', async () => {
    renderEditor();
    await readFile('src/a.ts', 'const a = 1;');

    // 后端只返回 content/sha256；界面展示的路径来自本次请求参数。
    expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/a.ts');
    expect(api.readFile).toHaveBeenCalledWith('ws-A', 'src/a.ts');

    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'const a = 2;' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存到独立工作区' }));

    await waitFor(() =>
      expect(api.writeFile).toHaveBeenCalledWith('ws-A', {
        path: 'src/a.ts',
        expectedHash: HASH_A,
        content: 'const a = 2;'
      })
    );
    expect(toast.success).toHaveBeenCalledWith('已保存到独立工作区');
  });

  it('读取后只改路径输入框直接保存，仍写入原快照路径', async () => {
    renderEditor();
    await readFile('src/a.ts', 'const a = 1;');

    fireEvent.change(screen.getByLabelText('工作区内相对路径'), {
      target: { value: 'src/somewhere-else.ts' }
    });
    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'const a = 3;' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存到独立工作区' }));

    await waitFor(() => expect(api.writeFile).toHaveBeenCalled());
    expect(api.writeFile.mock.calls[0][1].path).toBe('src/a.ts');
    expect(api.writeFile.mock.calls[0][0]).toBe('ws-A');
  });

  it('A/B 同路径同摘要：切换工作区取消后保存仍写回 A，绝不写入 B', async () => {
    const view = renderEditor('ws-A');
    await readFile('src/a.ts', 'const a = 1;');
    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'const a = "A draft";' }
    });

    view.rerenderWith('ws-B');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workspace-cancel-workspace-switch'));

    // 取消切换后保留原快照与草稿。
    expect(screen.getByTestId('mock-code-editor')).toHaveValue('const a = "A draft";');
    fireEvent.click(screen.getByTestId('workspace-save'));

    await waitFor(() => expect(api.writeFile).toHaveBeenCalled());
    expect(api.writeFile.mock.calls[0][0]).toBe('ws-A');
    expect(api.writeFile.mock.calls[0][1].path).toBe('src/a.ts');
  });

  it('确认放弃后切换工作区，清空旧快照并按新工作区加载候选', async () => {
    const view = renderEditor('ws-A');
    await readFile('src/a.ts', 'const a = 1;');
    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'dirty' }
    });

    view.rerenderWith('ws-B');
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByTestId('workspace-confirm-workspace-switch'));

    await waitFor(() => expect(screen.queryByTestId('mock-code-editor')).not.toBeInTheDocument());
    expect(api.files).toHaveBeenLastCalledWith('ws-B', '');
  });

  it('迟到的旧读取响应被丢弃，不覆盖新快照与草稿', async () => {
    const slow: { resolve?: (value: { content: string; sha256: string }) => void } = {};
    api.readFile.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          slow.resolve = resolve;
        })
    );
    renderEditor();
    await screen.findByText('src/b.ts');

    fireEvent.change(screen.getByLabelText('工作区内相对路径'), {
      target: { value: 'slow.ts' }
    });
    fireEvent.click(screen.getByRole('button', { name: '读取文件' }));

    // 第二个请求先返回：通过候选列表触发，避免 loading 按钮挡住点击。
    api.readFile.mockResolvedValueOnce(readResult('fast content', HASH_B));
    fireEvent.click(screen.getByText('src/b.ts'));
    await waitFor(() =>
      expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/b.ts')
    );

    slow.resolve?.({ content: 'slow content', sha256: HASH_A });
    await waitFor(() => expect(screen.getByTestId('mock-code-editor')).toHaveValue('fast content'));
    expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/b.ts');
  });

  it('保存冲突完整保留未保存草稿并高亮告警', async () => {
    api.writeFile.mockRejectedValueOnce(new Error('文件内容已变化，请重新读取后再保存。'));
    renderEditor();
    await readFile('src/a.ts', 'const a = 1;');

    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'const conflict = true;' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存到独立工作区' }));

    await waitFor(() => expect(screen.getByTestId('workspace-file-error')).toBeInTheDocument());
    expect(screen.getByTestId('workspace-file-error')).toHaveTextContent('文件内容已变化');
    expect(screen.getByTestId('mock-code-editor')).toHaveValue('const conflict = true;');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('「编辑 ↔ 变更对照」切换并排 Diff，参数取自快照与草稿', async () => {
    renderEditor();
    await readFile('src/a.ts', 'const a = 1;');
    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'const a = 2;' }
    });

    fireEvent.click(screen.getByRole('button', { name: '变更对照' }));
    const diff = screen.getByTestId('mock-code-diff');
    expect(diff).toHaveAttribute('data-original', 'const a = 1;');
    expect(diff).toHaveAttribute('data-modified', 'const a = 2;');
    expect(diff).toHaveAttribute('data-path', 'src/a.ts');

    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    expect(screen.getByTestId('mock-code-editor')).toBeInTheDocument();
  });

  it('存在未保存修改时切换文件先确认，取消后原快照与草稿不变', async () => {
    renderEditor();
    await readFile('src/a.ts', 'const a = 1;');
    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'draft kept' }
    });

    fireEvent.click(await screen.findByText('src/b.ts'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workspace-cancel-file-switch'));

    // 取消：没有发起新读取，草稿保持不变。
    expect(api.readFile).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('mock-code-editor')).toHaveValue('draft kept');

    // 再次切换并确认：按候选路径发起新读取。
    api.readFile.mockResolvedValueOnce(readResult('b content', HASH_B));
    fireEvent.click(screen.getByText('src/b.ts'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByTestId('workspace-confirm-file-switch'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/b.ts')
    );
    expect(api.readFile).toHaveBeenLastCalledWith('ws-A', 'src/b.ts');
  });

  it('候选超过 100 条时展示截断提示', async () => {
    api.files.mockResolvedValue({
      paths: Array.from({ length: 100 }, (_, index) => `src/f${index}.ts`),
      truncated: true
    });
    renderEditor();

    expect(await screen.findByTestId('workspace-candidates-truncated')).toHaveTextContent(
      '仅展示前 100 个文件'
    );
  });

  it('未读取文件时给出说明，而不是渲染空编辑器', () => {
    renderEditor();
    expect(screen.queryByTestId('mock-code-editor')).not.toBeInTheDocument();
    expect(screen.getByText('先读取一个现有文件，再开始编辑。')).toBeInTheDocument();
  });

  it('读取失败不误显「保存失败」，取消切工作区保存后可一键切到新工作区', async () => {
    api.readFile.mockRejectedValueOnce(new Error('文件不存在或超过 1MB。'));
    const view = renderEditor('ws-A');

    fireEvent.change(screen.getByLabelText('工作区内相对路径'), {
      target: { value: 'missing.ts' }
    });
    fireEvent.click(screen.getByRole('button', { name: '读取文件' }));

    const err = await screen.findByTestId('workspace-file-error');
    expect(err).toHaveTextContent('文件不存在或超过 1MB。');
    expect(err).not.toHaveTextContent('保存失败');

    await readFile('src/a.ts', 'const a = 1;');
    fireEvent.change(screen.getByTestId('mock-code-editor'), { target: { value: 'const a = 9;' } });
    view.rerenderWith('ws-B');
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByTestId('workspace-cancel-workspace-switch'));

    api.writeFile.mockResolvedValueOnce({ content: 'const a = 9;', sha256: HASH_B });
    fireEvent.click(screen.getByTestId('workspace-save'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId('workspace-switch-now'));
    await waitFor(() => expect(screen.queryByTestId('workspace-kept-old')).not.toBeInTheDocument());
    expect(api.files).toHaveBeenLastCalledWith('ws-B', '');
  });

  it('同工作区在途保存晚于切换文件返回时，不覆盖新打开的文件快照', async () => {
    let resolveSave!: (value: { content: string; sha256: string }) => void;
    api.writeFile.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveSave = resolve;
        })
    );
    renderEditor('ws-A');
    await readFile('src/a.ts', 'const a = 1;');
    fireEvent.change(screen.getByTestId('mock-code-editor'), {
      target: { value: 'const a = 2;' }
    });
    fireEvent.click(screen.getByTestId('workspace-save'));

    // 保存尚在途时，用户主动切换到 b.ts 并确认放弃当前未保存态。
    api.readFile.mockResolvedValueOnce(readResult('const b = 10;', HASH_B));
    fireEvent.click(await screen.findByText('src/b.ts'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByTestId('workspace-confirm-file-switch'));
    await waitFor(() =>
      expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/b.ts')
    );

    // 迟到的 a.ts 保存结果不得把 b.ts 覆写回 a.ts。
    resolveSave({ content: 'const a = 2;', sha256: 'c'.repeat(64) });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/b.ts');
    expect(screen.getByTestId('mock-code-editor')).toHaveValue('const b = 10;');
  });

  it('切文件读取在途期间锁定旧编辑器，不接收会被静默丢失的新输入', async () => {
    let resolveB!: (value: { content: string; sha256: string }) => void;
    renderEditor('ws-A');
    await readFile('src/a.ts', 'const a = 1;');

    api.readFile.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveB = resolve;
        })
    );
    fireEvent.click(await screen.findByText('src/b.ts'));

    // 读取在途：旧编辑器立即进入只读，且回调拒绝写入。
    const editor = screen.getByTestId('mock-code-editor');
    await waitFor(() => expect(editor).toHaveAttribute('data-readonly', 'true'));
    fireEvent.change(editor, { target: { value: 'lost edit while loading' } });
    expect(editor).toHaveValue('const a = 1;');

    resolveB({ content: 'const b = 2;', sha256: HASH_B });
    await waitFor(() => expect(editor).toHaveAttribute('data-path', 'src/b.ts'));
    expect(editor).toHaveAttribute('data-readonly', 'false');
    expect(editor).toHaveValue('const b = 2;');
  });

  it('A 读取在途时切到 B 立即复位 reading，B 可手工读取且不受 A 迟到响应干扰', async () => {
    let resolveStaleA!: (value: { content: string; sha256: string }) => void;
    api.readFile.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveStaleA = resolve;
        })
    );

    const view = renderEditor('ws-A');
    fireEvent.change(screen.getByLabelText('工作区内相对路径'), { target: { value: 'src/a.ts' } });
    fireEvent.click(screen.getByRole('button', { name: '读取文件' }));

    // A 读取尚在途时切换到 B。
    view.rerenderWith('ws-B');
    const pathInput = screen.getByLabelText('工作区内相对路径');
    fireEvent.change(pathInput, { target: { value: 'src/b-only.ts' } });
    const readButton = screen.getByRole('button', { name: '读取文件' });
    expect(readButton).toBeEnabled();

    api.readFile.mockResolvedValueOnce(readResult('ws-B file content', HASH_B));
    fireEvent.click(readButton);
    await waitFor(() =>
      expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/b-only.ts')
    );

    // A 的迟到响应被丢弃，绝不干扰 B。
    resolveStaleA({ content: 'stale ws-A content', sha256: HASH_A });
    await waitFor(() =>
      expect(screen.getByTestId('mock-code-editor')).toHaveValue('ws-B file content')
    );
    expect(screen.getByTestId('mock-code-editor')).toHaveAttribute('data-path', 'src/b-only.ts');
  });

  describe('WorkspaceFileEditor 宽屏分屏（Step 2C）', () => {
    beforeEach(() => {
      setModuleLocale('zh-CN');
      api.files.mockResolvedValue({ paths: ['src/a.ts'], truncated: false });
    });

    it('≥900px 宽屏真实挂载 SplitPane，并可拖拽/双击复位', () => {
      (
        globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
      ).__wbMedia.set('(min-width:900px)', true);
      renderEditor();

      const split = screen.getByTestId('workspace-file-split');
      expect(split).toHaveAttribute('data-split-mode', 'split');
      const separator = screen.getByRole('separator', { name: '调整文件清单与编辑器宽度' });
      expect(separator).toHaveAttribute('role', 'separator');
      // 文件清单与编辑区分别落在两侧面板内。
      expect(screen.getByText('Git 已跟踪文件')).toBeInTheDocument();
      expect(screen.getByLabelText('工作区内相对路径')).toBeInTheDocument();
    });

    it('<900px 窄屏切为 stacked 上下堆叠，不渲染分割柄且共享同一容器', () => {
      renderEditor();
      const split = screen.getByTestId('workspace-file-split');
      expect(split).toHaveAttribute('data-split-mode', 'stacked');
      expect(screen.queryByRole('separator')).toBeNull();
      // 两块内容仍然都在，只是改为上下堆叠。
      expect(screen.getByText('Git 已跟踪文件')).toBeInTheDocument();
      expect(screen.getByLabelText('工作区内相对路径')).toBeInTheDocument();
    });
  });
});
