import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../../components/ToastProvider';
import TaskComposer from './TaskComposer';
import TaskIdeaDialog from './TaskIdeaDialog';

const workspace = {
  id: 'ws-1',
  branchName: 'agent/work-1',
  repositoryPath: 'D:/repos/demo',
  baseBranch: 'main'
};

const connections = {
  connections: [
    { id: 'conn-1', displayName: '我的模型', modelName: 'deepseek-chat', enabled: true }
  ],
  builtIns: [],
  presets: []
};

const draft = {
  entryKind: 'CODE',
  goal: '制作可单步演示的冒泡排序网页',
  deliverable: '排序网页',
  constraints: ['使用原生 JavaScript'],
  acceptanceCriteria: ['显示升序结果'],
  suggestedFiles: ['sort.js'],
  assumptions: [],
  questions: []
};

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function readyCandidate(id, payload, title = `候选计划 ${id}`) {
  return {
    id,
    status: 'READY',
    inputVersion: 1,
    inputSha256: 'a'.repeat(64),
    candidateSha256: 'b'.repeat(64),
    input: payload.input,
    modelName: payload.input.planningModelMode === 'USER' ? 'deepseek-chat' : 'local-rule-plan',
    inputTokens: payload.input.planningModelMode === 'USER' ? 120 : null,
    outputTokens: payload.input.planningModelMode === 'USER' ? 80 : null,
    candidate: {
      schemaVersion: 1,
      nodes: [
        {
          key: 'impl',
          title,
          role: 'IMPLEMENT',
          objective: '实现排序逻辑',
          dependsOn: [],
          readFiles: ['sort.js'],
          writeFiles: ['sort.js'],
          acceptanceCriteria: ['显示升序结果']
        }
      ],
      assumptions: [],
      openQuestions: []
    },
    errors: []
  };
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

/** 真实入口：不 Mock PlanCandidateDialog / usePlanCandidate，只替换 HTTP，同时核对规划与创建运行两份载荷。 */
describe('候选规划显式模式与会话隔离（B1 + M1）', () => {
  let planPayloads;
  let runPayloads;
  let polledIds;
  let candidatesById;
  let createGates;

  beforeEach(() => {
    planPayloads = [];
    runPayloads = [];
    polledIds = [];
    candidatesById = new Map();
    createGates = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf-token' });
        if (url === '/api/workspaces') return json(200, [workspace]);
        if (url === '/api/entry-policies') return json(200, []);
        if (url === '/api/entry-routes/preview')
          return json(200, {
            ruleCode: 'DEFAULT',
            templateId: null,
            routedKind: 'CODE',
            reasons: ['按入口类型选择兼容流程']
          });
        if (url === '/api/model-connections') return json(200, connections);
        if (url === '/api/my/agents') return json(200, []);
        if (url === '/api/task-ideas/draft' && options?.method === 'POST') return json(200, draft);
        if (url === '/api/plan-candidates' && options?.method === 'POST') {
          const body = JSON.parse(options.body);
          const index = planPayloads.length;
          planPayloads.push(body);
          const gate = createGates[index];
          if (gate) {
            const resolved = await gate.promise;
            candidatesById.set(resolved.id, resolved);
            return json(200, resolved);
          }
          const id = `cand-${index + 1}`;
          const created = readyCandidate(id, body);
          candidatesById.set(id, created);
          return json(200, created);
        }
        const runMatch = url.match(/^\/api\/plan-candidates\/([^/]+)\/runs$/);
        if (runMatch && options?.method === 'POST') {
          const body = JSON.parse(options.body);
          runPayloads.push({ candidateId: runMatch[1], body });
          return json(200, { runId: `run-from-${runMatch[1]}`, workspaceId: 'ws-1' });
        }
        const getMatch = url.match(/^\/api\/plan-candidates\/([^/]+)$/);
        if (getMatch) {
          const id = getMatch[1];
          polledIds.push(id);
          return json(
            200,
            candidatesById.get(id) ?? {
              id,
              status: 'GENERATING',
              inputVersion: 1,
              inputSha256: 'a'.repeat(64)
            }
          );
        }
        return json(200, {});
      })
    );
  });

  it('TaskIdeaDialog：自有整理 + 模拟执行，打开候选零外呼且确认运行仍为模拟模型', async () => {
    const user = userEvent.setup({ delay: null });
    const onCreated = vi.fn();
    renderWithProviders(
      <TaskIdeaDialog
        open
        initialIdea="制作可单步演示的冒泡排序网页"
        onClose={() => {}}
        onCreated={onCreated}
      />
    );

    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();
    // 保持执行模型为模拟模型，仅把「整理方式」切到自有连接后直接点生成计划。
    await user.click(screen.getByRole('combobox', { name: '整理方式' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));

    await waitFor(() => expect(planPayloads).toHaveLength(1));
    expect(planPayloads[0].input).toMatchObject({
      planningModelMode: 'MOCK',
      modelConnectionId: null,
      fileScopes: ['sort.js']
    });
    expect(await screen.findByRole('button', { name: '确认并创建运行' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0]).toMatchObject({
      candidateId: 'cand-1',
      body: { modelMode: 'mock', modelConnectionId: null }
    });
    expect(onCreated).toHaveBeenCalledWith('run-from-cand-1');
  });

  it('TaskIdeaDialog：本地整理 + 自有执行，首次打开走本地规划且确认运行完整保留自有执行连接', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(
      <TaskIdeaDialog open initialIdea="制作可单步演示的冒泡排序网页" onClose={() => {}} />
    );

    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();
    // 保持「整理方式」为本地规则，仅把「执行模型」选为自有连接。
    await user.click(screen.getByRole('combobox', { name: '执行模型' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));

    await waitFor(() => expect(planPayloads).toHaveLength(1));
    expect(planPayloads[0].input).toMatchObject({
      planningModelMode: 'MOCK',
      modelConnectionId: null
    });

    await user.click(await screen.findByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0]).toMatchObject({
      candidateId: 'cand-1',
      body: { modelMode: 'user', modelConnectionId: 'conn-1' }
    });
  });

  it('TaskComposer：选中自有执行模型后首次打开仍默认本地规划，弹窗内显式切自有规划才发 USER，确认运行保留执行模型', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.click(screen.getByRole('button', { name: /模拟模型/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );
    await user.click(await screen.findByRole('button', { name: /高级运行配置/ }));
    await user.type(
      screen.getByLabelText('验收条件（每行一条，可选）'),
      '输入 5,1,4,2,8 后显示升序结果'
    );
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));

    // 首次打开不得擅自调用付费规划，但执行模型选择器已保留 conn-1。
    await waitFor(() => expect(planPayloads).toHaveLength(1));
    expect(planPayloads[0].input).toMatchObject({
      planningModelMode: 'MOCK',
      modelConnectionId: null,
      workspaceId: 'ws-1'
    });
    expect(await screen.findByRole('button', { name: '确认并创建运行' })).toBeEnabled();

    // 用户在弹窗内明确切换到自有连接规划并点应用，才发起一次 USER 规划。
    await user.click(screen.getByRole('combobox', { name: '规划模型' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    await user.click(screen.getByRole('button', { name: '应用选择并重新生成' }));

    await waitFor(() => expect(planPayloads).toHaveLength(2));
    expect(planPayloads[1].input).toMatchObject({
      planningModelMode: 'USER',
      modelConnectionId: 'conn-1'
    });

    await user.click(await screen.findByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0]).toMatchObject({
      candidateId: 'cand-2',
      body: { modelMode: 'user', modelConnectionId: 'conn-1' }
    });
  });

  it('M1 常驻候选弹窗重开竞态：A 发起→关闭→重开 B→B 返回→A 晚到，展示、轮询与确认创建始终指向 B', async () => {
    const user = userEvent.setup({ delay: null });
    const gateA = deferred();
    const gateB = deferred();
    createGates = [gateA, gateB];

    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );
    await user.click(await screen.findByRole('button', { name: /高级运行配置/ }));
    await user.type(
      screen.getByLabelText('验收条件（每行一条，可选）'),
      '输入 5,1,4,2,8 后显示升序结果'
    );

    // 1. 首次打开，请求 A 在途。
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));
    await waitFor(() => expect(planPayloads).toHaveLength(1));
    const draftKeyA = planPayloads[0].draftKey;

    // 2. A 未返回即关闭弹窗，换执行模型后重开，发起请求 B。
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByText('执行计划草稿')).toBeNull());
    await user.click(screen.getByRole('button', { name: /模拟模型/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));

    await waitFor(() => expect(planPayloads).toHaveLength(2));
    expect(planPayloads[1].draftKey).not.toBe(draftKeyA);

    // 3. B 先返回 READY，页面订阅并渲染 B。
    await act(async () => {
      gateB.resolve(readyCandidate('cand-B', planPayloads[1], '计划 B 的专属节点'));
    });
    expect(await screen.findByText('计划 B 的专属节点')).toBeInTheDocument();
    await waitFor(() => expect(polledIds).toContain('cand-B'));

    // 4. A 晚到返回：必须被旧会话纪元丢弃，既不重新订阅 A，也不覆盖当前计划或劫持确认。
    await act(async () => {
      gateA.resolve(readyCandidate('cand-A', planPayloads[0], '计划 A 的过期节点'));
    });
    await waitFor(() => expect(screen.getByText('计划 B 的专属节点')).toBeInTheDocument());
    expect(screen.queryByText('计划 A 的过期节点')).toBeNull();
    expect(polledIds).not.toContain('cand-A');

    // 5. 确认并创建运行必须提交给 cand-B 且保留执行模型 conn-1。
    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0]).toMatchObject({
      candidateId: 'cand-B',
      body: { modelMode: 'user', modelConnectionId: 'conn-1' }
    });
  });
});
