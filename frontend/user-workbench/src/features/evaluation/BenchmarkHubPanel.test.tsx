import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BenchmarkHubPanel from './BenchmarkHubPanel';
import { evalLabApi } from '../../api/evalLab';
import { ToastProvider } from '../../components/ToastProvider';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

interface MockPack {
  packId: string;
  displayName: string;
  descriptionZh: string;
  descriptionEn: string;
  category: string;
  license: string;
  status: string;
  sampleCount: number;
  expectedSamples: number;
  previewOnly: boolean;
  downloadedAt: string | null;
  errorMessage: string | null;
}

const state = vi.hoisted(() => ({ packs: [] as MockPack[] }));

vi.mock('../../hooks/useEvalLab', () => ({
  useEvalHub: () => ({ data: state.packs, isLoading: false, error: null }),
  useEvalDatasets: () => ({ data: [], isLoading: false })
}));

const BenchmarkHubPanelAny = BenchmarkHubPanel as unknown as (
  props: Record<string, unknown>
) => ReactElement;

function pack(overrides: Partial<MockPack> = {}): MockPack {
  return {
    packId: 'pack-1',
    displayName: '示例公开题库',
    descriptionZh: '描述',
    descriptionEn: 'description',
    category: 'CODE',
    license: 'MIT',
    status: 'READY',
    sampleCount: 0,
    expectedSamples: 100,
    previewOnly: false,
    downloadedAt: null,
    errorMessage: null,
    ...overrides
  };
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <ToastProvider>
          <BenchmarkHubPanelAny meta={{ categories: [] }} onRun={vi.fn()} />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('BenchmarkHubPanel 样题预览放开', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    state.packs = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('非 previewOnly 且已有样题的题库也可预览样题', async () => {
    const user = userEvent.setup();
    state.packs = [
      pack({ packId: 'swe-lite', displayName: 'SWE-bench Lite', sampleCount: 3 }),
      pack({ packId: 'hotpot', displayName: 'HotpotQA', sampleCount: 0 })
    ];
    const previewSpy = vi
      .spyOn(evalLabApi, 'previewPack')
      .mockResolvedValue([{ id: 'swe-1', repository: 'org/repo', baseCommit: 'abc123' }]);

    renderPanel();

    const previewButtons = await screen.findAllByRole('button', { name: '预览样题' });
    expect(previewButtons).toHaveLength(2);
    expect(previewButtons[0]).toBeEnabled();
    expect(previewButtons[1]).toBeDisabled();
    // 可运行题库仍保留「用该集合开跑」入口（点击预览会打开模态框并 aria-hidden 背景，需先断言）。
    const runButtons = screen.getAllByRole('button', { name: /用该集合开跑/ });
    expect(runButtons[0]).toBeEnabled();

    await user.click(previewButtons[0]);
    await waitFor(() => expect(previewSpy).toHaveBeenCalledWith('swe-lite'));
    expect(await screen.findByText('swe-1')).toBeInTheDocument();
  });

  it('本地没有样题时按钮禁用并解释原因', async () => {
    state.packs = [pack({ packId: 'empty-pack', sampleCount: 0 })];

    renderPanel();

    const button = await screen.findByRole('button', { name: '预览样题' });
    expect(button).toBeDisabled();
    expect(button.parentElement).not.toBeNull();

    // 禁用按钮自身不接收指针事件，直接对包裹层触发 mouseover 以验证 Tooltip 文案。
    fireEvent.mouseOver(button.parentElement as HTMLElement);
    expect(await screen.findByText('下载或导入本地样题后可预览')).toBeInTheDocument();
  });
});
