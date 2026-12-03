import { afterEach, describe, expect, it, vi } from 'vitest';
import { tasksApi } from './tasks';
import { get } from './client';

vi.mock('./client', () => ({ get: vi.fn(), post: vi.fn() }));

const mockedGet = vi.mocked(get);

describe('tasksApi.entryRoute 归一化', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('200 空体解析出的 {} 归一为 null，用于展示“早期无记录”', async () => {
    mockedGet.mockResolvedValue({});
    await expect(tasksApi.entryRoute('task-1')).resolves.toBeNull();
    expect(mockedGet).toHaveBeenCalledWith('/tasks/task-1/entry-route');
  });

  it('null 与缺少 TASK_ID 的响应同样归一为 null', async () => {
    mockedGet.mockResolvedValue(null);
    await expect(tasksApi.entryRoute('task-1')).resolves.toBeNull();

    mockedGet.mockResolvedValue({ ROUTE_CODE: 'X' });
    await expect(tasksApi.entryRoute('task-1')).resolves.toBeNull();
  });

  it('正常行原样返回，路径参数做编码', async () => {
    const row = { TASK_ID: 'task/1', RULE_CODE: 'CODE_AUTHORIZED_WRITE_RULE' };
    mockedGet.mockResolvedValue(row);
    await expect(tasksApi.entryRoute('task/1')).resolves.toEqual(row);
    expect(mockedGet).toHaveBeenCalledWith('/tasks/task%2F1/entry-route');
  });

  it('HTTP 错误继续抛出，交给调用方展示 ApiError', async () => {
    const failure = new Error('403 无权访问该任务');
    mockedGet.mockRejectedValue(failure);
    await expect(tasksApi.entryRoute('task-1')).rejects.toBe(failure);
  });
});
