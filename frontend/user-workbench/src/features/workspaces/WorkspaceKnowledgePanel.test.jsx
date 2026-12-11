import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WorkspaceKnowledgePanel from './WorkspaceKnowledgePanel';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ToastProvider } from '../../components/ToastProvider';
import { setModuleLocale } from '../../i18n';

const workspaces = vi.hoisted(() => ({
  knowledge: vi.fn(),
  searchKnowledge: vi.fn(),
  indexKnowledge: vi.fn(),
  deleteKnowledge: vi.fn()
}));
const memory = vi.hoisted(() => ({ knowledgeXray: vi.fn() }));
vi.mock('../../api/workspaces', () => ({ workspacesApi: workspaces }));
vi.mock('../../api/memory', () => ({ memoryApi: memory }));

describe('WorkspaceKnowledgePanel W2 单击单请求去重', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    workspaces.knowledge.mockResolvedValue([]);
    memory.knowledgeXray.mockResolvedValue({
      query: '排序',
      vectorEnabled: false,
      vectorDisabledReason: 'RUNTIME_RAG_NOT_AUTHORIZED',
      selectedCount: 1,
      injectedTokens: 12,
      items: [
        {
          chunkId: 'c1',
          documentId: 'd1',
          title: '排序设计',
          sourcePath: 'docs/sort.md',
          sectionTitle: '稳定性',
          content: '入选片段正文',
          tokenEstimate: 12,
          bm25: 0.8,
          vector: 0,
          rrf: 0.6,
          score: 0.7,
          selected: true,
          droppedReason: ''
        },
        {
          chunkId: 'c2',
          documentId: 'd1',
          title: '排序设计',
          sourcePath: 'docs/sort.md',
          sectionTitle: '边界',
          content: '未入选片段正文',
          tokenEstimate: 8,
          bm25: 0.1,
          vector: 0,
          rrf: 0.1,
          score: 0.1,
          selected: false,
          droppedReason: 'BELOW_THRESHOLD'
        }
      ]
    });
  });

  it('输入词 0 请求；点击一次只发 1 次 xray、0 次 search，且命中由同一响应 selected 派生', async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider initialLocale="zh-CN">
          <ToastProvider>
            <WorkspaceKnowledgePanel workspaceId="ws-A" />
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    const input = screen.getByLabelText('按问题检索高相关片段');
    await user.type(input, '排序');
    expect(memory.knowledgeXray).not.toHaveBeenCalled();
    expect(workspaces.searchKnowledge).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('knowledge-xray-search'));
    await waitFor(() => expect(memory.knowledgeXray).toHaveBeenCalledTimes(1));
    expect(memory.knowledgeXray).toHaveBeenCalledWith('ws-A', '排序', 5);
    expect(workspaces.searchKnowledge).not.toHaveBeenCalled();

    expect(await screen.findByText('入选片段正文')).toBeInTheDocument();
    expect(screen.queryByText('未入选片段正文')).not.toBeInTheDocument();
    expect(screen.getByText(/召回片段 · 1/)).toBeInTheDocument();
    expect(screen.getByTestId('knowledge-vector-degraded')).toHaveTextContent('0 次向量外呼');
  });
});
