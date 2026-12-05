/**
 * 交接光点水位与消歧纯逻辑测试（V9 Phase 3C，闭环 B1 / Minor 2）。
 *
 * <p>重点不是「能不能播」，而是「什么时候必须不播」：历史回放、重复 runSeq、
 * 缺失/非法 lastEventSeq、REUSED 上游、多上游汇入、一上游多下游的兄弟边。
 */

import { describe, expect, it } from 'vitest';
import {
  PendingHandoffResolver,
  PulseWatermark,
  resolvePulseEdgeId,
  type ExecutionEdgeLike,
  type ExecutionNodeLike
} from './handoffPulse';

const edges: ExecutionEdgeLike[] = [
  { fromNodeId: 'a', toNodeId: 'b' },
  { fromNodeId: 'a', toNodeId: 'c' },
  { fromNodeId: 'b', toNodeId: 'd' },
  { fromNodeId: 'x', toNodeId: 'd' }
];

const completedNodes: ExecutionNodeLike[] = [
  { id: 'a', status: 'COMPLETED' },
  { id: 'b', status: 'COMPLETED' },
  { id: 'c', status: 'COMPLETED' },
  { id: 'x', status: 'COMPLETED' },
  { id: 'd', status: 'PENDING' }
];

describe('resolvePulseEdgeId · 入度唯一消歧', () => {
  it('唯一入边且上游 COMPLETED：返回该边', () => {
    expect(resolvePulseEdgeId({ nodeId: 'b', edges, nodes: completedNodes })).toBe('a:b');
  });

  it('一上游多下游：只播目标边，绝不误播兄弟边', () => {
    expect(resolvePulseEdgeId({ nodeId: 'c', edges, nodes: completedNodes })).toBe('a:c');
    expect(resolvePulseEdgeId({ nodeId: 'b', edges, nodes: completedNodes })).toBe('a:b');
  });

  it('多上游汇入：无法证明对应哪条入边，宁缺毋滥返回 null', () => {
    expect(resolvePulseEdgeId({ nodeId: 'd', edges, nodes: completedNodes })).toBeNull();
  });

  it('上游为 REUSED 时不播（复用历史结果，本轮未重新执行）', () => {
    const nodes = completedNodes.map(node =>
      node.id === 'a' ? { ...node, status: 'REUSED' } : node
    );
    expect(resolvePulseEdgeId({ nodeId: 'b', edges, nodes })).toBeNull();
  });

  it('上游缺失、上游非 COMPLETED、无目标节点或目标无边时都不播', () => {
    expect(resolvePulseEdgeId({ nodeId: 'b', edges, nodes: [] })).toBeNull();
    expect(
      resolvePulseEdgeId({
        nodeId: 'b',
        edges,
        nodes: completedNodes.map(node => (node.id === 'a' ? { ...node, status: 'FAILED' } : node))
      })
    ).toBeNull();
    expect(resolvePulseEdgeId({ nodeId: null, edges, nodes: completedNodes })).toBeNull();
    expect(resolvePulseEdgeId({ nodeId: 'nobody', edges, nodes: completedNodes })).toBeNull();
    // 边存在但缺少 fromNodeId：无法拼出边 ID。
    expect(
      resolvePulseEdgeId({
        nodeId: 'b',
        edges: [{ fromNodeId: null, toNodeId: 'b' }],
        nodes: completedNodes
      })
    ).toBeNull();
  });
});

describe('PulseWatermark · 连接代际与新鲜水位', () => {
  it('每次新建连接都重置水位，取得前全部事件静默', () => {
    const watermark = new PulseWatermark();
    watermark.beginConnection();
    expect(watermark.baselineSeq).toBeNull();
    expect(watermark.accept({ runSeq: 1, nodeId: 'b' })).toBeNull();

    watermark.commitBaseline(watermark.epoch, { runId: 'run-1', lastEventSeq: 0 }, 'run-1', true);
    expect(watermark.baselineSeq).toBe(0);
    expect(watermark.accept({ runSeq: 1, nodeId: 'b' })).toEqual({ runSeq: 1, nodeId: 'b' });

    // 断线重连：新代际水位再次清空，旧序号不再生效。
    const epoch = watermark.beginConnection();
    expect(watermark.baselineSeq).toBeNull();
    expect(watermark.accept({ runSeq: 2, nodeId: 'c' })).toBeNull();
    expect(
      watermark.commitBaseline(epoch, { runId: 'run-1', lastEventSeq: 2 }, 'run-1', true)
    ).toBe(true);
  });

  it('显式 lastEventSeq: 0 可启用脉冲（正例）', () => {
    const watermark = new PulseWatermark();
    const epoch = watermark.beginConnection();
    const ok = watermark.commitBaseline(epoch, { runId: 'run-1', lastEventSeq: 0 }, 'run-1', true);
    expect(ok).toBe(true);
    expect(watermark.accept({ runSeq: 3, nodeId: 'b' })).toEqual({ runSeq: 3, nodeId: 'b' });
  });

  it.each([
    ['字段缺失', {}],
    ['显式 undefined', { lastEventSeq: undefined }],
    ['null', { lastEventSeq: null }],
    ['字符串', { lastEventSeq: '12' }],
    ['小数', { lastEventSeq: 1.5 }],
    ['负数', { lastEventSeq: -1 }],
    ['NaN', { lastEventSeq: Number.NaN }]
  ])('缺失或非法 lastEventSeq（%s）保持静默，迟到历史交接播 0 次', (_label, view) => {
    const watermark = new PulseWatermark();
    const epoch = watermark.beginConnection();
    expect(watermark.commitBaseline(epoch, { runId: 'run-1', ...view }, 'run-1', true)).toBe(false);
    expect(watermark.baselineSeq).toBeNull();
    expect(watermark.accept({ runSeq: 5, nodeId: 'b' })).toBeNull();
  });

  it('视图缺失、runId 不一致、代际已过期或连接不活跃时都不锁定水位', () => {
    const watermark = new PulseWatermark();
    const epoch = watermark.beginConnection();
    expect(watermark.commitBaseline(epoch, null, 'run-1', true)).toBe(false);
    expect(
      watermark.commitBaseline(epoch, { runId: 'run-2', lastEventSeq: 3 }, 'run-1', true)
    ).toBe(false);
    expect(
      watermark.commitBaseline(epoch - 1, { runId: 'run-1', lastEventSeq: 3 }, 'run-1', true)
    ).toBe(false);
    expect(
      watermark.commitBaseline(epoch, { runId: 'run-1', lastEventSeq: 3 }, 'run-1', false)
    ).toBe(false);
    expect(watermark.baselineSeq).toBeNull();
  });

  it('水位取 max(新鲜 lastEventSeq, 建水位前观察到的最大 runSeq)', () => {
    const watermark = new PulseWatermark();
    const epoch = watermark.beginConnection();
    watermark.observeRunSeq(7);
    watermark.observeRunSeq(3);
    watermark.commitBaseline(epoch, { runId: 'run-1', lastEventSeq: 5 }, 'run-1', true);
    expect(watermark.baselineSeq).toBe(7);
    // 迟到的历史回放（<= 7）全部静默。
    expect(watermark.accept({ runSeq: 6, nodeId: 'b' })).toBeNull();
    expect(watermark.accept({ runSeq: 8, nodeId: 'b' })).toEqual({ runSeq: 8, nodeId: 'b' });
  });

  it('同一 runSeq 的重叠帧只消费一次', () => {
    const watermark = new PulseWatermark();
    const epoch = watermark.beginConnection();
    watermark.commitBaseline(epoch, { runId: 'run-1', lastEventSeq: 0 }, 'run-1', true);
    expect(watermark.accept({ runSeq: 9, nodeId: 'b' })).not.toBeNull();
    expect(watermark.accept({ runSeq: 9, nodeId: 'b' })).toBeNull();
    expect(watermark.pulsedCount).toBe(1);
  });

  it('reset 清空代际、水位与去重集合', () => {
    const watermark = new PulseWatermark();
    const epoch = watermark.beginConnection();
    watermark.commitBaseline(epoch, { runId: 'run-1', lastEventSeq: 0 }, 'run-1', true);
    watermark.accept({ runSeq: 1, nodeId: 'b' });
    watermark.reset();
    expect(watermark.epoch).toBe(0);
    expect(watermark.baselineSeq).toBeNull();
    expect(watermark.accept({ runSeq: 1, nodeId: 'b' })).toBeNull();
  });
});

describe('PendingHandoffResolver · 视图对齐与跨运行隔离（M2）', () => {
  it('事件先于视图刷新到达时先暂存，待同运行视图覆盖该 runSeq 后消歧并只播一次', () => {
    const resolver = new PendingHandoffResolver();
    resolver.enqueue('run-1', { runSeq: 10, nodeId: 'b' });
    expect(resolver.pendingCount).toBe(1);

    // 落后视图（lastEventSeq < 10，上游仍是 RUNNING）：绝不误丢，继续等待。
    expect(
      resolver.resolveAgainstView('run-1', {
        runId: 'run-1',
        lastEventSeq: 8,
        edges: [{ fromNodeId: 'a', toNodeId: 'b' }],
        nodes: [
          { id: 'a', status: 'RUNNING' },
          { id: 'b', status: 'PENDING' }
        ]
      })
    ).toEqual([]);
    expect(resolver.pendingCount).toBe(1);

    // 异运行视图即使序号更大也必须忽略。
    expect(
      resolver.resolveAgainstView('run-1', {
        runId: 'run-other',
        lastEventSeq: 99,
        edges: [{ fromNodeId: 'a', toNodeId: 'b' }],
        nodes: [
          { id: 'a', status: 'COMPLETED' },
          { id: 'b', status: 'RUNNING' }
        ]
      })
    ).toEqual([]);
    expect(resolver.pendingCount).toBe(1);

    // 权威视图追上（lastEventSeq >= 10 且上游 COMPLETED）：精准消歧并仅播一次。
    const freshView = {
      runId: 'run-1',
      lastEventSeq: 10,
      edges: [{ fromNodeId: 'a', toNodeId: 'b' }],
      nodes: [
        { id: 'a', status: 'COMPLETED' },
        { id: 'b', status: 'RUNNING' }
      ]
    };
    expect(resolver.resolveAgainstView('run-1', freshView)).toEqual([
      {
        runId: 'run-1',
        edgeId: 'a:b',
        runSeq: 10
      }
    ]);
    expect(resolver.pendingCount).toBe(0);
    // 后续视图刷新与同 runSeq 重复入队绝不再播。
    expect(resolver.resolveAgainstView('run-1', { ...freshView, lastEventSeq: 11 })).toEqual([]);
    resolver.enqueue('run-1', { runSeq: 10, nodeId: 'b' });
    expect(resolver.pendingCount).toBe(0);
  });

  it('一次权威视图刷新同时覆盖两个不同下游的合法交接时全部保留，各播一次不漏播', () => {
    const resolver = new PendingHandoffResolver();
    resolver.enqueue('run-1', { runSeq: 10, nodeId: 'b' });
    resolver.enqueue('run-1', { runSeq: 11, nodeId: 'c' });
    expect(resolver.pendingCount).toBe(2);

    const resolved = resolver.resolveAgainstView('run-1', {
      runId: 'run-1',
      lastEventSeq: 11,
      edges: [
        { fromNodeId: 'a', toNodeId: 'b' },
        { fromNodeId: 'a', toNodeId: 'c' }
      ],
      nodes: [
        { id: 'a', status: 'COMPLETED' },
        { id: 'b', status: 'RUNNING' },
        { id: 'c', status: 'RUNNING' }
      ]
    });
    expect(resolved).toEqual([
      { runId: 'run-1', edgeId: 'a:b', runSeq: 10 },
      { runId: 'run-1', edgeId: 'a:c', runSeq: 11 }
    ]);
    expect(resolver.pendingCount).toBe(0);
    // 再次刷新同一或更高序号不再重复返回。
    expect(
      resolver.resolveAgainstView('run-1', {
        runId: 'run-1',
        lastEventSeq: 12,
        edges: [
          { fromNodeId: 'a', toNodeId: 'b' },
          { fromNodeId: 'a', toNodeId: 'c' }
        ],
        nodes: [
          { id: 'a', status: 'COMPLETED' },
          { id: 'b', status: 'RUNNING' },
          { id: 'c', status: 'RUNNING' }
        ]
      })
    ).toEqual([]);
  });

  it('上游为 REUSED 时在权威视图覆盖后彻底消费，不再重复等待；切换运行清空队列', () => {
    const resolver = new PendingHandoffResolver();
    resolver.enqueue('run-1', { runSeq: 5, nodeId: 'b' });
    expect(
      resolver.resolveAgainstView('run-1', {
        runId: 'run-1',
        lastEventSeq: 5,
        edges: [{ fromNodeId: 'a', toNodeId: 'b' }],
        nodes: [
          { id: 'a', status: 'REUSED' },
          { id: 'b', status: 'RUNNING' }
        ]
      })
    ).toEqual([]);
    expect(resolver.pendingCount).toBe(0);

    // 切换运行前有未决事件：reset 后新运行绝不会消费旧事件。
    resolver.enqueue('run-1', { runSeq: 6, nodeId: 'b' });
    resolver.reset('run-2');
    expect(resolver.pendingCount).toBe(0);
    expect(
      resolver.resolveAgainstView('run-2', {
        runId: 'run-2',
        lastEventSeq: 10,
        edges: [{ fromNodeId: 'a', toNodeId: 'b' }],
        nodes: [
          { id: 'a', status: 'COMPLETED' },
          { id: 'b', status: 'RUNNING' }
        ]
      })
    ).toEqual([]);
  });
});
