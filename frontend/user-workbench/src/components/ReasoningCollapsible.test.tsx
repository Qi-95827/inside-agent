import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ReasoningCollapsible from './ReasoningCollapsible';

function renderReasoning(
  overrides: Partial<React.ComponentProps<typeof ReasoningCollapsible>> = {}
) {
  const props: React.ComponentProps<typeof ReasoningCollapsible> = {
    label: '思考链（12 字）',
    reasoning: '我需要确认读取范围。',
    toggleTestId: 'reasoning-toggle',
    panelTestId: 'reasoning-panel',
    ...overrides
  };
  return { props, ...render(<ReasoningCollapsible {...props} />) };
}

describe('ReasoningCollapsible 三态展开状态机', () => {
  afterEach(() => {
    // 组件内的 500ms 计时器在卸载时清理，这里只做用例隔离。
  });

  it('思考链为空时整体不渲染，绝不伪造思考区', () => {
    renderReasoning({ reasoning: '' });
    expect(screen.queryByTestId('reasoning-toggle')).toBeNull();
    expect(screen.queryByTestId('reasoning-panel')).toBeNull();
  });

  it('纯空白思考链同样不渲染', () => {
    renderReasoning({ reasoning: '   \n  ' });
    expect(screen.queryByTestId('reasoning-toggle')).toBeNull();
  });

  it('默认收起（兼容历史轮次卡既有断言），点击后展开', () => {
    renderReasoning();
    const toggle = screen.getByTestId('reasoning-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('reasoning-panel')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('reasoning-panel')).toHaveTextContent('我需要确认读取范围。');
  });

  it('autoOpen=true 时自动展开（实时仅思考链、尚无正文）', () => {
    renderReasoning({ autoOpen: true, toggleTestId: 'live-toggle', panelTestId: 'live-panel' });
    expect(screen.getByTestId('live-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('live-panel')).toHaveTextContent('我需要确认读取范围。');
  });

  it('未手动操作时正文到达（autoOpen 变 false）自动收起', () => {
    const { rerender } = renderReasoning({ autoOpen: true });
    expect(screen.getByTestId('reasoning-panel')).toBeInTheDocument();

    rerender(
      <ReasoningCollapsible
        label="思考链（12 字）"
        reasoning="我需要确认读取范围。"
        toggleTestId="reasoning-toggle"
        panelTestId="reasoning-panel"
        autoOpen={false}
      />
    );
    expect(screen.getByTestId('reasoning-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('用户手动展开后，后续 autoOpen 变化不再强制折叠', () => {
    const { rerender } = renderReasoning({ autoOpen: false });
    const toggle = screen.getByTestId('reasoning-toggle');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // 模拟正文到达：autoOpen 变 false 也不得覆盖用户选择。
    rerender(
      <ReasoningCollapsible
        label="思考链（12 字）"
        reasoning="我需要确认读取范围。"
        toggleTestId="reasoning-toggle"
        panelTestId="reasoning-panel"
        autoOpen={false}
      />
    );
    expect(screen.getByTestId('reasoning-toggle')).toHaveAttribute('aria-expanded', 'true');
  });

  it('用户手动收起后，autoOpen 变 true 也不强行展开', () => {
    const { rerender } = renderReasoning({ autoOpen: true });
    fireEvent.click(screen.getByTestId('reasoning-toggle'));
    expect(screen.getByTestId('reasoning-toggle')).toHaveAttribute('aria-expanded', 'false');

    rerender(
      <ReasoningCollapsible
        label="思考链（12 字）"
        reasoning="我需要确认读取范围。"
        toggleTestId="reasoning-toggle"
        panelTestId="reasoning-panel"
        autoOpen
      />
    );
    expect(screen.getByTestId('reasoning-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('resetKey 变化（同一节点第二轮）把偏好复位为 auto', () => {
    const { rerender } = renderReasoning({ autoOpen: true, resetKey: 1 });
    // 用户在第二轮选择收起。
    fireEvent.click(screen.getByTestId('reasoning-toggle'));
    expect(screen.getByTestId('reasoning-toggle')).toHaveAttribute('aria-expanded', 'false');

    // 第三轮（新桶）到达：必须回到 auto，也就是按 autoOpen 自动展开。
    rerender(
      <ReasoningCollapsible
        label="思考链（12 字）"
        reasoning="我需要确认读取范围。"
        toggleTestId="reasoning-toggle"
        panelTestId="reasoning-panel"
        autoOpen
        resetKey={2}
      />
    );
    expect(screen.getByTestId('reasoning-toggle')).toHaveAttribute('aria-expanded', 'true');
  });

  it('meta 与 notice 始终渲染（观察耗时、截断提示）', () => {
    renderReasoning({
      meta: <span data-testid="meta">观察 3 秒</span>,
      notice: <span data-testid="notice">实时预览仅保留末尾 4,000 字</span>
    });
    expect(screen.getByTestId('meta')).toHaveTextContent('观察 3 秒');
    expect(screen.getByTestId('notice')).toHaveTextContent('实时预览仅保留末尾 4,000 字');
  });
});
