/**
 * 交接光点脉冲的确定性状态机（V9 Phase 3C，闭环 B1 / M2 / Minor 2）。
 *
 * <p>后端 `RunEvent` 只有 `nodeId`、没有 `fromNodeId`，且 SSE 订阅会先注册再按 200 条分页
 * 回放历史事件、实时帧还会与回放交错，同时 `HANDOFF_ACCEPTED` 可能先于 REST 执行视图刷新到达。
 * 因此「播不播、播哪条边」由三段确定性防线共同决定：
 *
 * 1. **连接代际 + 新鲜水位（`PulseWatermark`）**：每次新建 `EventSource` 递增代际并把水位置空；
 *    `onopen` 后拉取一次同运行的新鲜执行视图，只有返回仍在同一代际、连接仍活跃、`runId` 一致
 *    且 `lastEventSeq` 是**显式非负整数**（`0` 合法；缺失/非法一律不兜底）时才锁定
 *    `baseline = max(lastEventSeq, 水位建立前已观察到的最大 runSeq)`；
 * 2. **等待权威视图覆盖该 `runSeq` 再消歧（`PendingHandoffResolver`）**：已过水位的实时事件
 *    不会因旧 REST 缓存仍显示上游 `RUNNING` 而永久丢弃；先按运行暂存，等同运行且
 *    `view.lastEventSeq >= event.runSeq` 的权威视图到达后再调用 `resolvePulseEdgeId` 消歧并登记
 *    已处理集合，保证只播一次、绝不跨运行串播；
 * 3. **入度唯一消歧（`resolvePulseEdgeId`）**：目标节点只有一条直接入边，且该唯一上游状态为
 *    `COMPLETED`（`REUSED` 表示复用历史结果、本轮未重新执行，明确不播）。
 *
 * <p>本文件是纯逻辑，不接触 React、DOM 或网络，便于把「历史回放不误播」「事件先于视图到达」
 * 「切换运行零串播」全部变成可执行断言。
 */

/** 一条实时 `HANDOFF_ACCEPTED` 的最小形状。 */
export interface HandoffPulseEvent {
  runSeq: number;
  nodeId: string;
}

/** 执行视图里的依赖边（只取消歧需要的两端）。 */
export interface ExecutionEdgeLike {
  fromNodeId?: string | null;
  toNodeId?: string | null;
}

/** 执行视图里的节点（只取消歧需要的 id 与状态）。 */
export interface ExecutionNodeLike {
  id?: string | null;
  status?: string | null;
}

/** 新鲜执行视图的最小形状；`lastEventSeq` 必须由后端显式给出。 */
export interface FreshExecutionViewLike {
  runId?: string | null;
  lastEventSeq?: unknown;
  edges?: ExecutionEdgeLike[] | null;
  nodes?: ExecutionNodeLike[] | null;
}

/** 消歧落定后的脉冲指令，显式绑定所属 `runId`。 */
export interface ResolvedHandoffPulse {
  runId: string;
  edgeId: string;
  runSeq: number;
}

/** 只有本轮真正执行完成的上游才允许播脉冲；`REUSED` 明确排除。 */
export const PULSE_UPSTREAM_STATUS = 'COMPLETED';

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 入度唯一消歧：返回应播放脉冲的边 ID（`${fromNodeId}:${toNodeId}`），无法确定时返回 null。
 *
 * <p>宁缺毋滥：多上游汇入、无目标节点、上游缺失或上游非 `COMPLETED` 时一律不播。
 */
export function resolvePulseEdgeId(input: {
  nodeId: string | null | undefined;
  edges: ExecutionEdgeLike[];
  nodes: ExecutionNodeLike[];
}): string | null {
  const { nodeId, edges, nodes } = input;
  if (!nodeId) return null;
  const incoming = (edges ?? []).filter(edge => edge?.toNodeId === nodeId);
  if (incoming.length !== 1) return null;
  const edge = incoming[0];
  const fromNodeId = edge?.fromNodeId;
  if (!fromNodeId) return null;
  const upstream = (nodes ?? []).find(node => node?.id === fromNodeId);
  if (!upstream || upstream.status !== PULSE_UPSTREAM_STATUS) return null;
  return `${fromNodeId}:${nodeId}`;
}

/**
 * 单次连接的脉冲水位与去重器。
 *
 * <p>每次新建 `EventSource` 调用一次 `beginConnection()`；`onopen` 后把新鲜视图交给
 * `commitBaseline()`。实例由调用方（hook 的 `useRef`）持有，切换运行或卸载时 `reset()`。
 */
export class PulseWatermark {
  private epochValue = 0;

  private baselineValue: number | null = null;

  private maxObservedSeq = 0;

  private readonly pulsedRunSeqs = new Set<number>();

  /** 当前连接代际（只增不减）。 */
  get epoch(): number {
    return this.epochValue;
  }

  /** 本连接已锁定的水位；`null` 表示本连接全程静默。 */
  get baselineSeq(): number | null {
    return this.baselineValue;
  }

  /** 已消费过的 `runSeq` 数量（测试与诊断用）。 */
  get pulsedCount(): number {
    return this.pulsedRunSeqs.size;
  }

  /** 新连接开始：代际 +1，水位与「建水位前最大 runSeq」归零。 */
  beginConnection(): number {
    this.epochValue += 1;
    this.baselineValue = null;
    this.maxObservedSeq = 0;
    return this.epochValue;
  }

  /** 水位建立前观察到的所有实时 `runSeq` 都要记入，防止 onopen 与 fetch 之间的帧被回放重复消费。 */
  observeRunSeq(runSeq: unknown): void {
    if (!isNonNegativeInteger(runSeq)) return;
    if (runSeq > this.maxObservedSeq) this.maxObservedSeq = runSeq;
  }

  /**
   * 用新鲜执行视图锁定水位。
   *
   * @param epoch 发起请求时的连接代际
   * @param view 新鲜视图；缺失或字段非法时返回 false 且保持 `null` 水位
   * @param runId 当前运行 ID，必须与视图一致
   * @param active 连接是否仍然活跃（同一代际且未被新连接取代）
   */
  commitBaseline(
    epoch: number,
    view: FreshExecutionViewLike | null | undefined,
    runId: string,
    active: boolean
  ): boolean {
    if (epoch !== this.epochValue || !active) return false;
    if (!view || view.runId !== runId) return false;
    const seq = view.lastEventSeq;
    // 严禁 `?? 0`：缺失/非法必须保持静默，只有后端显式返回的非负整数（含 0）才可启用。
    if (!isNonNegativeInteger(seq)) return false;
    this.baselineValue = Math.max(seq, this.maxObservedSeq);
    return true;
  }

  /** 消费一条实时 `HANDOFF_ACCEPTED`；水位未锁定、早于水位或重复 `runSeq` 时返回 null。 */
  accept(
    event: { runSeq?: unknown; nodeId?: unknown } | null | undefined
  ): HandoffPulseEvent | null {
    if (this.baselineValue == null) return null;
    const runSeq = event?.runSeq;
    const nodeId = event?.nodeId;
    if (!isNonNegativeInteger(runSeq) || runSeq <= this.baselineValue) {
      return null;
    }
    if (typeof nodeId !== 'string' || nodeId.length === 0) return null;
    if (this.pulsedRunSeqs.has(runSeq)) return null;
    this.pulsedRunSeqs.add(runSeq);
    return { runSeq, nodeId };
  }

  /** 切换运行 / 卸载时重置全部状态。 */
  reset(): void {
    this.epochValue = 0;
    this.baselineValue = null;
    this.maxObservedSeq = 0;
    this.pulsedRunSeqs.clear();
  }
}

/**
 * 视图对齐的交接脉冲消歧队列（闭环 M2）。
 *
 * <p>已通过水位的实时 `HANDOFF_ACCEPTED` 可能先于 REST 视图刷新到达：若当下视图
 * `lastEventSeq < event.runSeq`，先暂存等待同运行的新鲜视图覆盖该序号再消歧并登记已处理，
 * 避免上游尚未从 `RUNNING` 切到 `COMPLETED` 就被永久误丢。切换 `runId` 时清空待处理队列，
 * 彻底隔绝跨运行串播。
 */
export class PendingHandoffResolver {
  private activeRunId: string | null = null;

  private readonly pendingBySeq = new Map<number, HandoffPulseEvent>();

  private readonly resolvedSeqs = new Set<number>();

  /** 暂存的待消歧事件数（测试与诊断用）。 */
  get pendingCount(): number {
    return this.pendingBySeq.size;
  }

  /** 切换运行或卸载时重置，隔离旧运行的待处理与已处理记录。 */
  reset(nextRunId: string | null = null): void {
    this.activeRunId = nextRunId;
    this.pendingBySeq.clear();
    this.resolvedSeqs.clear();
  }

  /** 登记一条已过水位的实时交接事件；同序号只入队一次，跨运行自动切仓。 */
  enqueue(runId: string, event: HandoffPulseEvent): void {
    if (!runId) return;
    if (this.activeRunId !== runId) this.reset(runId);
    if (this.resolvedSeqs.has(event.runSeq) || this.pendingBySeq.has(event.runSeq)) return;
    this.pendingBySeq.set(event.runSeq, event);
  }

  /**
   * 尝试用权威执行视图消歧所有已被该视图覆盖的待处理交接事件。
   *
   * <p>只有当 `view.runId === runId` 且 `view.lastEventSeq` 为非负整数并 `>= event.runSeq`
   * 时才消费该事件并写入 `resolvedSeqs`；若视图仍落后，保留在队列中等待下一次刷新。
   * 一次刷新同时覆盖多条不同下游的合法交接时，按 `runSeq` 升序返回全部命中结果，绝不丢弃前条。
   */
  resolveAgainstView(
    runId: string | null | undefined,
    view: FreshExecutionViewLike | null | undefined
  ): ResolvedHandoffPulse[] {
    if (!runId || this.activeRunId !== runId || this.pendingBySeq.size === 0) return [];
    if (!view || view.runId !== runId) return [];
    const viewSeq = view.lastEventSeq;
    if (!isNonNegativeInteger(viewSeq)) return [];

    const edges = view.edges ?? [];
    const nodes = view.nodes ?? [];
    const orderedSeqs = [...this.pendingBySeq.keys()].sort((a, b) => a - b);
    const resolved: ResolvedHandoffPulse[] = [];

    for (const runSeq of orderedSeqs) {
      if (runSeq > viewSeq) continue;
      const event = this.pendingBySeq.get(runSeq);
      this.pendingBySeq.delete(runSeq);
      this.resolvedSeqs.add(runSeq);
      if (!event) continue;
      const edgeId = resolvePulseEdgeId({ nodeId: event.nodeId, edges, nodes });
      if (edgeId) resolved.push({ runId, edgeId, runSeq });
    }

    return resolved;
  }
}
