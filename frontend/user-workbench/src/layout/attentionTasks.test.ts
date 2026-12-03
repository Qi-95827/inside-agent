import { describe, expect, it } from 'vitest';
import {
  ACTION_REQUIRED_STATUSES,
  ABNORMAL_STATUSES,
  ATTENTION_LIST_LIMIT,
  attentionRoute,
  splitAttentionTasks,
  type AttentionTaskRow
} from './attentionTasks';

let sequence = 0;

/** 构造一行服务端任务投影：默认时间递增，便于断言排序。 */
function row(overrides: Partial<AttentionTaskRow> = {}): AttentionTaskRow {
  sequence += 1;
  return {
    id: `task-${sequence}`,
    runId: `run-${sequence}`,
    goal: `任务 ${sequence}`,
    taskStatus: 'PAUSED',
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
    archived: false,
    ...overrides
  };
}

describe('attentionTasks 关注清单分类', () => {
  it('覆盖全部 7 态并拆成 4 + 3 两组', () => {
    const rows = [...ACTION_REQUIRED_STATUSES, ...ABNORMAL_STATUSES].map(status =>
      row({ taskStatus: status })
    );
    const groups = splitAttentionTasks(rows);

    expect(groups.totalCount).toBe(7);
    expect(groups.actionRequired.map(item => item.status)).toEqual(
      [...ACTION_REQUIRED_STATUSES].reverse()
    );
    expect(groups.abnormal.map(item => item.status)).toEqual([...ABNORMAL_STATUSES].reverse());
    expect(groups.truncated).toBe(false);
  });

  it('排除已归档任务，且不再计数', () => {
    const groups = splitAttentionTasks([
      row({ taskStatus: 'FAILED' }),
      row({ taskStatus: 'PAUSED', archived: true })
    ]);
    expect(groups.totalCount).toBe(1);
    expect(groups.actionRequired).toEqual([]);
    expect(groups.abnormal.map(item => item.status)).toEqual(['FAILED']);
  });

  it('忽略非关注状态并兼容 taskStatus/status 两种字段', () => {
    const groups = splitAttentionTasks([
      row({ taskStatus: undefined, status: 'BLOCKED' }),
      row({ taskStatus: 'COMPLETED' }),
      row({ taskStatus: 'RUNNING' })
    ]);
    expect(groups.totalCount).toBe(1);
    expect(groups.actionRequired[0].status).toBe('BLOCKED');
  });

  it('按 updatedAt 降序，缺失时间时回退 createdAt', () => {
    const groups = splitAttentionTasks([
      row({ id: 'old', taskStatus: 'PAUSED', updatedAt: '2026-01-01T00:00:00Z' }),
      row({ id: 'new', taskStatus: 'PAUSED', updatedAt: '2026-03-01T00:00:00Z' }),
      row({
        id: 'fallback',
        taskStatus: 'BLOCKED',
        updatedAt: null,
        createdAt: '2026-02-01T00:00:00Z'
      })
    ]);
    expect(groups.actionRequired.map(item => item.id)).toEqual(['new', 'fallback', 'old']);
  });

  it('最多展示 8 条，优先分配给待人工处理组', () => {
    const rows = [
      ...Array.from({ length: 10 }, () => row({ taskStatus: 'PAUSED' })),
      ...Array.from({ length: 5 }, () => row({ taskStatus: 'FAILED' }))
    ];
    const groups = splitAttentionTasks(rows);

    expect(groups.totalCount).toBe(15);
    expect(groups.visibleCount).toBe(ATTENTION_LIST_LIMIT);
    expect(groups.actionRequired).toHaveLength(8);
    expect(groups.abnormal).toHaveLength(0);
    expect(groups.truncated).toBe(true);
  });

  it('待人工处理不足 8 条时用异常组补齐', () => {
    const rows = [
      ...Array.from({ length: 3 }, () => row({ taskStatus: 'AWAITING_REVIEW' })),
      ...Array.from({ length: 7 }, () => row({ taskStatus: 'FAILED' }))
    ];
    const groups = splitAttentionTasks(rows);

    expect(groups.actionRequired).toHaveLength(3);
    expect(groups.abnormal).toHaveLength(5);
    expect(groups.visibleCount).toBe(8);
    expect(groups.truncated).toBe(true);
  });

  it('缺少 runId 时回退运行列表，绝不拼出 /runs/undefined', () => {
    expect(attentionRoute('run-1')).toBe('/runs/run-1');
    expect(attentionRoute('  run-1  ')).toBe('/runs/run-1');
    expect(attentionRoute(null)).toBe('/runs');
    expect(attentionRoute(undefined)).toBe('/runs');
    expect(attentionRoute('   ')).toBe('/runs');

    const groups = splitAttentionTasks([row({ taskStatus: 'FAILED', runId: null })]);
    expect(groups.abnormal[0].route).toBe('/runs');
  });

  it('空输入返回空清单，不抛异常', () => {
    expect(splitAttentionTasks([]).totalCount).toBe(0);
    expect(splitAttentionTasks(null).totalCount).toBe(0);
    expect(splitAttentionTasks(undefined).truncated).toBe(false);
  });
});
