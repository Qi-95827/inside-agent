/**
 * 待审批节点推导测试（V9 Phase 3C）。
 *
 * <p>「待审批」只能由真实 `PENDING` 记录驱动；裁决后立即退出，`DYNAMIC_APPROVAL` 记录本身不算待审。
 */

import { describe, expect, it } from 'vitest';
import { pendingApprovalNodeIds } from './pendingApprovals';

describe('pendingApprovalNodeIds', () => {
  it('只收集 PENDING 且有 nodeId 的记录', () => {
    const ids = pendingApprovalNodeIds([
      { status: 'PENDING', nodeId: 'a' },
      { status: 'APPROVED', nodeId: 'b' },
      { status: 'APPROVED_WITH_EDITED_ARGS', nodeId: 'c' },
      { status: 'REJECTED', nodeId: 'd' },
      { status: 'EXPIRED', nodeId: 'e' },
      { status: 'PENDING', nodeId: null }
    ]);
    expect([...ids]).toEqual(['a']);
  });

  it('空值、缺字段与重复记录安全处理', () => {
    expect(pendingApprovalNodeIds(null)).toEqual(new Set());
    expect(pendingApprovalNodeIds(undefined)).toEqual(new Set());
    expect(pendingApprovalNodeIds([{}, { status: null }])).toEqual(new Set());
    expect([
      ...pendingApprovalNodeIds([
        { status: 'PENDING', nodeId: 'a' },
        { status: 'PENDING', nodeId: 'a' }
      ])
    ]).toEqual(['a']);
  });
});
