import { Suspense, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import CommandPalette from './CommandPalette';
import { maskSensitive } from './command/commands';
import CodeEditor from './CodeEditor';
import { I18nProvider, useI18n } from '../i18n/I18nProvider';
import { setModuleLocale } from '../i18n';
import { useAuth } from '../features/auth/AuthGate';
import { ThemeModeProvider } from '../theme/ThemeModeProvider';
import { THEME_MODE_STORAGE_KEY } from '../theme/workbenchTheme';

const tasks = vi.hoisted(() => ({ list: vi.fn() }));
const workspaces = vi.hoisted(() => ({ list: vi.fn() }));
const toggleCollapsed = vi.hoisted(() => vi.fn());

vi.mock('../features/auth/AuthGate', () => ({ useAuth: vi.fn() }));
vi.mock('../api/tasks', () => ({ tasksApi: tasks }));
vi.mock('../api/workspaces', () => ({ workspacesApi: workspaces }));

const mockedUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

const TASK_ROWS = [
  { id: 'task-1', goal: '修复登录跳转', runId: 'run-abc', taskStatus: 'PAUSED' },
  { id: 'task-2', goal: '整理文档', runId: null, taskStatus: 'COMPLETED' }
];
const WORKSPACE_ROWS = [
  { id: 'ws 1', branchName: 'feature/login', repositoryPath: '/secret/path' }
];

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function LocaleProbe() {
  const { locale } = useI18n();
  return <div data-testid="locale">{locale}</div>;
}

function Harness({
  withEditor = false,
  showTrigger = true
}: {
  withEditor?: boolean;
  showTrigger?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <ThemeModeProvider>
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <MemoryRouter initialEntries={['/runs']}>
            {showTrigger && (
              <button
                type="button"
                data-testid="palette-trigger"
                onClick={() => setOpen(true)}
                aria-label="打开命令面板"
              >
                open
              </button>
            )}
            <button type="button" data-testid="outside-action">
              outside
            </button>
            <main id="workspace" tabIndex={-1} data-testid="workspace-main" />
            <LocationProbe />
            <LocaleProbe />
            {withEditor && (
              <Suspense fallback={<div data-testid="editor-loading" />}>
                <CodeEditor path="src/a.ts" value="const a = 1;" testId="probe-code-editor" />
              </Suspense>
            )}
            <CommandPalette
              open={open}
              onOpenChange={setOpen}
              onToggleCollapsed={toggleCollapsed}
            />
          </MemoryRouter>
        </I18nProvider>
      </QueryClientProvider>
    </ThemeModeProvider>
  );
}

function openWithShortcut(meta = false) {
  fireEvent.keyDown(window, meta ? { key: 'k', metaKey: true } : { key: 'k', ctrlKey: true });
}

async function openPalette() {
  openWithShortcut();
  return screen.findByTestId('command-palette');
}

describe('CommandPalette（真实渲染 cmdk，不 mock）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    mockedUseAuth.mockReturnValue({ user: { id: 'u1', username: 'alice', role: 'USER' } });
    tasks.list.mockResolvedValue(TASK_ROWS);
    workspaces.list.mockResolvedValue(WORKSPACE_ROWS);
    toggleCollapsed.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-wb-theme');
    document.documentElement.style.colorScheme = '';
  });

  it('Ctrl+K 唤起、再次 Ctrl+K 关闭；Cmd+K 同样生效', async () => {
    render(<Harness />);
    expect(screen.queryByTestId('command-palette')).toBeNull();

    await openPalette();
    expect(screen.getByTestId('command-palette-input')).toHaveFocus();

    openWithShortcut();
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());

    openWithShortcut(true);
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument();
  });

  it('顶栏触发按钮也能打开面板', async () => {
    const { getByTestId } = render(<Harness />);
    fireEvent.click(getByTestId('palette-trigger'));
    expect(await screen.findByTestId('command-palette')).toBeInTheDocument();
  });

  it('普通用户完全不注册 /monitoring 管理员命令', async () => {
    render(<Harness />);
    await openPalette();
    await waitFor(() => expect(screen.getByTestId('command-nav-/runs')).toBeInTheDocument());

    expect(screen.queryByTestId('command-nav-/monitoring')).toBeNull();
    expect(screen.queryByText('系统监控')).toBeNull();
  });

  it('管理员会话才注册 /monitoring 命令', async () => {
    mockedUseAuth.mockReturnValue({ user: { id: 'admin', username: 'root', role: 'ADMIN' } });
    render(<Harness />);
    await openPalette();

    expect(await screen.findByTestId('command-nav-/monitoring')).toBeInTheDocument();
  });

  it('外观命令包含浅色 / 深色 / 跟随系统三条，并标注当前模式', async () => {
    mockedUseAuth.mockReturnValue({ user: { id: 'admin', username: 'root', role: 'ADMIN' } });
    render(<Harness />);
    await openPalette();

    expect(await screen.findByTestId('command-theme-light')).toBeInTheDocument();
    expect(screen.getByTestId('command-theme-dark')).toBeInTheDocument();
    expect(screen.getByTestId('command-theme-system')).toBeInTheDocument();

    // 默认跟随系统：仅 system 这一项带“当前”标注，不会三项都挂。
    expect(screen.getByTestId('command-theme-system').textContent).toContain('当前');
    expect(screen.getByTestId('command-theme-dark').textContent).not.toContain('当前');
  });

  it('外观命令真实生效：切换深色后 html 属性与持久化键同步，并归还焦点', async () => {
    render(<Harness />);
    const trigger = screen.getByTestId('palette-trigger');
    trigger.focus();
    openWithShortcut();
    await screen.findByTestId('command-palette');

    fireEvent.click(await screen.findByTestId('command-theme-dark'));

    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    await waitFor(() =>
      expect(document.documentElement.getAttribute('data-wb-theme')).toBe('dark')
    );
    expect(window.localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('dark');
    await waitFor(() => expect(trigger).toHaveFocus());

    // 再切回跟随系统：命令同样真实执行，不是只改文案的假命令。
    openWithShortcut();
    await screen.findByTestId('command-palette');
    fireEvent.click(await screen.findByTestId('command-theme-system'));
    await waitFor(() => expect(window.localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('system'));
  });

  it('新建任务走既有 /?new=1 深链', async () => {
    render(<Harness />);
    await openPalette();
    fireEvent.click(await screen.findByTestId('command-action-new-task'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/?new=1'));
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
  });

  it('切换中英文动作真实生效', async () => {
    render(<Harness />);
    await openPalette();
    expect(screen.getByTestId('locale')).toHaveTextContent('zh-CN');
    fireEvent.click(await screen.findByTestId('command-action-toggle-locale'));
    await waitFor(() => expect(screen.getByTestId('locale')).toHaveTextContent('en-US'));
  });

  it('折叠侧边栏等非导航动作执行后回调壳层并把焦点归还打开前元素', async () => {
    render(<Harness />);
    const trigger = screen.getByTestId('palette-trigger');
    trigger.focus();
    openWithShortcut();
    fireEvent.click(await screen.findByTestId('command-action-toggle-sidebar'));
    expect(toggleCollapsed).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('任务检索点击直达运行；缺 runId 安全回退 /runs', async () => {
    render(<Harness />);
    await openPalette();

    fireEvent.click(await screen.findByTestId('command-task-task:task-1'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/runs/run-abc'));

    await openPalette();
    fireEvent.click(await screen.findByTestId('command-task-task:task-2'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/runs'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('/runs/undefined');
  });

  it('工作区检索点击跳 /workspaces?id=... 且不展示仓库路径', async () => {
    render(<Harness />);
    await openPalette();

    const item = await screen.findByTestId('command-workspace-workspace:ws 1');
    fireEvent.click(item);
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/workspaces?id=ws%201')
    );
    expect(screen.queryByText('/secret/path')).toBeNull();
  });

  it('检索过程不向 localStorage 写入任何业务内容', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    render(<Harness />);
    await openPalette();
    await screen.findByTestId('command-task-task:task-1');

    const written = setItem.mock.calls.map(call => String(call[1]));
    expect(written.some(value => value.includes('修复登录'))).toBe(false);
    expect(written.some(value => value.includes('feature/login'))).toBe(false);
    expect(written.some(value => value.includes('secret/path'))).toBe(false);
  });

  it('输入法合成中的 Ctrl+K 放行，不抢键也不唤起面板', async () => {
    render(<Harness />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, isComposing: true });
    expect(screen.queryByTestId('command-palette')).toBeNull();

    const composing = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true });
    Object.defineProperty(composing, 'keyCode', { value: 229 });
    fireEvent(window, composing);
    expect(screen.queryByTestId('command-palette')).toBeNull();
  });

  it('真实 CodeMirror 聚焦时 Ctrl+F / Ctrl+H / Esc 不被拦截且可呼出编辑器搜索栏', async () => {
    render(<Harness withEditor />);
    // 等真实编辑器挂载完成（懒加载 chunk 落地后才有可编辑区）。
    const content = await waitFor(() => {
      const node = document.querySelector('.cm-content');
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    content.focus();

    // Ctrl+F 由 CodeMirror 内置搜索接管，命令面板不拦截、不弹出。
    fireEvent.keyDown(content, { key: 'f', ctrlKey: true });
    await waitFor(() => expect(document.querySelector('.cm-search')).not.toBeNull());
    expect(screen.queryByTestId('command-palette')).toBeNull();

    // Ctrl+H 与 Escape 在面板关闭态下均不被命令面板拦截。
    const ctrlH = new KeyboardEvent('keydown', {
      key: 'h',
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    });
    content.dispatchEvent(ctrlH);
    expect(ctrlH.defaultPrevented).toBe(false);

    fireEvent.keyDown(content, { key: 'Escape' });
    expect(screen.queryByTestId('command-palette')).toBeNull();
  });

  it('Esc 关闭后把焦点精确还给打开前的元素', async () => {
    render(<Harness />);
    const trigger = screen.getByTestId('palette-trigger');
    trigger.focus();
    openWithShortcut();
    const dialog = await screen.findByRole('dialog');

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('原触发元素已卸载时回退聚焦 main#workspace', async () => {
    const { rerender, getByTestId } = render(<Harness />);
    const trigger = getByTestId('palette-trigger');
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog');
    // 触发按钮从 DOM 中卸载（例如顶栏因权限变化重建）。
    rerender(<Harness showTrigger={false} />);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());

    const workspace = document.getElementById('workspace');
    expect(workspace).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(workspace).toHaveFocus());
  });

  it('身份切换时立即关闭面板并清空搜索词', async () => {
    const { rerender } = render(<Harness />);
    const dialog = await openPalette();
    const input = screen.getByTestId('command-palette-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '修复' } });
    expect(input.value).toBe('修复');

    mockedUseAuth.mockReturnValue({ user: { id: 'u2', username: 'bob', role: 'USER' } });
    rerender(<Harness />);

    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const reopened = await screen.findByTestId('command-palette-input');
    expect((reopened as HTMLInputElement).value).toBe('');
    expect(dialog).toBeTruthy();
  });

  it('凭据脱敏：任务标题与工作区分支名中的 Authorization: Bearer 与常见密钥既不出现在 DOM 也不进入 cmdk 搜索值', async () => {
    // 合成测试令牌：覆盖 Authorization+方案、独立 Bearer、api_key、password、cookie 与 sk- 前缀。
    const syntheticBearer = 'syn_bearer_9944118822';
    const syntheticBasic = 'c3luX2Jhc2ljX3Rva2Vu';
    const syntheticApiKey = 'syn_apikey_773355';
    const syntheticPassword = 'syn_pwd_662244';
    const syntheticCookie = 'sid_syn_881100';
    const syntheticSk = 'sk-synproj123456789';

    // 纯函数逐类断言：完整消费认证方案与凭据正文。
    const maskedHeader = maskSensitive(`调试 Authorization: Bearer ${syntheticBearer} 失败`);
    expect(maskedHeader).not.toContain(syntheticBearer);
    expect(maskedHeader).toContain('Authorization: ••••');
    expect(maskSensitive(`Authorization=Basic ${syntheticBasic}`)).not.toContain(syntheticBasic);
    expect(maskSensitive(`Bearer ${syntheticBearer}`)).not.toContain(syntheticBearer);
    expect(
      maskSensitive(
        `api_key=${syntheticApiKey} password="${syntheticPassword}" cookie=${syntheticCookie} ${syntheticSk}`
      )
    ).not.toMatch(
      new RegExp(`${syntheticApiKey}|${syntheticPassword}|${syntheticCookie}|${syntheticSk}`)
    );

    // 真实渲染面板：任务标题与工作区分支名同时注入上述合成凭据。
    tasks.list.mockResolvedValueOnce([
      {
        id: 'task-sec',
        goal: `排查 Authorization: Bearer ${syntheticBearer} 与 api_key=${syntheticApiKey} ${syntheticSk}`,
        runId: 'run-sec',
        taskStatus: 'FAILED'
      }
    ]);
    workspaces.list.mockResolvedValueOnce([
      {
        id: 'ws-sec',
        branchName: `fix/Authorization: Bearer ${syntheticBearer} password=${syntheticPassword} cookie=${syntheticCookie}`,
        repositoryPath: '/repo/secret'
      }
    ]);

    render(<Harness />);
    const dialog = await openPalette();
    await screen.findByTestId('command-task-task:task-sec');
    await screen.findByTestId('command-workspace-workspace:ws-sec');

    const renderedText = dialog.textContent ?? '';
    const optionValues = screen
      .getAllByRole('option')
      .map(option => option.getAttribute('data-value') ?? '')
      .join('\n');

    for (const secret of [
      syntheticBearer,
      syntheticApiKey,
      syntheticPassword,
      syntheticCookie,
      syntheticSk
    ]) {
      expect(renderedText).not.toContain(secret);
      expect(optionValues).not.toContain(secret);
    }
  });

  it('模态焦点圈定：Tab 与 Shift+Tab 均留在面板内绝不逃逸到遮罩后，随后 Esc 准确归还焦点', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const trigger = screen.getByTestId('palette-trigger');
    const outside = screen.getByTestId('outside-action');
    trigger.focus();

    openWithShortcut();
    const dialog = await screen.findByRole('dialog');
    const input = screen.getByTestId('command-palette-input');
    expect(input).toHaveFocus();

    // 多次 Tab 与 Shift+Tab：焦点始终圈定在 dialog 内，绝不落到遮罩后的外部按钮。
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(outside).not.toHaveFocus();

    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(outside).not.toHaveFocus();

    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(outside).not.toHaveFocus();

    // 焦点仍在面板内，按 Esc 可由面板直接关闭并精确把焦点还回打开前元素。
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
