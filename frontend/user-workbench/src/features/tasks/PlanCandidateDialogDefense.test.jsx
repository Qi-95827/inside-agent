import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../../components/ToastProvider';
import PlanCandidateDialog from './PlanCandidateDialog';

const connections = {
  connections: [
    { id: 'conn-1', displayName: '我的模型', modelName: 'deepseek-chat', enabled: true }
  ],
  builtIns: [],
  presets: []
};

const input = {
  goal: '制作可单步演示的冒泡排序网页',
  entryKind: 'CODE',
  workspaceId: 'ws-1',
  writeEnabled: true,
  fileScopes: ['sort.js'],
  constraints: ['使用原生 JavaScript'],
  acceptanceCriteria: ['显示升序结果'],
  deliverable: '排序网页',
  agentMode: 'BUILTIN',
  readOnly: false,
  locale: 'zh-CN',
  runtimeRagEnabled: false
};

const candidateBase = {
  id: 'cand-1',
  status: 'READY',
  inputVersion: 1,
  inputSha256: 'a'.repeat(64),
  candidateSha256: 'b'.repeat(64),
  input,
  modelName: 'deepseek-chat',
  inputTokens: 120,
  outputTokens: 80,
  candidate: {
    schemaVersion: 1,
    nodes: [
      {
        key: 'impl',
        title: '实现排序逻辑',
        role: 'IMPLEMENT',
        objective: '实现排序逻辑',
        dependsOn: [],
        readFiles: ['sort.js'],
        writeFiles: ['sort.js'],
        acceptanceCriteria: ['显示升序结果']
      }
    ],
    assumptions: [],
    openQuestions: [],
    revisionEdges: []
  },
  errors: []
};

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

function renderWithProviders(node) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ToastProvider>{node}</ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/** 真实候选弹窗（不 Mock usePlanCandidate / PlanCandidateDialog），只替换 HTTP。 */
describe('候选计划三道防线顶条（M4 · H5）', () => {
  let candidate;

  beforeEach(() => {
    candidate = { ...candidateBase };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf-token' });
        if (url === '/api/model-connections') return json(200, connections);
        if (url === '/api/my/agents') return json(200, []);
        if (url === '/api/plan-candidates' && options?.method === 'POST')
          return json(200, candidate);
        if (url.match(/^\/api\/plan-candidates\/[^/]+$/)) return json(200, candidate);
        return json(200, {});
      })
    );
  });

  function openDialog() {
    return renderWithProviders(
      <PlanCandidateDialog open input={input} initialRunModel="" onClose={() => {}} />
    );
  }

  it('展示三条防线徽标并可展开逐项证据', async () => {
    const user = userEvent.setup({ delay: null });
    candidate = {
      ...candidateBase,
      planDefenseChecks: [
        {
          code: 'JSON_FENCE_STRIP',
          status: 'PASS',
          detail: '已剥离围栏后解析成功。',
          repairAttempts: 1,
          evidence: ['fenceStripped=true', 'repairAttempts=1', 'repaired=true']
        },
        {
          code: 'DAG_ACYCLIC_CHECK',
          status: 'PASS',
          detail: '普通依赖无环。',
          repairAttempts: 0,
          evidence: ['topology=impl -> review']
        },
        {
          code: 'WRITESET_DISJOINT_CHECK',
          status: 'FAIL',
          detail: '写集重叠。',
          repairAttempts: 0,
          evidence: ['conflict=sort.js@alpha,zeta']
        }
      ]
    };
    openDialog();

    const fence = await screen.findByTestId('plan-defense-JSON_FENCE_STRIP');
    expect(fence).toHaveTextContent('格式去壳 · 通过');
    expect(fence).toHaveAttribute('data-status', 'PASS');
    expect(screen.getByTestId('plan-defense-DAG_ACYCLIC_CHECK')).toHaveTextContent(
      '图结构校验 · 通过'
    );
    expect(screen.getByTestId('plan-defense-WRITESET_DISJOINT_CHECK')).toHaveTextContent(
      '写权限校验 · 已阻断'
    );
    expect(screen.queryByTestId('plan-defense-evidence')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('plan-defense-evidence-toggle'));
    const evidence = await screen.findByTestId('plan-defense-evidence');
    expect(evidence).toHaveTextContent('fenceStripped=true');
    expect(evidence).toHaveTextContent('repaired=true');
    expect(evidence).toHaveTextContent('topology=impl -> review');
    expect(evidence).toHaveTextContent('conflict=sort.js@alpha,zeta');
    expect(evidence).toHaveTextContent('有界修复 1 次');
    expect(evidence).toHaveTextContent('已剥离围栏后解析成功。');
  });

  it('旧候选缺少 planDefenseChecks 时降级为未记录而不是通过', async () => {
    const user = userEvent.setup({ delay: null });
    openDialog();

    const fence = await screen.findByTestId('plan-defense-JSON_FENCE_STRIP');
    expect(fence).toHaveTextContent('格式去壳 · 未记录');
    expect(screen.getByTestId('plan-defense-DAG_ACYCLIC_CHECK')).toHaveTextContent(
      '图结构校验 · 未记录'
    );
    expect(screen.getByTestId('plan-defense-WRITESET_DISJOINT_CHECK')).toHaveTextContent(
      '写权限校验 · 未记录'
    );

    await user.click(screen.getByTestId('plan-defense-evidence-toggle'));
    const evidence = await screen.findByTestId('plan-defense-evidence');
    expect(evidence).toHaveTextContent('历史候选没有留存解析细节');
    expect(evidence).toHaveTextContent('本次没有可展示的逐项证据');
  });
});
