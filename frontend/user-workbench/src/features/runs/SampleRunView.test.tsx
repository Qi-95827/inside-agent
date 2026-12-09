import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import SampleRunView from './SampleRunView';

vi.mock('../../api/samples', () => ({
  samplesApi: { get: vi.fn() }
}));

const { samplesApi } = await import('../../api/samples');
const getSample = samplesApi.get as unknown as {
  mockResolvedValue(value: unknown): void;
  mockImplementation(fn: (id: string) => Promise<unknown>): void;
};

function sample(sampleId: string, status: string, title: string) {
  return {
    sampleId,
    title,
    kind: status === 'BLOCKED' ? 'PATH_WHITELIST_BLOCKED' : 'BUBBLE_SORT',
    summary: `${title} 摘要`,
    run: { status, modelMode: 'MOCK' },
    plan: {
      nodes: [
        {
          nodeId: 'n1',
          role: 'IMPLEMENT',
          title: `${title} 节点`,
          objective: '目标',
          status: 'SUCCEEDED',
          attempts: 1,
          modelMode: 'MOCK'
        }
      ]
    },
    gatewayChecks: [],
    timeline: [],
    delivery: { result: `${title} 交付正文`, acceptance: [], files: [] }
  };
}

function renderView(sampleId: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } }
  });
  const ui = (id: string) => (
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter>
          <SampleRunView sampleId={id} />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  return { ...render(ui(sampleId)), client, ui };
}

describe('SampleRunView 首次定焦', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('BLOCKED 标本首次自动进入空间视图', async () => {
    getSample.mockResolvedValue(sample('sample_84f', 'BLOCKED', '冒泡排序'));
    renderView('sample_84f');
    expect(await screen.findByText('计划节点')).toBeInTheDocument();
    expect(screen.queryByText('交付摘要')).not.toBeInTheDocument();
  });

  it('COMPLETED 标本首次自动进入交付视图', async () => {
    getSample.mockResolvedValue(sample('sample_ok', 'COMPLETED', '已完成标本'));
    renderView('sample_ok');
    expect(await screen.findByText('交付摘要')).toBeInTheDocument();
    expect(screen.queryByText('计划节点')).not.toBeInTheDocument();
  });

  it('手动切换后同标本 refetch 不夺回焦点', async () => {
    const first = sample('sample_84f', 'BLOCKED', '冒泡排序');
    getSample.mockResolvedValue(first);
    const { client } = renderView('sample_84f');
    expect(await screen.findByText('计划节点')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '交付' }));
    expect(await screen.findByText('交付摘要')).toBeInTheDocument();

    getSample.mockResolvedValue({ ...first, title: '冒泡排序（刷新后）' });
    await client.refetchQueries({ queryKey: ['samples', 'sample_84f'] });
    await waitFor(() => expect(screen.getByText('冒泡排序（刷新后）')).toBeInTheDocument());
    expect(screen.getByText('交付摘要')).toBeInTheDocument();
    expect(screen.queryByText('计划节点')).not.toBeInTheDocument();
  });

  it('切换到另一 sampleId 时按新标本状态重新定焦一次', async () => {
    getSample.mockImplementation(async (id: string) =>
      id === 'sample_a'
        ? sample('sample_a', 'COMPLETED', '标本 A')
        : sample('sample_b', 'COMPLETED', '标本 B')
    );
    const { rerender, ui } = renderView('sample_a');
    expect(await screen.findByText('交付摘要')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '空间' }));
    expect(await screen.findByText('计划节点')).toBeInTheDocument();

    rerender(ui('sample_b'));
    expect(await screen.findByText('标本 B 交付正文')).toBeInTheDocument();
    expect(screen.getByText('交付摘要')).toBeInTheDocument();
  });
});
