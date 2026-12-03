import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RunSimpleSummaryBar from './RunSimpleSummaryBar';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

const view = {
  nodes: [
    { id: 'analyze', label: '分析', status: 'COMPLETED' },
    { id: 'write', label: '修改', status: 'RUNNING' },
    { id: 'review', label: '审查', status: 'PENDING' }
  ],
  focus: {
    active: [
      { nodeId: 'write', nodeLabel: '修改', activityKind: 'MODEL_CALL', activityLabel: '生成补丁' }
    ]
  }
};

function renderBar(overrides = {}) {
  const props = {
    view,
    blockingCount: 0,
    onSelectNode: vi.fn(),
    onOpenOutput: vi.fn(),
    ...overrides
  };
  const result = render(
    <I18nProvider initialLocale="zh-CN">
      <RunSimpleSummaryBar {...props} />
    </I18nProvider>
  );
  return { props, ...result };
}

describe('RunSimpleSummaryBar L1 摘要', () => {
  it('无需读图即可看到进度、当前行动与步骤胶囊', () => {
    setModuleLocale('zh-CN');
    renderBar();

    expect(screen.getByTestId('run-simple-summary')).toBeInTheDocument();
    expect(screen.getByText('进度 1/3')).toBeInTheDocument();
    expect(screen.getByText('当前：修改 · 生成补丁')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1. 分析' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3. 审查' })).toBeInTheDocument();
  });

  it('步骤胶囊单击定位节点，交付按钮打开交付视图', async () => {
    setModuleLocale('zh-CN');
    const user = userEvent.setup();
    const { props } = renderBar();

    await user.click(screen.getByRole('button', { name: '2. 修改' }));
    expect(props.onSelectNode).toHaveBeenCalledWith('write');

    await user.click(screen.getByRole('button', { name: '查看交付' }));
    expect(props.onOpenOutput).toHaveBeenCalledTimes(1);
  });

  it('有待处理项时给出提醒，无活跃步骤时明确说明', () => {
    setModuleLocale('zh-CN');
    renderBar({ blockingCount: 2, view: { nodes: [], focus: { active: [] } } });

    expect(screen.getByText('2 项待处理')).toBeInTheDocument();
    expect(screen.getByText('当前：暂无进行中的步骤')).toBeInTheDocument();
    expect(screen.getByText('进度 0/0')).toBeInTheDocument();
  });

  it('检查点恢复后的 REUSED 节点计入已完成进度并展示成功胶囊态', () => {
    setModuleLocale('zh-CN');
    renderBar({
      view: {
        nodes: [
          { id: 'analyze', label: '分析', status: 'REUSED' },
          { id: 'write', label: '修改', status: 'COMPLETED' },
          { id: 'review', label: '审查', status: 'RUNNING' }
        ],
        focus: { active: [] }
      }
    });

    expect(screen.getByText('进度 2/3')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '67');
    expect(screen.getByRole('button', { name: '1. 分析' })).toHaveClass('MuiChip-colorSuccess');
  });
});
