/**
 * 顶栏「需关注的任务」清单的纯计算逻辑。
 *
 * <p>这里不发起请求、不读 React 状态：只把 `GET /api/tasks` 返回的任务行按既有 7 态归类、
 * 排除已归档、按时间倒序并截断到上限，避免把“关注列表”的实现散落进组件里。
 * 红点计数与列表条数都从同一份结果推导，保证角标与列表 100% 一致。
 */

/** 待人工处理：必须由用户点一下才能继续（4 态）。 */
export const ACTION_REQUIRED_STATUSES = [
  'WAITING_TOOL_APPROVAL',
  'PAUSED',
  'BLOCKED',
  'AWAITING_REVIEW'
] as const;

/** 异常需关注：不需要审批，但用户应尽快查看（3 态）。 */
export const ABNORMAL_STATUSES = ['FAILED', 'LIMITED', 'INTERRUPTED'] as const;

/** 关注列表最多展示条数；超出时必须在界面上如实说明。 */
export const ATTENTION_LIST_LIMIT = 8;

const ACTION_REQUIRED_SET = new Set<string>(ACTION_REQUIRED_STATUSES);
const ABNORMAL_SET = new Set<string>(ABNORMAL_STATUSES);
/** 全部 7 态：与 Phase 1 之前顶栏红点的判定集合完全一致。 */
export const ATTENTION_STATUSES = new Set<string>([
  ...ACTION_REQUIRED_STATUSES,
  ...ABNORMAL_STATUSES
]);

/** 任务行只依赖这些字段；缺失字段按空值容错，绝不抛出。 */
export interface AttentionTaskRow {
  id?: string | null;
  runId?: string | null;
  goal?: string | null;
  status?: string | null;
  taskStatus?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
  archived?: boolean | null;
}

export interface AttentionTask {
  id: string;
  runId: string | null;
  status: string;
  goal: string;
  /** 用于排序与展示的时间（毫秒）；缺失或非法时为 0。 */
  updatedAt: number;
  /** 安全跳转路径：缺 `runId` 时回退 `/runs`，绝不拼出 `/runs/undefined`。 */
  route: string;
}

export interface AttentionGroups {
  /** 已按上限截断的「待人工处理」组。 */
  actionRequired: AttentionTask[];
  /** 已按剩余配额截断的「异常需关注」组。 */
  abnormal: AttentionTask[];
  /** 未截断的关注任务总数（红点与文案使用同一个数）。 */
  totalCount: number;
  /** 当前实际展示的条数。 */
  visibleCount: number;
  /** 是否因为超过上限而截断。 */
  truncated: boolean;
}

function toTimestamp(row: AttentionTaskRow): number {
  const raw = row.updatedAt || row.createdAt;
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** 运行跳转路径：只接受非空字符串 `runId`，其余一律回退运行列表。 */
export function attentionRoute(runId?: string | null): string {
  const trimmed = typeof runId === 'string' ? runId.trim() : '';
  return trimmed ? `/runs/${encodeURIComponent(trimmed)}` : '/runs';
}

function toAttentionTask(row: AttentionTaskRow, status: string): AttentionTask {
  const runId = typeof row.runId === 'string' && row.runId.trim() ? row.runId : null;
  return {
    id: String(row.id ?? row.runId ?? `${status}:${row.goal ?? ''}`),
    runId,
    status,
    goal: typeof row.goal === 'string' ? row.goal : '',
    updatedAt: toTimestamp(row),
    route: attentionRoute(runId)
  };
}

/**
 * 把任务行归类为「待人工处理」与「异常需关注」两组。
 *
 * <p>排序规则：`updatedAt || createdAt` 降序；截断规则：优先填满「待人工处理」，
 * 剩余配额给「异常需关注」，两组合计不超过 `limit`；`limit` 只影响展示，不影响 `totalCount`。
 */
export function splitAttentionTasks(
  rows: AttentionTaskRow[] | null | undefined,
  limit: number = ATTENTION_LIST_LIMIT
): AttentionGroups {
  const safeLimit = Math.max(0, Math.trunc(limit));
  const collected: AttentionTask[] = [];

  for (const row of rows ?? []) {
    if (!row || row.archived) continue;
    const status = row.taskStatus || row.status || '';
    if (!ATTENTION_STATUSES.has(status)) continue;
    collected.push(toAttentionTask(row, status));
  }

  collected.sort((left, right) => right.updatedAt - left.updatedAt);
  const actionRequired = collected.filter(item => ACTION_REQUIRED_SET.has(item.status));
  const abnormal = collected.filter(item => ABNORMAL_SET.has(item.status));

  const visibleActionRequired = actionRequired.slice(0, safeLimit);
  const remaining = safeLimit - visibleActionRequired.length;
  const visibleAbnormal = abnormal.slice(0, Math.max(0, remaining));
  const totalCount = actionRequired.length + abnormal.length;
  const visibleCount = visibleActionRequired.length + visibleAbnormal.length;

  return {
    actionRequired: visibleActionRequired,
    abnormal: visibleAbnormal,
    totalCount,
    visibleCount,
    truncated: totalCount > visibleCount
  };
}
