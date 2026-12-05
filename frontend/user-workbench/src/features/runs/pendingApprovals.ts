/**
 * 待审批节点的唯一权威推导（V9 Phase 3C）。
 *
 * <p>「待审批」只看 `GET /runs/{runId}/tool-approvals` 里 `status === 'PENDING'` 的真实记录：
 * - 裁决完成（`APPROVED` / `APPROVED_WITH_EDITED_ARGS` / `REJECTED` / `EXPIRED`）后立即退出；
 * - `DYNAMIC_APPROVAL` 实时帧与落库记录只是「已经发生的裁决证据」，**绝不**充当待审批触发器。
 */

/** 审批记录的最小形状；服务端字段全部可选，避免历史响应缺字段时抛错。 */
export interface ApprovalLike {
  status?: string | null;
  nodeId?: string | null;
}

/** 从审批记录中推导需要高亮的节点 ID 集合。 */
export function pendingApprovalNodeIds(approvals: ApprovalLike[] | null | undefined): Set<string> {
  const ids = new Set<string>();
  for (const approval of approvals ?? []) {
    if (approval?.status === 'PENDING' && approval.nodeId) ids.add(approval.nodeId);
  }
  return ids;
}
