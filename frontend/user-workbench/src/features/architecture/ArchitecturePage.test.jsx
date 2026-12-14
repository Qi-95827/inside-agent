import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ArchitectureCanvas from './ArchitectureCanvas';
import ArchitectureLensButton from './ArchitectureLensButton';
import ArchitecturePage from './ArchitecturePage';
import { ALL_ARCHITECTURE_TOPICS } from './architectureCatalog';
import { I18nProvider } from '../../i18n/I18nProvider';
import { tasksApi } from '../../api/tasks';

const taskList = vi.hoisted(() => vi.fn());
vi.mock('../../api/tasks', () => ({
  tasksApi: { list: taskList, create: vi.fn() }
}));

vi.mock('../../api/agents', () => ({
  agentsApi: {
    catalog: vi.fn().mockResolvedValue([])
  }
}));

function renderWithProviders(ui, { locale = 'zh-CN' } = {}) {
  window.localStorage.setItem('agent_studio_locale', locale);
  return render(
    <I18nProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nProvider>
  );
}

describe('Architecture visualization', () => {
  beforeEach(() => {
    taskList.mockResolvedValue([]);
  });

  it('renders all 20 architecture topics (9 main + 11 deep-dive) without crashing', () => {
    expect(ALL_ARCHITECTURE_TOPICS.length).toBe(20);
    for (const topic of ALL_ARCHITECTURE_TOPICS) {
      const { unmount } = renderWithProviders(<ArchitectureCanvas topicId={topic.id} />);
      expect(screen.getByText(topic.title['zh-CN'])).toBeInTheDocument();
      expect(screen.getByTestId('architecture-node-spotlight')).toBeInTheDocument();
      unmount();
    }
  });

  it('renders safety boundary controls, class map, and compatibility cards on topic 09', () => {
    renderWithProviders(<ArchitectureCanvas topicId="production-safety-boundaries" />);
    const outboundLayer = screen.getByRole('button', { name: '出站套接字固定与凭据零泄露' });
    fireEvent.click(outboundLayer);
    const spotlight = screen.getByTestId('architecture-node-spotlight');
    expect(spotlight).toHaveTextContent('本防线落地的安全控制');
    expect(spotlight).toHaveTextContent('PinnedOutboundHttpClient');
    expect(spotlight).toHaveTextContent('向后与单机兼容策略');
  });

  it('switches node spotlight when clicking a diagram gate in Tool Gateway', () => {
    renderWithProviders(<ArchitectureCanvas topicId="tool-gateway" />);
    const gate1 = screen.getByRole('button', { name: '工具注册与版本' });
    fireEvent.click(gate1);
    expect(screen.getByTestId('architecture-node-spotlight')).toHaveTextContent('ToolGateway.java');
  });

  it('drills down from main topic node into deep-dive sub-topic', () => {
    const onNavigate = vi.fn();
    renderWithProviders(
      <ArchitectureCanvas topicId="agent-assembly" onNavigateTopic={onNavigate} />
    );
    fireEvent.click(screen.getByRole('button', { name: '显式授权上下文' }));
    fireEvent.click(screen.getByRole('button', { name: /深入查看 05\.1 三层长期记忆/ }));
    expect(onNavigate).toHaveBeenCalledWith('layered-memory');
  });

  it('switches between backend and frontend sub-views in layers-stack', () => {
    renderWithProviders(<ArchitectureCanvas topicId="layers-stack" />);
    fireEvent.click(screen.getByRole('button', { name: /前端模块架构/ }));
    expect(screen.getByTestId('architecture-node-spotlight')).toHaveTextContent(
      'features/architecture/'
    );
  });

  it('renders English diagram and opens modal from ArchitectureLensButton', () => {
    renderWithProviders(<ArchitectureLensButton topic="handoff-envelope" />, { locale: 'en-US' });
    const trigger = screen.getByRole('button', { name: /Handoff Envelope/i });
    fireEvent.click(trigger);
    expect(screen.getByText('Handoff Envelope & Verification')).toBeInTheDocument();
    expect(screen.getByText('Explore all 20 diagrams in Architecture Atlas')).toBeInTheDocument();
  });

  it('L1 六环节顺序固定且无真实运行时仅展示原理并引导首页，不绑定旧标本、不创建任务', async () => {
    renderWithProviders(<ArchitecturePage />);
    expect(await screen.findByTestId('agent-kernel-lifecycle')).toBeInTheDocument();
    const rings = screen.getAllByTestId(/^kernel-ring-\d\d$/);
    expect(rings.map(ring => ring.getAttribute('data-testid'))).toEqual([
      'kernel-ring-01',
      'kernel-ring-02',
      'kernel-ring-03',
      'kernel-ring-04',
      'kernel-ring-05',
      'kernel-ring-06'
    ]);
    expect(screen.getByTestId('kernel-source-banner')).not.toHaveTextContent(
      'sample_84f_bubble_sort'
    );
    expect(screen.getByTestId('kernel-open-evidence')).toHaveAttribute('href', '/');
    expect(screen.getByTestId('kernel-ring-01')).toHaveTextContent('01 入场装配');
    expect(screen.getByTestId('kernel-ring-06')).toHaveTextContent('06 交付与演进');
    expect(screen.getByTestId('kernel-ring-detail')).toHaveTextContent('01 · 入场装配');
    expect(screen.getByTestId('kernel-ring-detail').textContent).not.toContain('01 · 01');
    expect(tasksApi.create).not.toHaveBeenCalled();
  });

  it('switches ArchitecturePage between static, internals inventory, and jumps back to highlighted node', () => {
    renderWithProviders(<ArchitecturePage />);
    fireEvent.click(screen.getByTestId('architecture-mode-internals'));
    expect(screen.getByTestId('architecture-internals-mode')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看 09 安全边界全景图' }));
    expect(screen.getByTestId('architecture-node-spotlight')).toHaveTextContent(
      'EffectiveToolGrant'
    );
  });
});
