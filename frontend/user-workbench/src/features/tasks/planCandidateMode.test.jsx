import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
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

const workspaceB = {
  id: 'ws-2',
  branchName: 'agent/work-2',
  repositoryPath: 'D:/repos/demo-b',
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
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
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

/** 真实入口：不 Mock PlanCandidateDialog / TaskIdeaDialog / usePlanCandidate，只替换 HTTP，同时核对整理、规划与创建运行三份载荷。 */
describe('候选规划显式模式与会话隔离（B1 + M1）', () => {
  let draftPayloads;
  let planPayloads;
  let runPayloads;
  let taskPayloads;
  let polledIds;
  let candidatesById;
  let createGates;
  let runGates;
  let nextCandidateTitles;

  beforeEach(() => {
    draftPayloads = [];
    planPayloads = [];
    runPayloads = [];
    taskPayloads = [];
    polledIds = [];
    candidatesById = new Map();
    createGates = [];
    runGates = [];
    nextCandidateTitles = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf-token' });
        if (url === '/api/workspaces' && options?.method === 'POST') {
          const body = JSON.parse(options.body);
          return json(200, {
            id: 'ws-new',
            branchName: 'agent/new',
            repositoryPath: body.repositoryPath,
            baseBranch: body.baseBranch
          });
        }
        if (url === '/api/workspaces') return json(200, [workspace, workspaceB]);
        if (url === '/api/entry-policies') return json(200, []);
        if (url === '/api/tasks' && options?.method === 'POST') {
          const body = JSON.parse(options.body);
          taskPayloads.push(body);
          return json(200, { runId: 'run-direct' });
        }
        if (url === '/api/entry-routes/preview')
          return json(200, {
            ruleCode: 'DEFAULT',
            templateId: null,
            routedKind: 'CODE',
            reasons: ['按入口类型选择兼容流程']
          });
        if (url === '/api/model-connections') return json(200, connections);
        if (url === '/api/my/agents') return json(200, []);
        if (url === '/api/task-ideas/draft' && options?.method === 'POST') {
          draftPayloads.push(JSON.parse(options.body));
          return json(200, draft);
        }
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
          const title = nextCandidateTitles[index] ?? `候选计划 ${id}`;
          const created = readyCandidate(id, body, title);
          candidatesById.set(id, created);
          return json(200, created);
        }
        const runMatch = url.match(/^\/api\/plan-candidates\/([^/]+)\/runs$/);
        if (runMatch && options?.method === 'POST') {
          const body = JSON.parse(options.body);
          const index = runPayloads.length;
          runPayloads.push({ candidateId: runMatch[1], body });
          const gate = runGates[index];
          if (gate) {
            const outcome = await gate.promise;
            return json(outcome.status, outcome.body);
          }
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

  it('TaskIdeaDialog：自有整理 + 自有执行，打开候选零外呼且确认运行保留自有连接', async () => {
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
    // 执行模型与整理方式都显式选择自有连接；不再存在任何内置模拟模型入口。
    await user.click(screen.getByRole('combobox', { name: '执行模型' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    await user.click(screen.getByRole('combobox', { name: '整理方式' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));

    await waitFor(() => expect(planPayloads).toHaveLength(1));
    expect(planPayloads[0].input).toMatchObject({
      planningModelMode: 'LOCAL',
      modelConnectionId: null,
      fileScopes: ['sort.js']
    });
    expect(await screen.findByRole('button', { name: '确认并创建运行' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0]).toMatchObject({
      candidateId: 'cand-1',
      body: { modelMode: 'user', modelConnectionId: 'conn-1' }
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
      planningModelMode: 'LOCAL',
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
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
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
      planningModelMode: 'LOCAL',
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

  it('B3 候选确认保留并透传 maxReportedTokens：Token 上限单独生效，费用预算留空', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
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
    await user.click(screen.getByRole('button', { name: /高级预算调优/ }));
    await user.type(screen.getByLabelText('已报告 Token 上限'), '321');
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));

    const dialog = await screen.findByRole('dialog');
    const tokenField = within(dialog).getByLabelText('已报告 Token 上限');
    expect(tokenField).toHaveValue(321);
    await user.click(within(dialog).getByRole('button', { name: '确认并创建运行' }));

    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0].body).toMatchObject({
      modelMode: 'user',
      modelConnectionId: 'conn-1',
      maxReportedTokens: 321,
      maxCostMicros: null
    });
  });

  it('B3 候选确认同时透传 Token 上限与费用硬预算', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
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
    await user.click(screen.getByRole('button', { name: /高级预算调优/ }));
    await user.type(screen.getByLabelText('已报告 Token 上限'), '432');
    await user.type(screen.getByLabelText('费用硬预算（微单位）'), '900000');
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('已报告 Token 上限')).toHaveValue(432);
    await user.click(within(dialog).getByRole('button', { name: '确认并创建运行' }));

    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0].body).toMatchObject({
      maxReportedTokens: 432,
      maxCostMicros: 900000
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
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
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

    // 1. 首次打开，请求 A 在途。
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));
    await waitFor(() => expect(planPayloads).toHaveLength(1));
    const draftKeyA = planPayloads[0].draftKey;

    // 2. A 未返回即关闭弹窗，重开后再发起请求 B。
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByText('执行计划草稿')).toBeNull());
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

  it('B1 真实 TaskComposer 选 BYOK 执行模型后点「整理想法」：自动整理走 LOCAL、候选首开走本地规则、确认运行保留 BYOK，仅显式选自有整理才外呼', async () => {
    const user = userEvent.setup({ delay: null });
    const onCreated = vi.fn();
    renderWithProviders(<TaskComposer onCreated={onCreated} />);

    await user.click(await screen.findByRole('button', { name: /未选择模型连接/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );

    // 1. 带着非空想法与 BYOK 执行连接打开「整理想法」：自动整理必须是 LOCAL + null（零付费外呼）。
    await user.click(screen.getByRole('button', { name: /整理想法/ }));
    await waitFor(() => expect(draftPayloads).toHaveLength(1));
    expect(draftPayloads[0]).toMatchObject({
      idea: '制作可单步演示的冒泡排序网页',
      mode: 'LOCAL',
      modelConnectionId: null
    });
    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();

    // 2. 用户显式把「整理方式」切到自有连接并点「重新整理」，才会发起付费整理请求。
    await user.click(screen.getByRole('combobox', { name: '整理方式' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    await user.click(screen.getByRole('button', { name: '重新整理' }));
    await waitFor(() => expect(draftPayloads).toHaveLength(2));
    expect(draftPayloads[1]).toMatchObject({
      idea: '制作可单步演示的冒泡排序网页',
      mode: 'USER',
      modelConnectionId: 'conn-1'
    });

    // 3. 关闭再重开「整理想法」：整理方式复位为 LOCAL，再次自动整理仍零外呼。
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByText('可编辑草稿')).toBeNull());
    await user.click(screen.getByRole('button', { name: /整理想法/ }));
    await waitFor(() => expect(draftPayloads).toHaveLength(3));
    expect(draftPayloads[2]).toMatchObject({
      mode: 'LOCAL',
      modelConnectionId: null
    });

    // 4. 点「生成执行计划草稿」：候选首开走本地规则（0 外呼），确认运行完整保留原 BYOK 执行连接 conn-1。
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));
    await waitFor(() => expect(planPayloads).toHaveLength(1));
    expect(planPayloads[0].input).toMatchObject({
      planningModelMode: 'LOCAL',
      modelConnectionId: null
    });

    await user.click(await screen.findByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0]).toMatchObject({
      candidateId: 'cand-1',
      body: { modelMode: 'user', modelConnectionId: 'conn-1' }
    });
    expect(onCreated).toHaveBeenCalledWith('run-from-cand-1');
  });

  it('M1 确认创建运行迟到竞态（成功路径）：A 确认在途→关闭→打开 B→A 迟到成功，B 保持打开无导航，随后确认 B 指向 B', async () => {
    const user = userEvent.setup({ delay: null });
    const onCreated = vi.fn();
    const runGateA = deferred();
    const runGateB = deferred();
    runGates = [runGateA, runGateB];
    nextCandidateTitles = ['计划 A 节点', '计划 B 节点'];

    renderWithProviders(<TaskComposer onCreated={onCreated} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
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

    // 1. 打开 A 并点击确认创建运行，保持请求在途。
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));
    expect(await screen.findByText('计划 A 节点')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0].candidateId).toBe('cand-1');

    // 2. 在 A 确认未返回时关闭弹窗，重开得到 B。
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByText('执行计划草稿')).toBeNull());
    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));
    expect(await screen.findByText('计划 B 节点')).toBeInTheDocument();

    // 3. 释放 A 迟到成功：服务端 A 的运行不受影响，但前端绝不能关闭 B 或导航到 A。
    await act(async () => {
      runGateA.resolve({ status: 200, body: { runId: 'run-from-A', workspaceId: 'ws-1' } });
    });
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByText('计划 B 节点')).toBeInTheDocument();

    // 4. 在 B 中确认创建运行：必须提交给 cand-2 并导航到 B。
    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(2));
    expect(runPayloads[1].candidateId).toBe('cand-2');
    await act(async () => {
      runGateB.resolve({ status: 200, body: { runId: 'run-from-B', workspaceId: 'ws-1' } });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(onCreated).toHaveBeenCalledWith('run-from-B');
  });

  it('M1 确认创建运行迟到竞态（失败路径）：A 确认在途→关闭→打开 B→A 迟到失败，B 无旧错误且仍可正常确认 B', async () => {
    const user = userEvent.setup({ delay: null });
    const onCreated = vi.fn();
    const runGateA = deferred();
    const runGateB = deferred();
    runGates = [runGateA, runGateB];
    nextCandidateTitles = ['计划 A 节点', '计划 B 节点'];

    renderWithProviders(<TaskComposer onCreated={onCreated} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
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
    expect(await screen.findByText('计划 A 节点')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByText('执行计划草稿')).toBeNull());
    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));
    expect(await screen.findByText('计划 B 节点')).toBeInTheDocument();

    // 释放 A 迟到失败：既不写入 Dialog B 的本地 error，也不经由 plan.error 透传到 B。
    await act(async () => {
      runGateA.resolve({ status: 500, body: { message: '候选 A 确认超时失败' } });
    });
    expect(screen.getByText('计划 B 节点')).toBeInTheDocument();
    expect(screen.queryByText(/候选 A 确认超时失败/)).toBeNull();
    expect(onCreated).not.toHaveBeenCalled();

    // 确认 B 仍正常指向 cand-2 并完成导航。
    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(2));
    expect(runPayloads[1].candidateId).toBe('cand-2');
    await act(async () => {
      runGateB.resolve({ status: 200, body: { runId: 'run-from-B', workspaceId: 'ws-1' } });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('run-from-B'));
  });

  it('M1 条件挂载卸载竞态（整理想法入口）：A 确认在途→关闭并卸载 A→重开 B→A 迟到成功，父级 onCreated 仍为 0、B 保持可见，再确认 B 仅收到 B', async () => {
    const user = userEvent.setup({ delay: null });
    const onCreated = vi.fn();
    const runGateA = deferred();
    const runGateB = deferred();
    runGates = [runGateA, runGateB];
    nextCandidateTitles = ['整理候选 A 节点', '整理候选 B 节点'];

    renderWithProviders(
      <TaskIdeaDialog
        open
        initialIdea="制作可单步演示的冒泡排序网页"
        onClose={() => {}}
        onCreated={onCreated}
      />
    );

    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();
    // 执行模型必须显式选择自有连接；随后每次生成候选都保留该连接。
    await user.click(screen.getByRole('combobox', { name: '执行模型' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));

    // 1. 从「整理想法」打开条件挂载的候选弹窗 A，并点击确认创建运行使请求保持在途。
    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));
    expect(await screen.findByText('整理候选 A 节点')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(1));
    expect(runPayloads[0].candidateId).toBe('cand-1');

    // 2. 点击候选弹窗的「关闭」直接卸载 A，再打开新的候选弹窗 B。
    const closeButtons = screen.getAllByRole('button', { name: '关闭' });
    await user.click(closeButtons[closeButtons.length - 1]);
    await waitFor(() => expect(screen.queryByText('执行计划草稿')).toBeNull());

    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));
    expect(await screen.findByText('整理候选 B 节点')).toBeInTheDocument();

    // 3. 释放已卸载实例 A 的迟到成功响应：卸载清理已作废 A 会话，父级 onCreated 必须保持 0 次，B 保持可见。
    await act(async () => {
      runGateA.resolve({ status: 200, body: { runId: 'run-from-A', workspaceId: 'ws-1' } });
    });
    expect(onCreated).toHaveBeenCalledTimes(0);
    expect(screen.getByText('整理候选 B 节点')).toBeInTheDocument();

    // 4. 在 B 中确认创建运行：请求目标为 cand-2，父级仅收到 B 的运行 ID。
    await user.click(screen.getByRole('button', { name: '确认并创建运行' }));
    await waitFor(() => expect(runPayloads).toHaveLength(2));
    expect(runPayloads[1].candidateId).toBe('cand-2');
    await act(async () => {
      runGateB.resolve({ status: 200, body: { runId: 'run-from-B', workspaceId: 'ws-1' } });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(onCreated).toHaveBeenCalledWith('run-from-B');
  });

  it('M3 项1 同一授权值贯穿直建与候选确认：工作区 A 勾选后两路载荷均为 true 且候选 READY 如实展示', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    const rag = screen.getByRole('checkbox', { name: /授权运行期知识库向量检索/ });
    await user.click(rag);
    expect(rag).toBeChecked();
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    expect(screen.getByRole('button', { name: /我的模型/ })).toBeInTheDocument();
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );
    await user.click(screen.getByRole('button', { name: /高级运行配置/ }));
    await user.type(
      screen.getByLabelText('验收条件（每行一条，可选）'),
      '输入 5,1,4,2,8 后显示升序结果'
    );
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));
    await waitFor(() => expect(planPayloads).toHaveLength(1));
    expect(planPayloads[0].input).toMatchObject({
      workspaceId: 'ws-1',
      runtimeRagEnabled: true
    });
    expect(await screen.findByTestId('plan-runtime-rag')).toHaveTextContent(
      '本次运行已授权运行期知识库向量检索'
    );
  });

  it('M3 项1 工作区 A 勾选后直建载荷同样为 true，与候选确认共用同一归一化授权值', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.click(screen.getByRole('checkbox', { name: /授权运行期知识库向量检索/ }));
    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );
    await user.click(screen.getByRole('button', { name: /高级运行配置/ }));
    await user.click(screen.getByRole('checkbox', { name: '先审阅计划再运行' }));
    await user.click(screen.getByRole('button', { name: '开始运行' }));
    await waitFor(() => expect(taskPayloads).toHaveLength(1));
    expect(taskPayloads[0]).toMatchObject({ workspaceId: 'ws-1', runtimeRagEnabled: true });
  });

  it('M3 项1 切换工作区后授权清零：未重新勾选时直建载荷为 false', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    const rag = screen.getByRole('checkbox', { name: /授权运行期知识库向量检索/ });
    await user.click(rag);
    expect(rag).toBeChecked();

    await user.click(screen.getByRole('button', { name: /agent\/work-1/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-2/ }));
    expect(screen.getByRole('checkbox', { name: /授权运行期知识库向量检索/ })).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );
    await user.click(screen.getByRole('button', { name: /高级运行配置/ }));
    await user.click(screen.getByRole('checkbox', { name: '先审阅计划再运行' }));
    await user.click(screen.getByRole('button', { name: '开始运行' }));
    await waitFor(() => expect(taskPayloads).toHaveLength(1));
    expect(taskPayloads[0]).toMatchObject({ workspaceId: 'ws-2', runtimeRagEnabled: false });
  });

  it('M3 项1 移除工作区与新建工作区均清零授权，候选载荷不得沿用 A 的外呼许可', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer onCreated={() => {}} />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    const ragLabel = /授权运行期知识库向量检索/;
    await user.click(screen.getByRole('checkbox', { name: ragLabel }));
    await user.click(screen.getByRole('button', { name: /agent\/work-1/ }));
    await user.click(await screen.findByRole('menuitem', { name: '不使用工作区' }));
    expect(screen.queryByRole('checkbox', { name: ragLabel })).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.click(screen.getByRole('checkbox', { name: ragLabel }));
    expect(screen.getByRole('checkbox', { name: ragLabel })).toBeChecked();

    await user.click(screen.getByRole('button', { name: /agent\/work-1/ }));
    await user.click(await screen.findByRole('menuitem', { name: '新建工作区' }));
    await user.type(screen.getByLabelText('本地仓库目录'), 'D:/repos/new-workspace');
    await user.click(screen.getByRole('button', { name: '创建独立分支和工作区' }));
    await waitFor(() => expect(screen.queryByLabelText('本地仓库目录')).not.toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: ragLabel })).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: /未选择模型连接/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );
    await user.click(screen.getByRole('button', { name: /高级运行配置/ }));
    await user.type(
      screen.getByLabelText('验收条件（每行一条，可选）'),
      '输入 5,1,4,2,8 后显示升序结果'
    );
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));
    await waitFor(() => expect(planPayloads).toHaveLength(1));
    expect(planPayloads[0].input).toMatchObject({
      workspaceId: 'ws-new',
      runtimeRagEnabled: false
    });
    expect(await screen.findByTestId('plan-runtime-rag')).toHaveTextContent(
      '本次运行未授权运行期知识库向量检索'
    );
  });
});
