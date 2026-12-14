import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { runsApi } from '../api/runs';
import { isLiveStatus } from '../constants/labels';
import { PendingHandoffResolver, PulseWatermark } from '../features/workflows/handoffPulse';
import useDocumentVisible from './useDocumentVisible';

const MAX_CACHED_RUN_STREAMS = 10;

/** SSE 高频事件合并窗口：250~300ms 内的多次事件只触发一次缓存失效，避免整页重渲染风暴。 */
const INVALIDATE_DEBOUNCE_MS = 280;

/** 轮询兜底间隔；仅在「运行仍会变化 + SSE 未连通 + 标签页可见」时生效。 */
export const RUN_POLL_INTERVAL_MS = 1800;

function pruneOldRunEntries(cursorMap, eventsMap, currentRunId) {
  while (eventsMap.size > MAX_CACHED_RUN_STREAMS) {
    const oldestKey = eventsMap.keys().next().value;
    if (oldestKey === currentRunId) break;
    eventsMap.delete(oldestKey);
    cursorMap.delete(oldestKey);
  }
}

/**
 * 轮询间隔的唯一判据。
 *
 * <p>三个条件必须同时成立：运行仍在变化、SSE 没有连通、标签页可见。任何一项不成立都返回
 * `false` 关闭定时器——终态运行与已建立 SSE 的运行不再产生重复的 REST 请求。
 *
 * @param status 服务端权威状态；`undefined` 表示首屏尚未拿到状态。
 * @param streamConnected 运行级 SSE 是否已连通。
 * @param visible 标签页是否可见。
 */
export function pollingInterval(status, streamConnected, visible) {
  if (!visible) return false;
  if (streamConnected) return false;
  return isLiveStatus(status) ? RUN_POLL_INTERVAL_MS : false;
}

/** 单个节点的实时缓冲上限：只服务「正在看」的观感，不需要保留全文。 */
const LIVE_BUFFER_LIMIT = 4000;

/** 运行终态事件：到达后实时缓冲不再有意义，落库快照已经可以完全替代它。 */
const RUN_TERMINAL_EVENTS = new Set([
  'RUN_COMPLETED',
  'CANCELLED',
  'FAILED',
  'LIMITED',
  'INTERRUPTED',
  'BLOCKED'
]);

const EMPTY_LIVE = {
  content: '',
  reasoning: '',
  gate: null,
  /** 本节点当前实时桶的序号：同一节点相邻两轮模型调用必须拿到不同值。 */
  bucketId: 0,
  /** 首次收到思考增量的时刻；断线或未拿到轮次边界时为 null。 */
  reasoningStartedAt: null,
  /** 首次收到正文增量的时刻；思考尚未开始时为 null。 */
  reasoningEndedAt: null,
  /** 实时缓冲是否曾经超过上限（超限后只保留末尾，标记必须一路保留）。 */
  reasoningTruncated: false,
  /** 观察计时是否仍然成立；断线重连后为 false，直到新的 MODEL_STARTED。 */
  timingValid: true
};

/**
 * 运行级 SSE：优先实时事件；连续三次连接失败后静默关闭，由 1.8s 轮询兜底。
 *
 * <p>浏览器 EventSource 会自动携带 Last-Event-ID 重连；服务端按 run_seq 补发遗漏事件。
 * 瞬态增量帧只保存在内存中，不写 React Query 缓存，也不落库。
 *
 * <p>`live` 为 false 时不建立连接：已进入终态的运行不会再有新事件，为它开 SSE 只会
 * 常驻一个被服务端立即关闭的空连接。
 *
 * <p>增量帧按 `nodeId` 分桶：并行节点会交错推送，共用一个字符串缓冲会把两个节点的正文
 * 拼在一起。缓冲在「该节点开启新一轮模型调用」时清空，在运行进入终态时整体清空。
 */
export function useRunStream(runId, live, options = {}) {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const [streamsByNode, setStreamsByNode] = useState({});
  // 独立维护各节点瞬态安检提示：MODEL_DELTA 高频吐字绝不触碰该 Map，
  // 避免父页为画布每帧重建 liveGateByNode 进而触发 React Flow 受控节点反复重测。
  const [gatesByNode, setGatesByNode] = useState(() => new Map());
  const [streamNodeId, setStreamNodeId] = useState(null);
  // 3C：交接光点的连接代际 + 新鲜水位 + runSeq 去重状态机（纯逻辑在 handoffPulse.ts）。
  const watermarkRef = useRef(new PulseWatermark());
  const optionsRef = useRef(options);
  optionsRef.current = options;
  // 桶序号与「节点 → 当前桶」映射只增不减，用于给同一节点的每一轮模型调用分配稳定 ID。
  const bucketSeqRef = useRef(0);
  const bucketByNodeRef = useRef(new Map());
  // 连接是否发生过中断 + 断线后已明确收到 MODEL_STARTED 的节点集合 + 失去连续性证据的旧桶集合：
  // ① 断线期间可能漏掉轮次边界，按节点追踪恢复资格，避免节点 A 收到 MODEL_STARTED 时误放行并行节点 B；
  // ② 对断线前已存在的桶记为 stale：重连后若未收到 MODEL_STARTED 就直接收到新增量，
  //    立即切入全新 bucketId 的独立桶（不把新增量拼进旧正文，且让折叠组件复位回 auto），
  //    同时仍保持 timingValid=false 直到明确收到该节点的 MODEL_STARTED。
  const interruptedRef = useRef(false);
  const resumedNodesRef = useRef(new Set());
  const staleBucketsRef = useRef(new Set());

  const isTimingAllowed = nodeId => !interruptedRef.current || resumedNodesRef.current.has(nodeId);

  /** 取（或分配）该节点当前轮的桶序号；事件回调里调用，不在 setState 更新器中做副作用。 */
  const ensureBucketId = (nodeId, forceNew = false) => {
    const known = bucketByNodeRef.current.get(nodeId);
    if (!forceNew && known != null) return known;
    bucketSeqRef.current += 1;
    bucketByNodeRef.current.set(nodeId, bucketSeqRef.current);
    return bucketSeqRef.current;
  };

  const applyDelta = (nodeId, channel, text) => {
    if (!nodeId || !text) return;
    const replaceStale = staleBucketsRef.current.delete(nodeId);
    const bucketId = ensureBucketId(nodeId, replaceStale);
    const now = Date.now();
    const timingAllowed = isTimingAllowed(nodeId);
    setStreamNodeId(nodeId);
    setStreamsByNode(previous => {
      const current =
        replaceStale || !previous[nodeId]
          ? {
              ...EMPTY_LIVE,
              bucketId,
              timingValid: timingAllowed
            }
          : previous[nodeId];
      const merged = (current[channel] ?? '') + text;
      const next = { ...current, bucketId: replaceStale ? bucketId : current.bucketId || bucketId };
      if (channel === 'reasoning') {
        next.reasoning = merged.slice(-LIVE_BUFFER_LIMIT);
        if (merged.length > LIVE_BUFFER_LIMIT) next.reasoningTruncated = true;
        // 只有「计时仍然成立且尚未开始」时才记录起点；断线后重连绝不再补记。
        if (next.timingValid && next.reasoningStartedAt == null) next.reasoningStartedAt = now;
      } else {
        next.content = merged.slice(-LIVE_BUFFER_LIMIT);
        if (next.timingValid && next.reasoningStartedAt != null && next.reasoningEndedAt == null) {
          next.reasoningEndedAt = now;
        }
      }
      return { ...previous, [nodeId]: next };
    });
  };

  const applyGate = (nodeId, gate, tool) => {
    if (!nodeId) return;
    const bucketId = ensureBucketId(nodeId);
    const timingAllowed = isTimingAllowed(nodeId);
    const nextGate = { ...gate, tool };
    setStreamNodeId(nodeId);
    setStreamsByNode(previous => ({
      ...previous,
      [nodeId]: {
        ...(previous[nodeId] ?? { ...EMPTY_LIVE, bucketId, timingValid: timingAllowed }),
        bucketId: previous[nodeId]?.bucketId || bucketId,
        gate: nextGate
      }
    }));
    setGatesByNode(previous => {
      const next = new Map(previous);
      next.set(nodeId, nextGate);
      return next;
    });
  };

  /** 新一轮模型调用开始：丢掉该节点的上一轮正文，避免 T1 的尾巴混进 T2。 */
  const clearNode = nodeId => {
    bucketByNodeRef.current.delete(nodeId);
    staleBucketsRef.current.delete(nodeId);
    setStreamsByNode(previous => {
      if (!previous[nodeId]) return previous;
      const next = { ...previous };
      delete next[nodeId];
      return next;
    });
    setGatesByNode(previous => {
      if (!previous.has(nodeId)) return previous;
      const next = new Map(previous);
      next.delete(nodeId);
      return next;
    });
  };

  /**
   * 撤下该节点的瞬态安检提示（3C）。
   *
   * <p>瞬态 `gate` 只代表「此刻正在过哪道门」，一旦工具结束/被拒或进入下一轮，
   * 它就已经失效；继续钉在画布与侧栏上会误导用户。落库证据由 `gatewayChecks` 独立提供。
   */
  const clearGate = nodeId => {
    if (!nodeId) return;
    setStreamsByNode(previous => {
      const bucket = previous[nodeId];
      if (!bucket || bucket.gate == null) return previous;
      return { ...previous, [nodeId]: { ...bucket, gate: null } };
    });
    setGatesByNode(previous => {
      if (!previous.has(nodeId)) return previous;
      const next = new Map(previous);
      next.delete(nodeId);
      return next;
    });
  };

  /** 断线：立刻作废所有在途桶的观察计时，撤下失效的瞬态安检提示，并标记失去连续性。 */
  const stopTiming = () => {
    interruptedRef.current = true;
    resumedNodesRef.current.clear();
    // 所有写入 streamsByNode 的入口都会先调用 ensureBucketId 注册进 bucketByNodeRef；
    // 标记写入必须集中在事件边界，状态更新器只纯计算下一状态，避免并发重放或 StrictMode 重新加回标记。
    for (const nodeId of bucketByNodeRef.current.keys()) {
      staleBucketsRef.current.add(nodeId);
    }
    setGatesByNode(previous => (previous.size === 0 ? previous : new Map()));
    setStreamsByNode(previous => {
      const entries = Object.entries(previous);
      if (entries.length === 0) return previous;
      const next = {};
      for (const [nodeId, bucket] of entries) {
        next[nodeId] = {
          ...bucket,
          // 断线后无法证明该工具仍在过安检门：撤下瞬态提示，重连后以落库 gatewayChecks 为准。
          gate: null,
          reasoningStartedAt: null,
          reasoningEndedAt: null,
          timingValid: false
        };
      }
      return next;
    });
  };

  useEffect(() => {
    if (!runId || !live || typeof EventSource === 'undefined') {
      setConnected(false);
      return undefined;
    }
    let source = null;
    let closed = false;
    let failures = 0;
    let retryTimer = null;
    let invalidateTimer = null;
    const flushInvalidate = () => {
      invalidateTimer = null;
      queryClient.invalidateQueries({ queryKey: ['run-events', runId] });
      queryClient.invalidateQueries({ queryKey: ['execution-view', runId] });
      queryClient.invalidateQueries({ queryKey: ['run', runId] });
      // SSE 连通期间 useNodeDetail 已停止轮询；不在这里失效的话，
      // 正开着的节点抽屉/玻璃盒会一直停在打开那一刻的快照。
      queryClient.invalidateQueries({ queryKey: ['node-detail', runId] });
      // 3C：待审批列表同样来自服务端事实，裁决后必须即时退出待审态。
      queryClient.invalidateQueries({ queryKey: ['tool-approvals', runId] });
    };
    const invalidate = () => {
      // 合并高频事件：只有最后一个事件真正触发一次失效。
      if (invalidateTimer != null) return;
      invalidateTimer = setTimeout(flushInvalidate, INVALIDATE_DEBOUNCE_MS);
    };
    const handleRunEvent = message => {
      invalidate();
      try {
        const event = JSON.parse(message.data);
        // 任何 RUN_EVENT 的 runSeq 都参与「建水位前最大序号」记录：onopen 与新鲜视图返回之间的
        // 实时帧不能被随后的历史回放重复消费。
        watermarkRef.current.observeRunSeq(event?.runSeq);
        // 交接脉冲：水位未锁定、早于水位或重复 runSeq 的帧全部静默（历史回放不误播）。
        if (event?.type === 'HANDOFF_ACCEPTED') {
          const accepted = watermarkRef.current.accept(event);
          if (accepted) optionsRef.current.onHandoffAccepted?.(accepted);
        }
        // MODEL_FINISHED 表示该轮回答已经落库：不清空会让同一条回答既出现在历史轮次卡里，
        // 又继续挂在底部「实时输出」区；节点终态事件同理。
        if (
          event?.nodeId &&
          ['MODEL_STARTED', 'MODEL_FINISHED', 'HANDOFF', 'HANDOFF_ACCEPTED'].includes(event?.type)
        ) {
          // 服务端明确为该节点开启新一轮：只恢复该节点自身的计时资格，不放行未见边界的并行节点。
          if (event.type === 'MODEL_STARTED' && interruptedRef.current) {
            resumedNodesRef.current.add(event.nodeId);
          }
          clearNode(event.nodeId);
        } else if (event?.type === 'TOOL_FINISHED' || event?.type === 'TOOL_REJECTED') {
          // 工具已经结束或被拒：瞬态安检提示立即失效，等待下一次 TOOL_GATE_PROGRESS。
          clearGate(event.nodeId);
        } else if (RUN_TERMINAL_EVENTS.has(event?.type)) {
          bucketByNodeRef.current.clear();
          resumedNodesRef.current.clear();
          staleBucketsRef.current.clear();
          setStreamsByNode({});
          setGatesByNode(previous => (previous.size === 0 ? previous : new Map()));
        }
      } catch {
        // 事件正文异常不应影响缓存失效；实时缓冲由后续帧自行修正。
      }
    };
    // 清理函数里必须使用同一个实例引用：React 提醒 ref.current 可能在清理前被替换。
    const watermark = watermarkRef.current;
    const connect = () => {
      if (closed) return;
      // 每个 EventSource 都是新代际：旧代际的一切在途水位/请求立即作废，取到前全部事件静默。
      const epoch = watermark.beginConnection();
      try {
        source = new EventSource(`/api/runs/${runId}/stream`, { withCredentials: true });
      } catch {
        failures += 1;
        if (!closed && failures < 3) retryTimer = setTimeout(connect, 800 * failures);
        return;
      }
      const currentSource = source;
      source.onopen = () => {
        failures = 0;
        setConnected(true);
        // 关键：直接调用 API 拉取**绕过 React Query 缓存**的新鲜视图，而不是读旧缓存里的 lastEventSeq。
        runsApi
          .executionView(runId)
          .then(view => {
            const active = !closed && currentSource.readyState === 1;
            watermarkRef.current.commitBaseline(epoch, view, runId, active);
          })
          .catch(() => {
            // 取水位失败：本连接全程静默，绝不借缺失值或旧快照冒险播放脉冲。
          });
      };
      source.addEventListener('RUN_EVENT', handleRunEvent);
      source.addEventListener('evidence_updated', () => {
        queryClient.invalidateQueries({ queryKey: ['reader', 'overview'] });
        queryClient.invalidateQueries({ queryKey: ['reader', 'actions'] });
        queryClient.invalidateQueries({ queryKey: ['reader', 'mechanisms'] });
      });
      source.addEventListener('resync_required', () => {
        invalidate();
        queryClient.invalidateQueries({ queryKey: ['reader'] });
      });
      source.addEventListener('MODEL_DELTA', message => {
        try {
          const payload = JSON.parse(message.data);
          applyDelta(payload?.nodeId, 'content', payload?.text);
        } catch {
          // 非本项目格式的瞬态片段忽略，不影响持久化事件。
        }
      });
      source.addEventListener('MODEL_REASONING_DELTA', message => {
        try {
          const payload = JSON.parse(message.data);
          applyDelta(payload?.nodeId, 'reasoning', payload?.text);
        } catch {
          // 推理通道与正文通道互相独立，解析失败不污染正文。
        }
      });
      source.addEventListener('TOOL_GATE_PROGRESS', message => {
        try {
          const payload = JSON.parse(message.data);
          // 安检门进度同时驱动节点微状态；具体判定详情由节点抽屉的流水线读取落库结果。
          applyGate(payload?.nodeId, payload?.detail ?? {}, payload?.text);
          invalidate();
        } catch {
          // 瞬态帧解析失败只影响实时提示，不影响持久化事实。
        }
      });
      source.onerror = () => {
        source?.close();
        setConnected(false);
        // 断线可能漏掉 MODEL_STARTED / MODEL_FINISHED：立即停计，绝不跨轮累加观察时长。
        stopTiming();
        failures += 1;
        if (!closed && failures < 3) retryTimer = setTimeout(connect, 800 * failures);
      };
    };
    connect();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (invalidateTimer) clearTimeout(invalidateTimer);
      source?.close();
      watermark.reset();
      setConnected(false);
    };
    // 事件处理器只读取 runId/live 与稳定的 setState，重建连接不应随每次渲染发生。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, live, queryClient]);

  // 切换运行时必须清空：上一个运行的实时正文不能出现在新运行的节点抽屉里。
  useEffect(() => {
    setStreamsByNode({});
    setGatesByNode(previous => (previous.size === 0 ? previous : new Map()));
    setStreamNodeId(null);
    bucketByNodeRef.current.clear();
    bucketSeqRef.current = 0;
    interruptedRef.current = false;
    resumedNodesRef.current.clear();
    staleBucketsRef.current.clear();
    // 水位由连接副作用自己管理：这里再 reset 会把刚建立的代际清回 0，导致水位永远锁不上。
  }, [runId]);

  const active = streamNodeId ? streamsByNode[streamNodeId] : null;
  return {
    connected,
    // 兼容只关心「最近一次」调用方的旧接口；新代码应使用 streamsByNode。
    streamText: active?.content ?? '',
    reasoningText: active?.reasoning ?? '',
    lastGateEvent: active?.gate ?? null,
    streamsByNode,
    gatesByNode,
    streamNodeId
  };
}

/**
 * 运行详情 + 服务端执行视图。
 *
 * <p>首屏先读一次权威状态：`status` 未知时不建立 SSE，避免为终态运行白白开连接。
 * 拿到状态后只有 `isLiveStatus` 才订阅流；SSE 连通期间完全停止 REST 轮询。
 */
export function useRunExecution(runId) {
  const visible = useDocumentVisible();
  const streamRef = useRef(false);

  const runQuery = useQuery({
    queryKey: ['run', runId],
    queryFn: ({ signal }) => runsApi.get(runId, false, { signal }),
    enabled: Boolean(runId),
    refetchInterval: query =>
      pollingInterval(query.state.data?.run?.STATUS, streamRef.current, visible)
  });

  const viewQuery = useQuery({
    queryKey: ['execution-view', runId],
    queryFn: ({ signal }) => runsApi.executionView(runId, { signal }),
    enabled: Boolean(runId),
    refetchInterval: query =>
      pollingInterval(query.state.data?.runStatus, streamRef.current, visible)
  });

  const serverStatus = viewQuery.data?.runStatus ?? runQuery.data?.run?.STATUS;
  const status = serverStatus ?? 'PENDING';
  // 服务端状态未知时不算「运行中」：否则首屏会为一个早已结束的运行建立 SSE。
  const live = serverStatus != null && isLiveStatus(serverStatus);

  // 3C 交接光点：显式绑定 runId，待权威视图覆盖各 runSeq 后批量消歧，支持并行多条边同帧各播一次。
  const [pulseEntries, setPulseEntries] = useState([]);
  const viewRef = useRef(viewQuery.data);
  viewRef.current = viewQuery.data;
  const runIdRef = useRef(runId);
  runIdRef.current = runId;
  const pulseTimersRef = useRef(new Map());
  const pendingHandoffRef = useRef(new PendingHandoffResolver());

  const triggerPulses = useCallback(resolvedList => {
    if (!Array.isArray(resolvedList) || resolvedList.length === 0) return;
    setPulseEntries(previous => {
      const next = [...previous];
      for (const item of resolvedList) {
        const key = `${item.runId}:${item.edgeId}:${item.runSeq}`;
        if (!next.some(entry => `${entry.runId}:${entry.edgeId}:${entry.runSeq}` === key)) {
          next.push(item);
        }
      }
      return next;
    });
    for (const item of resolvedList) {
      const timerKey = `${item.runId}:${item.runSeq}`;
      const existing = pulseTimersRef.current.get(timerKey);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        pulseTimersRef.current.delete(timerKey);
        setPulseEntries(current =>
          current.filter(entry => !(entry.runId === item.runId && entry.runSeq === item.runSeq))
        );
      }, 800);
      pulseTimersRef.current.set(timerKey, timer);
    }
  }, []);

  const onHandoffAccepted = useCallback(
    ({ runSeq, nodeId }) => {
      const currentRunId = runIdRef.current;
      if (!currentRunId) return;
      pendingHandoffRef.current.enqueue(currentRunId, { runSeq, nodeId });
      // 若权威视图已经覆盖该 runSeq 则立即消歧；若视图尚落后，留在队列等最新视图落地后再消歧。
      const resolved = pendingHandoffRef.current.resolveAgainstView(currentRunId, viewRef.current);
      if (resolved.length > 0) triggerPulses(resolved);
    },
    [triggerPulses]
  );

  // 权威执行视图刷新后，批量消歧所有已被该视图覆盖的待处理交接事件（多下游各保留不丢弃）。
  useEffect(() => {
    if (!runId || !viewQuery.data) return;
    const resolved = pendingHandoffRef.current.resolveAgainstView(runId, viewQuery.data);
    if (resolved.length > 0) triggerPulses(resolved);
  }, [runId, viewQuery.data, triggerPulses]);

  // 切换运行或卸载时立即复位队列、全部定时器与显示态，绝不把上一运行的脉冲带进新画布。
  useEffect(() => {
    const resolver = pendingHandoffRef.current;
    const timers = pulseTimersRef.current;
    resolver.reset(runId ?? null);
    setPulseEntries([]);
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      resolver.reset(null);
    };
  }, [runId]);

  // 渲染期同步按 runId 隔离：切换 runId 的首帧即刻返回空数组 / null，绝不闪现上一运行同名边脉冲。
  const pulses = useMemo(
    () => pulseEntries.filter(entry => entry.runId === runId),
    [pulseEntries, runId]
  );
  const pulse = useMemo(
    () =>
      pulses.length > 0
        ? {
            runId: pulses[pulses.length - 1].runId,
            edgeId: pulses[pulses.length - 1].edgeId,
            runSeq: pulses[pulses.length - 1].runSeq
          }
        : null,
    [pulses]
  );

  const stream = useRunStream(runId, Boolean(runId) && live, { onHandoffAccepted });

  useEffect(() => {
    // 供 refetchInterval 闭包读取最新连接状态；定时器在渲染之后才触发，读到的一定是当前值。
    streamRef.current = stream.connected;
  }, [stream.connected]);

  return {
    runQuery,
    viewQuery,
    detail: runQuery.data,
    view: viewQuery.data,
    status,
    live,
    streamConnected: stream.connected,
    streamText: stream.streamText,
    streamReasoning: stream.reasoningText,
    streamsByNode: stream.streamsByNode,
    gatesByNode: stream.gatesByNode,
    streamNodeId: stream.streamNodeId,
    lastGateEvent: stream.lastGateEvent,
    // 3C：最新单条 `pulse`（兼容单边读取）+ 同帧多下游全集 `pulses`（每条绑定 runId）。
    pulse,
    pulses,
    loading: runQuery.isLoading || viewQuery.isLoading,
    error: runQuery.error || viewQuery.error,
    refetch: () => {
      runQuery.refetch();
      viewQuery.refetch();
    }
  };
}

/** 事件页合并：游标只在服务端返回时推进，事件按 ID 去重。 */
export function absorbEventPage(events, known, cursor, page) {
  const rows = page?.events ?? [];
  rows.forEach(event => {
    if (known.has(event.id)) return;
    known.add(event.id);
    events.push({
      ID: event.id,
      RUN_ID: event.runId,
      RUN_SEQ: event.runSeq,
      EVENT_TYPE: event.type,
      MESSAGE: event.message,
      CREATED_AT: event.occurredAt,
      PLAN_VERSION_ID: event.planVersionId,
      NODE_ID: event.nodeId,
      ATTEMPT_ID: event.attemptId,
      AGENT_ID: event.agentId,
      CHECK_ID: event.checkId,
      MODEL_CALL_ID: event.modelCallId,
      TOOL_CALL_ID: event.toolCallId,
      REASON_CODE: event.reasonCode
    });
  });
  return {
    events,
    known,
    cursor: page?.nextCursor ?? cursor,
    received: rows.length
  };
}

/**
 * 事件增量读取。
 *
 * <p>每个运行维护独立游标与已合并事件；轮询从 nextCursor 续取，按事件 ID 去重。
 * 切换运行时取消旧查询（AbortSignal 传到 fetch），旧响应不会写入新运行的缓存。
 * 标签页隐藏时停止轮询，切回后由 React Query 的窗口聚焦恢复机制继续增量拉取。
 */
export function useRunEvents(runId, enabled = true, live = false) {
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  const cursorByRun = useRef(new Map());
  const eventsByRun = useRef(new Map());
  const previousRun = useRef(null);

  useEffect(() => {
    const previous = previousRun.current;
    if (previous && previous !== runId) {
      queryClient.cancelQueries({ queryKey: ['run-events', previous] });
    }
    previousRun.current = runId;
    if (runId && !cursorByRun.current.has(runId)) {
      cursorByRun.current.set(runId, 0);
      eventsByRun.current.set(runId, []);
      pruneOldRunEntries(cursorByRun.current, eventsByRun.current, runId);
    }
    return () => {
      if (runId) queryClient.cancelQueries({ queryKey: ['run-events', runId] });
    };
  }, [runId, queryClient]);

  return useQuery({
    queryKey: ['run-events', runId],
    queryFn: async ({ signal }) => {
      let cursor = cursorByRun.current.get(runId) ?? 0;
      const working = [...(eventsByRun.current.get(runId) ?? [])];
      const known = new Set(working.map(event => event.ID));
      for (let round = 0; round < 25; round += 1) {
        const page = await runsApi.eventsPage(runId, cursor, 200, { signal });
        if (signal?.aborted) return working;
        const absorbed = absorbEventPage(working, known, cursor, page);
        cursor = absorbed.cursor;
        if (absorbed.received < 200) break;
      }
      if (!signal?.aborted) {
        cursorByRun.current.set(runId, cursor);
        eventsByRun.current.set(runId, working);
        pruneOldRunEntries(cursorByRun.current, eventsByRun.current, runId);
      }
      return working;
    },
    enabled: Boolean(runId) && enabled,
    refetchInterval: live && visible ? RUN_POLL_INTERVAL_MS : false,
    staleTime: 0
  });
}

export function useNodeDetail(runId, nodeId, live = false, paused = false) {
  const visible = useDocumentVisible();
  return useQuery({
    queryKey: ['node-detail', runId, nodeId],
    queryFn: ({ signal }) => runsApi.nodeDetail(runId, nodeId, { signal }),
    enabled: Boolean(runId && nodeId),
    // 待审批的节点不会产生新记录，连接正常时也不需要重复拉取明细。
    refetchInterval: live && visible && !paused ? RUN_POLL_INTERVAL_MS : false
  });
}

export function useRunDelivery(runId, enabled = true) {
  return useQuery({
    queryKey: ['delivery', runId],
    queryFn: ({ signal }) => runsApi.delivery(runId, { signal }),
    enabled: Boolean(runId) && enabled,
    retry: 0
  });
}

export function useAgentMetrics(runId, enabled = true) {
  return useQuery({
    queryKey: ['agent-metrics', runId],
    queryFn: ({ signal }) => runsApi.agentMetrics(runId, { signal }),
    enabled: Boolean(runId) && enabled
  });
}
