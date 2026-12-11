import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../../components/ToastProvider';
import AgentsPage from './AgentsPage';

vi.mock('../auth/AuthGate', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'ADMIN' } })
}));

vi.mock('../../layout/pageChrome', () => ({
  usePageChrome: () => {}
}));

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AgentsPage />
      </ToastProvider>
    </QueryClientProvider>
  );
}

/** 真实页头/空态入口：不 Mock AgentsPage 与 ComponentDialog。 */
describe('AgentsPage 新建与编辑弹窗', () => {
  let agents;
  let saved;

  beforeEach(() => {
    agents = [];
    saved = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf-token' });
        if (url === '/api/my/skills') return json(200, []);
        if (url === '/api/my/tools') return json(200, []);
        if (url === '/api/mcp-servers') return json(200, []);
        if (url === '/api/my/agents' && (!options || options.method === 'GET'))
          return json(200, agents);
        if (url === '/api/my/agents' && options?.method === 'POST') {
          saved.push(JSON.parse(options.body));
          return json(200, { id: 'created' });
        }
        if (url === '/api/my/skills' && options?.method === 'POST') {
          saved.push(JSON.parse(options.body));
          return json(200, { id: 'created-skill' });
        }
        return json(200, {});
      })
    );
  });

  it('页头与空态两处新建都能打开 Agent 弹窗且零崩溃', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: '新建 Agent' }).length).toBeGreaterThanOrEqual(2)
    );
    const buttons = screen.getAllByRole('button', { name: '新建 Agent' });
    await user.click(buttons[0]);
    expect(await screen.findByText('新建私有 Agent')).toBeInTheDocument();
    expect(screen.getByLabelText('权限角色')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: '关闭' }).at(-1));

    const again = await screen.findAllByRole('button', { name: '新建 Agent' });
    await user.click(again[again.length - 1]);
    expect(await screen.findByText('新建私有 Agent')).toBeInTheDocument();
  });

  it('Skill 与 Agent 交叉打开不残留上一类型字段', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    await user.click(await screen.findByRole('tab', { name: /Skill/ }));
    await user.click((await screen.findAllByRole('button', { name: '新建 Skill' }))[0]);
    expect(await screen.findByText('新建私有 Skill')).toBeInTheDocument();
    expect(screen.getByLabelText('Markdown 指导正文')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: '关闭' }).at(-1));

    await user.click(await screen.findByRole('tab', { name: /我的 Agent/ }));
    await user.click((await screen.findAllByRole('button', { name: '新建 Agent' }))[0]);
    expect(await screen.findByText('新建私有 Agent')).toBeInTheDocument();
    expect(screen.getByLabelText('权限角色')).toBeInTheDocument();
    expect(screen.queryByLabelText('Markdown 指导正文')).toBeNull();
  });

  it('缺可选数组的历史 Agent 记录可以打开且显示 0 个绑定', async () => {
    agents = [{ id: 'a1', name: '旧 Agent', status: 'DRAFT', currentVersion: 1 }];
    const user = userEvent.setup({ delay: null });
    renderPage();

    await user.click(await screen.findByRole('button', { name: '编辑' }));
    expect(await screen.findByText('编辑私有 Agent')).toBeInTheDocument();
    expect(screen.getAllByText('Skill 0').length).toBeGreaterThan(0);
    expect(screen.getAllByText('工具 0').length).toBeGreaterThan(0);
  });

  it('C2 右侧浮空详情片内嵌 4 层中性灰权限漏斗，未授予工具不标红', async () => {
    agents = [
      {
        id: 'a-funnel',
        name: '漏斗 Agent',
        status: 'DRAFT',
        currentVersion: 1,
        permissionRole: 'ANALYST',
        skills: [],
        tools: [],
        definitionRef: null
      }
    ];
    renderPage();
    expect(await screen.findByTestId('agent-floating-detail')).toBeInTheDocument();
    expect(screen.getByTestId('agent-funnel-layer-1')).toBeInTheDocument();
    expect(screen.getByTestId('agent-funnel-layer-4')).toBeInTheDocument();
    expect(screen.getByTestId('agent-floating-detail')).toHaveTextContent('中性灰');
  });

  it('新建 Agent 保存载荷纯净且默认 v2 协议', async () => {
    const user = userEvent.setup({ delay: null });
    renderPage();

    const buttons = await screen.findAllByRole('button', { name: '新建 Agent' });
    await user.click(buttons[0]);
    await user.type(await screen.findByLabelText('名称'), '排序分析员');
    await user.click(screen.getByRole('button', { name: '创建草稿' }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      name: '排序分析员',
      specProtocol: 'private-agent-v2',
      skills: [],
      tools: [],
      builtinTools: [],
      mcpTools: []
    });
    expect(saved[0].promptSections).toEqual({
      context: '',
      method: '',
      constraints: '',
      output: ''
    });
    for (const key of ['contentMd', 'executorKind', 'summary', 'inputContract']) {
      expect(saved[0]).not.toHaveProperty(key);
    }
  });
});
