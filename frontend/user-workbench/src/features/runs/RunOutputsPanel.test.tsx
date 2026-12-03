import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import RunOutputsPanel from './RunOutputsPanel';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';

const state = vi.hoisted(() => ({
  delivery: {
    data: null as unknown,
    isLoading: false
  }
}));
const api = vi.hoisted(() => ({ deliveryFile: vi.fn() }));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn()
}));

vi.mock('../../hooks/useRunExecution', () => ({
  useRunDelivery: () => state.delivery,
  useRunExecution: vi.fn(),
  useRunEvents: vi.fn(),
  useNodeDetail: vi.fn()
}));
vi.mock('../../api/runs', () => ({
  runsApi: api,
  reportUrl: () => '/api/report'
}));
vi.mock('../../components/ToastProvider', () => ({
  useToast: () => toast,
  ToastProvider: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('../../components/MarkdownView', () => ({ default: () => null }));
vi.mock('./RunIterationCard', () => ({ default: () => null }));
vi.mock('./TaskEntryRouteCard', () => ({ default: () => null }));

const detail = {
  run: { ID: 'run-1', STATUS: 'COMPLETED', RESULT: '完成' },
  task: { ID: 'task-1', TASK_STATUS: 'COMPLETED' },
  tools: [],
  nodes: []
};

function setFiles(files: Array<Record<string, unknown>>) {
  state.delivery = {
    data: { files, checks: [], nodes: [], unverified: [] },
    isLoading: false
  };
}

function renderPanel(runId = 'run-1') {
  const ui = (id: string) => (
    <I18nProvider initialLocale="zh-CN">
      <MemoryRouter>
        <RunOutputsPanel
          detail={detail}
          runId={id}
          workspaceId="ws-1"
          taskId="task-1"
          roundIndex={0}
          onIterateStarted={() => {}}
        />
      </MemoryRouter>
    </I18nProvider>
  );
  const result = render(ui(runId));
  return { ...result, rerenderRun: (nextRunId: string) => result.rerender(ui(nextRunId)) };
}

function file(path: string, sha256 = 'abc123') {
  return { path, sha256, size: 12, currentMatches: true };
}

describe('RunOutputsPanel 交付文件预览（M1 双失败路径）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    // jsdom 没有对象 URL API，这里补最小桩用于断言“是否触发下载”。
    Object.defineProperty(URL, 'createObjectURL', {
      value: vi.fn(() => 'blob:preview'),
      configurable: true,
      writable: true
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: vi.fn(),
      configurable: true,
      writable: true
    });
  });

  it('合法文件以只读高亮编辑器打开预览并允许复制', async () => {
    setFiles([file('src/App.tsx')]);
    api.deliveryFile.mockResolvedValue({
      currentMatches: true,
      content: 'export default function App() {}',
      sha256: 'abc123'
    });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: '预览' }));
    await waitFor(() => expect(screen.getByTestId('run-output-preview')).toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByTestId('run-output-preview-surface')).toBeInTheDocument()
    );
    expect(screen.getByTestId('run-output-preview')).toHaveAttribute('data-language', 'typescript');
    expect(screen.getByTestId('run-output-preview-copy')).toBeInTheDocument();
  });

  it('未知扩展名安全退化纯文本但仍可预览', async () => {
    setFiles([file('outputs/report.bin')]);
    api.deliveryFile.mockResolvedValue({
      currentMatches: true,
      content: 'binary-ish text',
      sha256: 'abc123'
    });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: '预览' }));
    await waitFor(() =>
      expect(screen.getByTestId('run-output-preview-surface')).toBeInTheDocument()
    );
    expect(screen.getByTestId('run-output-preview')).toHaveAttribute('data-language', 'text');
  });

  it('合法空文件正常打开预览并展示空文件提示', async () => {
    setFiles([file('out/empty.txt')]);
    api.deliveryFile.mockResolvedValue({ currentMatches: true, content: '', sha256: 'abc123' });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: '预览' }));
    await waitFor(() => expect(screen.getByTestId('run-output-preview')).toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByTestId('run-output-preview-surface')).toBeInTheDocument()
    );
    await waitFor(() => expect(screen.getByText('空文件')).toBeInTheDocument());
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('合法空文件允许下载空白正文', async () => {
    setFiles([file('out/empty.txt')]);
    api.deliveryFile.mockResolvedValue({ currentMatches: true, content: '', sha256: 'abc123' });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: '下载' }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
  });

  it('摘要变化拒绝预览与下载，不打开弹窗也不使用旧缓存', async () => {
    setFiles([file('src/App.tsx')]);
    api.deliveryFile.mockResolvedValue({
      currentMatches: false,
      content: null,
      sha256: 'stale',
      sha256Current: 'changed'
    });
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: '预览' }));
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('版本已变化'))
    );
    expect(screen.queryByTestId('run-output-preview')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '下载' }));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(2));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('内容未变但已撤权（403）拒绝预览与下载并清空旧预览', async () => {
    setFiles([file('src/App.tsx')]);
    api.deliveryFile.mockRejectedValue(new Error('403 无权访问该文件'));
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: '预览' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('403 无权访问该文件'));
    expect(screen.queryByTestId('run-output-preview')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '下载' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('曾预览成功过的文件在后续撤权（403）或切换 runId 时立即清空旧预览，不兜底不串出', async () => {
    setFiles([file('src/App.tsx')]);
    api.deliveryFile
      .mockResolvedValueOnce({
        currentMatches: true,
        content: 'const secretV1 = 1;',
        sha256: 'abc123'
      })
      .mockRejectedValueOnce(new Error('403 授权已撤销'));
    const user = userEvent.setup();
    const { rerenderRun } = renderPanel('run-1');

    await user.click(screen.getByRole('button', { name: '预览' }));
    expect(await screen.findByTestId('run-output-preview-surface')).toBeInTheDocument();

    // 切换 runId 时首帧即关闭预览弹窗，不把 run-1 正文留在 run-2。
    rerenderRun('run-2');
    await waitFor(() => expect(screen.queryByTestId('run-output-preview')).not.toBeInTheDocument());

    // 切回 run-1 后再次预览收到 403：仍保持关闭，绝不用上次正文兜底。
    rerenderRun('run-1');
    await user.click(screen.getByRole('button', { name: '预览' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('403 授权已撤销'));
    expect(screen.queryByTestId('run-output-preview')).not.toBeInTheDocument();
  });

  it('同一运行并发下载两个交付文件，逆序返回时均各自触发下载且互不取消', async () => {
    setFiles([file('src/a.ts', 'sha-a'), file('src/b.ts', 'sha-b')]);
    let resolveA!: (value: unknown) => void;
    let resolveB!: (value: unknown) => void;
    api.deliveryFile
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveA = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveB = resolve;
          })
      );

    const user = userEvent.setup();
    renderPanel('run-1');

    const downloadButtons = screen.getAllByRole('button', { name: '下载' });
    expect(downloadButtons).toHaveLength(2);
    await user.click(downloadButtons[0]);
    await user.click(downloadButtons[1]);

    // B 先返回，A 后返回：两次独立下载都应成功触发。
    resolveB({ currentMatches: true, content: 'export const b = 2;', sha256: 'sha-b' });
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));

    resolveA({ currentMatches: true, content: 'export const a = 1;', sha256: 'sha-a' });
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(2));
  });

  it('在 run-1 发起下载后切到 run-2 再返回 run-1，旧下载响应晚到时不会触发下载', async () => {
    setFiles([file('src/a.ts', 'sha-a')]);
    let resolveStale!: (value: unknown) => void;
    api.deliveryFile.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveStale = resolve;
        })
    );

    const user = userEvent.setup();
    const { rerenderRun } = renderPanel('run-1');

    await user.click(screen.getByRole('button', { name: '下载' }));
    expect(api.deliveryFile).toHaveBeenCalledTimes(1);

    // 切到 run-2 再回到 run-1：旧进入标识失效，且新进入的下载按钮应立即可用。
    rerenderRun('run-2');
    rerenderRun('run-1');
    expect(screen.getByRole('button', { name: '下载' })).toBeEnabled();

    await act(async () => {
      resolveStale({ currentMatches: true, content: 'export const stale = 1;', sha256: 'sha-a' });
      await Promise.resolve();
    });

    expect(URL.createObjectURL).toHaveBeenCalledTimes(0);
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('在途下载期间卸载面板，迟到响应不会触发下载', async () => {
    setFiles([file('src/a.ts', 'sha-a')]);
    let resolveLate!: (value: unknown) => void;
    api.deliveryFile.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveLate = resolve;
        })
    );

    const user = userEvent.setup();
    const { unmount } = renderPanel('run-1');

    await user.click(screen.getByRole('button', { name: '下载' }));
    unmount();

    await act(async () => {
      resolveLate({ currentMatches: true, content: 'export const late = 1;', sha256: 'sha-a' });
      await Promise.resolve();
    });

    expect(URL.createObjectURL).toHaveBeenCalledTimes(0);
  });
});
