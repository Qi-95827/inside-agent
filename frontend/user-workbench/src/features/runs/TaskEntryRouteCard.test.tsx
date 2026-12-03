import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TaskEntryRouteCard from './TaskEntryRouteCard';
import { tasksApi } from '../../api/tasks';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

function renderCard(taskId = 'task-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <TaskEntryRouteCard taskId={taskId} />
      </I18nProvider>
    </QueryClientProvider>
  );
}

const routeRow = {
  TASK_ID: 'task-1',
  RULE_CODE: 'CODE_AUTHORIZED_WRITE_RULE',
  REQUESTED_KIND: 'CODE',
  ROUTED_KIND: 'CODE',
  TEMPLATE_ID: 'workspace-change',
  TEMPLATE_VERSION: 1,
  EXPLANATION_JSON: JSON.stringify({
    reasons: ['入口为代码，要求工作区、显式写入和至少一个现有文件。'],
    warnings: ['模型原始回复不会进入评测数据集。']
  }),
  DECISION_SHA256: 'abcdef0123456789abcdef0123456789',
  CREATED_AT: '2026-12-03T04:00:00Z'
};

describe('TaskEntryRouteCard', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('默认折叠且不请求，展开后才按需拉取', async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(tasksApi, 'entryRoute').mockResolvedValue(null);
    renderCard();

    expect(spy).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '入口路由决策' }));

    await waitFor(() => expect(spy).toHaveBeenCalledWith('task-1'));
    expect(await screen.findByText('早期任务未记录路由决策。')).toBeInTheDocument();
  });

  it('正常解析路由行与解释 JSON', async () => {
    const user = userEvent.setup();
    vi.spyOn(tasksApi, 'entryRoute').mockResolvedValue(routeRow);
    renderCard();

    await user.click(screen.getByRole('button', { name: '入口路由决策' }));

    expect(await screen.findByText('CODE → CODE')).toBeInTheDocument();
    expect(screen.getByText('CODE_AUTHORIZED_WRITE_RULE')).toBeInTheDocument();
    expect(screen.getByText(/workspace-change/)).toBeInTheDocument();
    expect(screen.getByText(/入口为代码，要求工作区/)).toBeInTheDocument();
    expect(screen.getByText(/模型原始回复不会进入评测数据集/)).toBeInTheDocument();
  });

  it('解释 JSON 非法时安全容错，不抛出也不伪造依据', async () => {
    const user = userEvent.setup();
    vi.spyOn(tasksApi, 'entryRoute').mockResolvedValue({
      ...routeRow,
      EXPLANATION_JSON: '{not-json'
    });
    renderCard();

    await user.click(screen.getByRole('button', { name: '入口路由决策' }));

    expect(await screen.findByText('CODE → CODE')).toBeInTheDocument();
    expect(screen.queryByText('决策依据')).not.toBeInTheDocument();
    expect(screen.queryByText('提醒')).not.toBeInTheDocument();
  });

  it('HTTP 错误直接显示错误信息，不显示空记录提示', async () => {
    const user = userEvent.setup();
    vi.spyOn(tasksApi, 'entryRoute').mockRejectedValue(new Error('403 无权访问该任务'));
    renderCard();

    await user.click(screen.getByRole('button', { name: '入口路由决策' }));

    expect(await screen.findByText(/403 无权访问该任务/)).toBeInTheDocument();
    expect(screen.queryByText('早期任务未记录路由决策。')).not.toBeInTheDocument();
  });
});
