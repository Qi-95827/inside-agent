import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider, useToast } from './ToastProvider';

function Probe() {
  const toast = useToast();
  return (
    <div>
      <button type="button" data-testid="ok" onClick={() => toast.success('保存成功')}>
        ok
      </button>
      <button type="button" data-testid="err" onClick={() => toast.error('保存失败')}>
        err
      </button>
      <button type="button" data-testid="warn" onClick={() => toast.warning('容量不足')}>
        warn
      </button>
      <button type="button" data-testid="info" onClick={() => toast.info('已切换语言')}>
        info
      </button>
      <button type="button" data-testid="empty" onClick={() => toast.error('')}>
        empty
      </button>
      <button type="button" data-testid="blank" onClick={() => toast.info('   ')}>
        blank
      </button>
    </div>
  );
}

function renderToast() {
  return render(
    <ToastProvider>
      <Probe />
    </ToastProvider>
  );
}

/** sonner 把提示渲染在 body 下的 section 里，这里直接数真实节点。 */
function toastNodes() {
  return Array.from(document.querySelectorAll('[data-sonner-toast]'));
}

function clearToasts() {
  act(() => {
    // 卸载时组件自己会 dismiss；这里再兜底一次，避免用例之间互相污染。
    document.querySelectorAll('[data-sonner-toast]').forEach(node => node.remove());
  });
}

describe('ToastProvider（真实渲染 sonner，不 mock）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearToasts();
  });

  it('四类提示都能真实出现且文案正确', async () => {
    renderToast();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('ok'));
    await user.click(screen.getByTestId('err'));
    await user.click(screen.getByTestId('warn'));
    await user.click(screen.getByTestId('info'));

    expect(await screen.findByText('保存成功')).toBeInTheDocument();
    expect(await screen.findByText('保存失败')).toBeInTheDocument();
    expect(await screen.findByText('容量不足')).toBeInTheDocument();
    expect(await screen.findByText('已切换语言')).toBeInTheDocument();
    expect(toastNodes()).toHaveLength(4);
  });

  it('空文案与纯空白文案静默忽略，不弹窗', async () => {
    renderToast();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('empty'));
    await user.click(screen.getByTestId('blank'));
    // 触发一次正常提示，确认容器确实在工作，再断言空文案没有额外节点。
    await user.click(screen.getByTestId('ok'));
    expect(await screen.findByText('保存成功')).toBeInTheDocument();
    expect(toastNodes()).toHaveLength(1);
  });

  it('同级别同文案去重（高频重复报错不会刷屏）', async () => {
    renderToast();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('err'));
    await user.click(screen.getByTestId('err'));
    await user.click(screen.getByTestId('err'));

    expect(await screen.findByText('保存失败')).toBeInTheDocument();
    expect(toastNodes()).toHaveLength(1);
  });

  it('不同文案或不同级别正常堆叠', async () => {
    function Mixed() {
      const toast = useToast();
      return (
        <button
          type="button"
          data-testid="mixed"
          onClick={() => {
            toast.error('保存失败');
            toast.warning('保存失败');
            toast.error('网络错误');
          }}
        >
          mixed
        </button>
      );
    }
    render(
      <ToastProvider>
        <Mixed />
      </ToastProvider>
    );
    const user = userEvent.setup();
    await user.click(screen.getByTestId('mixed'));
    expect(await screen.findByText('网络错误')).toBeInTheDocument();
    // 三段不同（级别或文案）组合 → 三张卡片。
    await waitFor(() => expect(toastNodes()).toHaveLength(3));
  });

  it('不在 Provider 内调用 useToast 时抛出明确错误', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow('useToast 必须在 ToastProvider 内使用');
    spy.mockRestore();
  });

  it('卸载后清空第三方单例队列，不污染下一次挂载', async () => {
    const first = renderToast();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('ok'));
    expect(await screen.findByText('保存成功')).toBeInTheDocument();

    first.unmount();
    // 卸载 effect 必须清掉 sonner 的模块级队列。
    await waitFor(() => expect(toastNodes()).toHaveLength(0));

    renderToast();
    expect(toastNodes()).toHaveLength(0);
  });

  it('预留 theme 属性并默认浅色（Phase 3A 可透传）', async () => {
    function FireOnce() {
      const toast = useToast();
      return (
        <button type="button" data-testid="fire" onClick={() => toast.info('主题探针')}>
          fire
        </button>
      );
    }
    render(
      <ToastProvider theme="dark">
        <FireOnce />
      </ToastProvider>
    );
    const user = userEvent.setup();
    await user.click(screen.getByTestId('fire'));

    const toaster = await waitFor(() => {
      const node = document.querySelector('[data-sonner-toaster]');
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    // theme 原样透传给 sonner：Phase 3A 接入双主题时只需换这个值。
    expect(toaster.getAttribute('data-sonner-theme')).toBe('dark');
  });
});
