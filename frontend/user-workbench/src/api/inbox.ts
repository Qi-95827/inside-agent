/**
 * 跨运行「待我确认」只读聚合接口（V9 Phase 3D）。
 *
 * <p>响应字段严格限定为概要设计 §5.1 的最小白名单：服务端不会返回原始参数、裁决理由、
 * 补充答复与 Git 远端地址，因此前端也不需要任何脱敏兜底——只展示 `titleSummary`。
 *
 * <p>该查询挂 `['inbox']` 键，受既有 `AuthGate` 换号清空全部非 `auth` 缓存机制保护；
 * 失败时由顶栏静默降级为纯任务清单，不制造假告警。
 */

import { get } from './client';

export type InboxItemType = 'TOOL_APPROVAL' | 'SUPPLEMENT' | 'GIT_DELIVERY';
export type InboxTargetType = 'RUN' | 'WORKSPACE';

export interface InboxCounts {
  TOOL_APPROVAL: number;
  SUPPLEMENT: number;
  GIT_DELIVERY: number;
}

export interface InboxItem {
  id: string;
  itemType: InboxItemType;
  resourceId: string;
  titleSummary: string;
  status: string;
  riskLevel: 'HIGH' | 'MEDIUM' | null;
  createdAt: string;
  expiresAt: string | null;
  targetType: InboxTargetType;
  targetId: string;
  targetRoute: string;
}

export interface InboxResponse {
  schemaVersion: number;
  totalCount: number;
  countsByType: InboxCounts;
  limit: number;
  offset: number;
  hasMore: boolean;
  items: InboxItem[];
}

export interface InboxRequestOptions {
  signal?: AbortSignal;
}

export const inboxApi = {
  /** 读取当前会话有权查看的待确认事项（服务端已先鉴权过滤再计数分页）。 */
  get: (options?: InboxRequestOptions): Promise<InboxResponse> =>
    get('/inbox', options) as Promise<InboxResponse>
};

export default inboxApi;
