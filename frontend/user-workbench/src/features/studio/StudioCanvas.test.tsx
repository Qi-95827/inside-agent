import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StudioCanvas from './StudioCanvas';
import RunFlowGraph from '../workflows/RunFlowGraph';
import { emptyDraft } from './studioDraft';
import { ThemeModeProvider } from '../../theme/ThemeModeProvider';
import { I18nProvider } from '../../i18n/I18nProvider';
import type { StudioDraft, StudioNode } from '../../types/studio';

function node(key: string, posX: number): StudioNode {
  return {
    key,
    label: key,
    semanticRole: 'WORKER',
    agentKind: 'private',
    definitionId: 'agent-1',
    definitionVersion: 1,
    readPatterns: [],
    writePatterns: [],
    outputs: [],
    budget: null,
    modelOverride: null,
    breakpointBefore: false,
    posX,
    posY: 0
  };
}

function draft(): StudioDraft {
  return { ...emptyDraft(), name: 'd', nodes: [node('writer', 0), node('review', 260)], edges: [] };
}

function renderStudio(overrides: Record<string, unknown> = {}) {
  const props = {
    draft: draft(),
    selectedNodeKey: null,
    selectedEdgeId: null,
    invalidNodeKeys: new Set<string>(),
    invalidEdgeKeys: new Set<string>(),
    onDropAsset: vi.fn(),
    onConnect: vi.fn(),
    onSelectNode: vi.fn(),
    onSelectEdge: vi.fn(),
    onMoveNode: vi.fn(),
    ...overrides
  };
  const view = render(
    <I18nProvider initialLocale="zh-CN">
      <ThemeModeProvider>
        <div style={{ width: 900, height: 520 }}>
          {/* 不 Mock @xyflow/react：真实手柄与真实连接逻辑 */}
          <StudioCanvas {...props} />
        </div>
      </ThemeModeProvider>
    </I18nProvider>
  );
  return { ...view, props };
}

/** 真实 `@xyflow/react`：编辑态手柄必须可见、可接收指针；只读画布继续保持隐藏。 */
describe('StudioCanvas 连边手柄', () => {
  it('编辑态左右手柄可见、12px 命中区且接收指针', () => {
    const { container } = renderStudio();
    const handles = container.querySelectorAll('.react-flow__handle');
    expect(handles.length).toBeGreaterThanOrEqual(4);
    for (const handle of Array.from(handles)) {
      const style = (handle as HTMLElement).style;
      expect(style.opacity).toBe('1');
      expect(style.pointerEvents).toBe('auto');
      expect(style.width).toBe('12px');
      expect(style.border).toContain('2px solid');
    }
  });

  it('键盘等价入口锚定在画布相对定位容器内、走同一 onConnect 回调并校验相同源/目标', async () => {
    const user = userEvent.setup({ delay: null });
    const { props } = renderStudio();
    const canvasRoot = screen.getByTestId('studio-canvas-root');
    expect(window.getComputedStyle(canvasRoot).position).toBe('relative');
    const panel = screen.getByTestId('studio-keyboard-connect');
    expect(canvasRoot.contains(panel)).toBe(true);

    const button = within(panel).getByRole('button', { name: '连接' });
    expect(button).toBeDisabled();

    await user.click(within(panel).getByLabelText('连出节点'));
    await user.click(await screen.findByRole('option', { name: 'writer' }));
    await user.click(within(panel).getByLabelText('连入节点'));
    await user.click(await screen.findByRole('option', { name: 'review' }));
    expect(button).toBeEnabled();
    await user.click(button);

    expect(props.onConnect).toHaveBeenCalledWith('writer', 'review');

    // 同一节点不能自连：按钮保持禁用，不触发回调。
    await user.click(within(panel).getByLabelText('连出节点'));
    await user.click(await screen.findByRole('option', { name: 'writer' }));
    await user.click(within(panel).getByLabelText('连入节点'));
    await user.click(await screen.findByRole('option', { name: 'writer' }));
    expect(within(panel).getByRole('button', { name: '连接' })).toBeDisabled();
    expect(props.onConnect).toHaveBeenCalledTimes(1);
  });

  it('只读运行画布的手柄仍然隐藏且不接收指针', () => {
    const { container } = render(
      <I18nProvider initialLocale="zh-CN">
        <ThemeModeProvider>
          <div style={{ width: 900, height: 520 }}>
            <RunFlowGraph
              nodes={[{ id: 'a', label: 'A', status: 'PENDING', kind: 'AGENT', attemptCount: 0 }]}
              edges={[]}
            />
          </div>
        </ThemeModeProvider>
      </I18nProvider>
    );
    const handles = container.querySelectorAll('.react-flow__handle');
    expect(handles.length).toBeGreaterThanOrEqual(2);
    for (const handle of Array.from(handles)) {
      const style = (handle as HTMLElement).style;
      expect(style.opacity).toBe('0');
      expect(style.pointerEvents).toBe('none');
    }
    expect(container.querySelector('.wb-readonly-flow')).not.toBeNull();
  });
});
