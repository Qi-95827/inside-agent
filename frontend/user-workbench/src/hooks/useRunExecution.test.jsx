import { StrictMode } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  absorbEventPage,
  pollingInterval,
  useRunEvents,
  useRunExecution,
  useRunStream
} from './useRunExecution';
import { RUN_POLL_INTERVAL_MS } from './useRunExecution';
import { runsApi } from '../api/runs';

const event = (id, seq = id, runId = 'run-a') => ({
  id,
  runId,
  runSeq: seq,
  type: 'MODEL_FINISHED',
  message: `event ${id}`,
  occurredAt: '2026-11-21T10:00:00Z'
});

function deferred() {
  let resolve;
  const promise = new Promise(resolver => {
    resolve = resolver;
  });
  return { promise, resolve };
}

describe('event cursor merge', () => {
  it('按 nextCursor 推进并映射 UI 字段', () => {
    const events = [];
    const known = new Set();
    const result = absorbEventPage(events, known, 0, {
      events: [event('a'), event('b')],
      nextCursor: 2
    });
    expect(result.cursor).toBe(2);
    expect(result.received).toBe(2);
    expect(events.map(item => item.ID)).toEqual(['a', 'b']);
    expect(events[0].EVENT_TYPE).toBe('MODEL_FINISHED');
    expect(events[0].RUN_ID).toBe('run-a');
    expect(events[0].CREATED_AT).toBe('2026-11-21T10:00:00Z');
  });

  it('重复页不会重复追加事件', () => {
    const events = [];
    const known = new Set();
    absorbEventPage(events, known, 0, { events: [event('a')], nextCursor: 1 });
    absorbEventPage(events, known, 1, { events: [event('a')], nextCursor: 1 });
    expect(events).toHaveLength(1);
  });

  it('缺少 nextCursor 时保留原游标', () => {
    const result = absorbEventPage([], new Set(), 7, { events: [] });
    expect(result.cursor).toBe(7);
  });
});

describe('useRunEvents', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('切换运行时旧响应晚到不会写入新运行', async () => {
    const requests = [];
    vi.spyOn(runsApi, 'eventsPage').mockImplementation((runId, after, limit, options) => {
      const pending = deferred();
      requests.push({ runId, after, options, pending });
      return pending.promise;
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    const wrapper = ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(({ runId }) => useRunEvents(runId, true, false), {
      wrapper,
      initialProps: { runId: 'run-a' }
    });

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].options.signal).toBeDefined();

    rerender({ runId: 'run-b' });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].runId).toBe('run-b');

    requests[1].pending.resolve({ events: [event('b')], nextCursor: 1 });
    await waitFor(() => expect(result.current.data?.map(item => item.ID)).toEqual(['b']));

    requests[0].pending.resolve({ events: [event('a')], nextCursor: 1 });
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(result.current.data?.map(item => item.ID)).toEqual(['b']);
  });

  it('分页拉取中途取消不会污染缓存数组', async () => {
    const firstPage = Array.from({ length: 200 }, (_, index) => event(`e-${index}`, index + 1));
    const secondPagePending = deferred();
    let calls = 0;
    vi.spyOn(runsApi, 'eventsPage').mockImplementation(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ events: firstPage, nextCursor: 200 });
      return secondPagePending.promise;
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    const wrapper = ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { rerender } = renderHook(({ runId }) => useRunEvents(runId, true, false), {
      wrapper,
      initialProps: { runId: 'run-a' }
    });

    await waitFor(() => expect(calls).toBe(2));
    rerender({ runId: 'run-b' });
    secondPagePending.resolve({ events: [event('e-200', 201)], nextCursor: 201 });
    await new Promise(resolve => setTimeout(resolve, 40));

    expect(client.getQueryData(['run-events', 'run-a'])).toBeUndefined();
  });
});

describe('pollingInterval', () => {
  it('终态运行不再轮询', () => {
    expect(pollingInterval('COMPLETED', false, true)).toBe(false);
    expect(pollingInterval('FAILED', false, true)).toBe(false);
    expect(pollingInterval('CANCELLED', false, true)).toBe(false);
  });

  it('SSE 连通期间暂停重复的 REST 轮询', () => {
    expect(pollingInterval('RUNNING', true, true)).toBe(false);
  });

  it('标签页不可见时不轮询，即使运行仍在进行', () => {
    expect(pollingInterval('RUNNING', false, false)).toBe(false);
    expect(pollingInterval('PAUSED', false, false)).toBe(false);
  });

  it('运行中、未连通且可见时按统一间隔兜底', () => {
    expect(pollingInterval('RUNNING', false, true)).toBe(RUN_POLL_INTERVAL_MS);
    expect(pollingInterval('PENDING', false, true)).toBe(RUN_POLL_INTERVAL_MS);
  });

  it('服务端状态未知时不启动轮询定时器', () => {
    expect(pollingInterval(undefined, false, true)).toBe(false);
  });
});

class FakeEventSource {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.listeners = {};
    this.closed = false;
    // 真实 EventSource.OPEN === 1；水位协议要求连接仍活跃才锁定水位。
    this.readyState = 1;
    FakeEventSource.instances.push(this);
  }
  addEventListener(name, callback) {
    this.listeners[name] = callback;
  }
  close() {
    this.closed = true;
    this.readyState = 0;
  }
}

const makeWrapper = client =>
  function Wrapper({ children }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

describe('useRunExecution 的流与轮询协同', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('终态运行不创建 EventSource', async () => {
    vi.spyOn(runsApi, 'get').mockResolvedValue({ run: { STATUS: 'COMPLETED' } });
    vi.spyOn(runsApi, 'executionView').mockResolvedValue({
      runId: 'run-done',
      runStatus: 'COMPLETED',
      nodes: []
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunExecution('run-done'), {
      wrapper: makeWrapper(client)
    });

    await waitFor(() => expect(result.current.status).toBe('COMPLETED'));
    // 再等一轮微任务，确认没有任何迟到的连接被创建。
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(FakeEventSource.instances).toHaveLength(0);
    expect(result.current.streamConnected).toBe(false);
    expect(result.current.live).toBe(false);
  });

  it('运行中的运行建立 EventSource，并在连接后停止轮询', async () => {
    vi.spyOn(runsApi, 'get').mockResolvedValue({ run: { STATUS: 'RUNNING' } });
    vi.spyOn(runsApi, 'executionView').mockResolvedValue({
      runId: 'run-live',
      runStatus: 'RUNNING',
      nodes: []
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunExecution('run-live'), {
      wrapper: makeWrapper(client)
    });

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(FakeEventSource.instances[0].url).toBe('/api/runs/run-live/stream');
    expect(result.current.live).toBe(true);

    act(() => FakeEventSource.instances[0].onopen());
    await waitFor(() => expect(result.current.streamConnected).toBe(true));
    // 连接建立后轮询判据必须为 false，否则会出现 SSE 与 REST 双通道重复刷新。
    expect(pollingInterval(result.current.status, result.current.streamConnected, true)).toBe(
      false
    );
  });

  it('高频 RUN_EVENT 在防抖窗口内合并为一次缓存失效', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRunStream('run-burst', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    await waitFor(() => expect(result.current.connected).toBe(true));

    act(() => {
      for (let index = 0; index < 8; index += 1) source.listeners.RUN_EVENT({ data: '{}' });
    });
    // 一次 flush 固定失效 5 个查询键（run-events / execution-view / run / node-detail / tool-approvals）；
    // 8 个事件若逐个失效会是 40 次。3C 新增待审批键：裁决后必须即时退出待审态。
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 420));
    expect(invalidate).toHaveBeenCalledTimes(5);
  });

  it('推理增量与正文增量走各自独立的通道', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-think', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() =>
      source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"n1","text":"先看文件"}' })
    );
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"n1","text":"结论如下"}' }));

    await waitFor(() => expect(result.current.reasoningText).toBe('先看文件'));
    expect(result.current.streamText).toBe('结论如下');
  });

  it('RUN_EVENT 触发失效时一并刷新 node-detail，抽屉在流式期间也能更新', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useRunStream('run-nd', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    await waitFor(() => expect(result.current.connected).toBe(true));

    act(() => source.listeners.RUN_EVENT({ data: '{"type":"MODEL_FINISHED","nodeId":"node-1"}' }));
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['node-detail', 'run-nd'] })
    );
  });

  it('增量按 nodeId 分桶，并行节点的正文不会互相污染', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-two', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"甲的正文"}' }));
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"b","text":"乙的正文"}' }));
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"续写"}' }));

    await waitFor(() => expect(result.current.streamsByNode.a?.content).toBe('甲的正文续写'));
    expect(result.current.streamsByNode.b?.content).toBe('乙的正文');
  });

  it('该节点开启新一轮模型调用时清空上一轮缓冲', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-turn', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"第一轮"}' }));
    await waitFor(() => expect(result.current.streamsByNode.a?.content).toBe('第一轮'));

    act(() => source.listeners.RUN_EVENT({ data: '{"type":"MODEL_STARTED","nodeId":"a"}' }));
    await waitFor(() => expect(result.current.streamsByNode.a).toBeUndefined());
  });

  it('MODEL_FINISHED 落库后立即清空该节点实时缓冲，避免同一条回答出现两次', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-finish', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() =>
      source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"先核对证据"}' })
    );
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"最终回答"}' }));
    await waitFor(() => expect(result.current.streamsByNode.a?.content).toBe('最终回答'));
    expect(result.current.streamsByNode.a?.reasoning).toBe('先核对证据');

    act(() => source.listeners.RUN_EVENT({ data: '{"type":"MODEL_FINISHED","nodeId":"a"}' }));
    await waitFor(() => expect(result.current.streamsByNode.a).toBeUndefined());
    expect(result.current.streamText).toBe('');
    expect(result.current.reasoningText).toBe('');
  });

  it('安检门进度按节点记录，并汇总出当前关卡', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-gate', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() =>
      source.listeners.TOOL_GATE_PROGRESS({
        data: JSON.stringify({
          nodeId: 'a',
          text: 'write_file',
          detail: { gate: 'PATH_WHITELIST', label: '路径白名单', status: 'DENY', detail: '越界' }
        })
      })
    );

    await waitFor(() => expect(result.current.lastGateEvent?.tool).toBe('write_file'));
    expect(result.current.streamsByNode.a?.gate?.gate).toBe('PATH_WHITELIST');
    expect(result.current.streamsByNode.a?.gate?.status).toBe('DENY');
  });

  it('运行进入终态后清空全部实时缓冲', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-end', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"收尾"}' }));
    await waitFor(() => expect(result.current.streamsByNode.a?.content).toBe('收尾'));

    act(() => source.listeners.RUN_EVENT({ data: '{"type":"RUN_COMPLETED"}' }));
    await waitFor(() => expect(result.current.streamsByNode).toEqual({}));
  });

  it('SSE 断线立刻撤下在途瞬态安检提示，不把陈旧关卡钉在画布上', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-disconnect', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() =>
      source.listeners.TOOL_GATE_PROGRESS({
        data: JSON.stringify({
          nodeId: 'a',
          text: 'workspace_write',
          detail: { gate: 'RISK_ASSESSMENT', status: 'MEDIUM' }
        })
      })
    );
    await waitFor(() => expect(result.current.streamsByNode.a?.gate?.gate).toBe('RISK_ASSESSMENT'));

    act(() => source.onerror());

    await waitFor(() => expect(result.current.streamsByNode.a?.gate).toBeNull());
    // 正文缓冲可以保留（历史文本仍有效），只撤下失去时效的瞬态安检提示。
    expect(result.current.streamsByNode.a?.timingValid).toBe(false);
  });

  it('工具结束或被拒时清空该节点的瞬态安检提示', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunStream('run-tool-done', true), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    act(() =>
      source.listeners.TOOL_GATE_PROGRESS({
        data: JSON.stringify({
          nodeId: 'a',
          text: 'read_file',
          detail: { gate: 'PATH_WHITELIST', status: 'PASS' }
        })
      })
    );
    await waitFor(() => expect(result.current.streamsByNode.a?.gate?.gate).toBe('PATH_WHITELIST'));

    act(() => source.listeners.RUN_EVENT({ data: '{"type":"TOOL_FINISHED","nodeId":"a"}' }));
    await waitFor(() => expect(result.current.streamsByNode.a?.gate).toBeNull());

    act(() =>
      source.listeners.TOOL_GATE_PROGRESS({
        data: JSON.stringify({
          nodeId: 'a',
          text: 'write_file',
          detail: { gate: 'PATH_WHITELIST', status: 'DENY' }
        })
      })
    );
    await waitFor(() => expect(result.current.streamsByNode.a?.gate?.gate).toBe('PATH_WHITELIST'));
    act(() => source.listeners.RUN_EVENT({ data: '{"type":"TOOL_REJECTED","nodeId":"a"}' }));
    await waitFor(() => expect(result.current.streamsByNode.a?.gate).toBeNull());
  });

  it('交接脉冲水位：取水位前静默、显式 lastEventSeq:0 可启用、重复 runSeq 只播一次', async () => {
    const executionView = vi.spyOn(runsApi, 'executionView').mockResolvedValue({
      runId: 'run-pulse',
      runStatus: 'RUNNING',
      nodes: [],
      edges: [],
      lastEventSeq: 0
    });
    const onHandoffAccepted = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderHook(() => useRunStream('run-pulse', true, { onHandoffAccepted }), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];

    // 水位建立前到达的实时交接必须静默。
    act(() =>
      source.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"b","runSeq":1}'
      })
    );
    expect(onHandoffAccepted).not.toHaveBeenCalled();

    act(() => source.onopen());
    await waitFor(() => expect(executionView).toHaveBeenCalledWith('run-pulse'));
    await waitFor(() => expect(onHandoffAccepted).toHaveBeenCalledTimes(0));

    // 水位锁定（显式 0）后的新交接播一次；同 runSeq 重叠帧不重播。
    act(() =>
      source.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"b","runSeq":2}'
      })
    );
    await waitFor(() => expect(onHandoffAccepted).toHaveBeenCalledTimes(1));
    expect(onHandoffAccepted).toHaveBeenCalledWith({ runSeq: 2, nodeId: 'b' });

    act(() =>
      source.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"b","runSeq":2}'
      })
    );
    expect(onHandoffAccepted).toHaveBeenCalledTimes(1);
  });

  it('新鲜视图缺失 lastEventSeq 时保持静默：迟到历史交接播 0 次', async () => {
    vi.spyOn(runsApi, 'executionView').mockResolvedValue({
      runId: 'run-silent',
      runStatus: 'RUNNING',
      nodes: [],
      edges: []
    });
    const onHandoffAccepted = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderHook(() => useRunStream('run-silent', true, { onHandoffAccepted }), {
      wrapper: makeWrapper(client)
    });
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    await waitFor(() => expect(runsApi.executionView).toHaveBeenCalled());

    act(() =>
      source.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"b","runSeq":9}'
      })
    );
    // 给 promise 与状态更新留出机会后仍为零。
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(onHandoffAccepted).not.toHaveBeenCalled();
  });

  it('交接事件先于权威视图刷新到达时先暂存，待视图覆盖 runSeq 后只播一次（M2）', async () => {
    let viewVersion = 0;
    const views = [
      // 初始视图 + 水位新鲜视图：上游 a 仍在 RUNNING，lastEventSeq = 8。
      {
        runId: 'run-order',
        runStatus: 'RUNNING',
        lastEventSeq: 8,
        nodes: [
          { id: 'a', status: 'RUNNING' },
          { id: 'b', status: 'PENDING' }
        ],
        edges: [{ fromNodeId: 'a', toNodeId: 'b' }]
      },
      // 交接落库后的权威视图：上游 a 已 COMPLETED，lastEventSeq = 10。
      {
        runId: 'run-order',
        runStatus: 'RUNNING',
        lastEventSeq: 10,
        nodes: [
          { id: 'a', status: 'COMPLETED' },
          { id: 'b', status: 'RUNNING' }
        ],
        edges: [{ fromNodeId: 'a', toNodeId: 'b' }]
      },
      // 后续视图继续推进：同一 runSeq 绝不重播。
      {
        runId: 'run-order',
        runStatus: 'RUNNING',
        lastEventSeq: 11,
        nodes: [
          { id: 'a', status: 'COMPLETED' },
          { id: 'b', status: 'RUNNING' }
        ],
        edges: [{ fromNodeId: 'a', toNodeId: 'b' }]
      }
    ];
    vi.spyOn(runsApi, 'get').mockResolvedValue({ run: { ID: 'run-order', STATUS: 'RUNNING' } });
    vi.spyOn(runsApi, 'executionView').mockImplementation(async () => views[viewVersion]);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunExecution('run-order'), {
      wrapper: makeWrapper(client)
    });

    await waitFor(() => expect(FakeEventSource.instances.length).toBe(1));
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    // 等 onopen 触发的新鲜水位视图完成锁定（baseline = 8）。
    await waitFor(() => expect(runsApi.executionView).toHaveBeenCalledTimes(2));

    // HANDOFF_ACCEPTED(runSeq: 10) 先到，而缓存视图仍在 lastEventSeq=8 且上游 a=RUNNING。
    act(() => {
      source.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"b","runSeq":10}'
      });
    });
    expect(result.current.pulse).toBeNull();

    // 视图刷新覆盖 runSeq=10 且上游变为 COMPLETED：脉冲立即可见且仅此一次。
    viewVersion = 1;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['execution-view', 'run-order'] });
    });
    await waitFor(() =>
      expect(result.current.pulses).toEqual([{ runId: 'run-order', edgeId: 'a:b', runSeq: 10 }])
    );
    expect(result.current.pulse).toEqual({ runId: 'run-order', edgeId: 'a:b', runSeq: 10 });

    // 等待 800ms 脉冲自动清空后再次刷新视图：绝不再重播 runSeq=10。
    await waitFor(() => expect(result.current.pulses).toEqual([]), { timeout: 2000 });
    expect(result.current.pulse).toBeNull();
    viewVersion = 2;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['execution-view', 'run-order'] });
    });
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(result.current.pulses).toEqual([]);
    expect(result.current.pulse).toBeNull();
  });

  it('一次权威视图刷新覆盖两个不同下游的合法交接时两条边各播一次，绝不漏播前条（M2）', async () => {
    let viewVersion = 0;
    const views = [
      {
        runId: 'run-batch',
        runStatus: 'RUNNING',
        lastEventSeq: 8,
        nodes: [
          { id: 'a', status: 'RUNNING' },
          { id: 'b', status: 'PENDING' },
          { id: 'c', status: 'PENDING' }
        ],
        edges: [
          { fromNodeId: 'a', toNodeId: 'b' },
          { fromNodeId: 'a', toNodeId: 'c' }
        ]
      },
      {
        runId: 'run-batch',
        runStatus: 'RUNNING',
        lastEventSeq: 11,
        nodes: [
          { id: 'a', status: 'COMPLETED' },
          { id: 'b', status: 'RUNNING' },
          { id: 'c', status: 'RUNNING' }
        ],
        edges: [
          { fromNodeId: 'a', toNodeId: 'b' },
          { fromNodeId: 'a', toNodeId: 'c' }
        ]
      }
    ];
    vi.spyOn(runsApi, 'get').mockResolvedValue({ run: { ID: 'run-batch', STATUS: 'RUNNING' } });
    vi.spyOn(runsApi, 'executionView').mockImplementation(async () => views[viewVersion]);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRunExecution('run-batch'), {
      wrapper: makeWrapper(client)
    });

    await waitFor(() => expect(FakeEventSource.instances.length).toBe(1));
    const source = FakeEventSource.instances[0];
    act(() => source.onopen());
    await waitFor(() => expect(runsApi.executionView).toHaveBeenCalledTimes(2));

    // 两条发往不同下游（b、c）的交接均先于视图刷新到达。
    act(() => {
      source.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"b","runSeq":10}'
      });
      source.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"c","runSeq":11}'
      });
    });
    expect(result.current.pulses).toEqual([]);

    // 单次权威视图刷新同时覆盖 runSeq 10 与 11：两条命中边均保留并播一次。
    viewVersion = 1;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['execution-view', 'run-batch'] });
    });
    await waitFor(() =>
      expect(result.current.pulses).toEqual([
        { runId: 'run-batch', edgeId: 'a:b', runSeq: 10 },
        { runId: 'run-batch', edgeId: 'a:c', runSeq: 11 }
      ])
    );

    // 800ms 后全部自动清空，不再重播。
    await waitFor(() => expect(result.current.pulses).toEqual([]), { timeout: 2000 });
  });

  it('脉冲播放期间切换到含同名边的另一运行时立即清零，零跨运行串播（M2）', async () => {
    vi.spyOn(runsApi, 'get').mockImplementation(async id => ({
      run: { ID: id, STATUS: 'RUNNING' }
    }));
    vi.spyOn(runsApi, 'executionView').mockImplementation(async id => ({
      runId: id,
      runStatus: 'RUNNING',
      lastEventSeq: id === 'run-a' ? 10 : 0,
      nodes: [
        { id: 'a', status: 'COMPLETED' },
        { id: 'b', status: 'RUNNING' }
      ],
      edges: [{ fromNodeId: 'a', toNodeId: 'b' }]
    }));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(({ id }) => useRunExecution(id), {
      initialProps: { id: 'run-a' },
      wrapper: makeWrapper(client)
    });

    await waitFor(() => expect(FakeEventSource.instances.length).toBe(1));
    const sourceA = FakeEventSource.instances[0];
    act(() => sourceA.onopen());
    await waitFor(() => expect(runsApi.executionView).toHaveBeenCalledTimes(2));

    // run-a 触发 a:b 交接脉冲（用 >=11 的新视图覆盖）。
    vi.spyOn(runsApi, 'executionView').mockImplementation(async id => ({
      runId: id,
      runStatus: 'RUNNING',
      lastEventSeq: id === 'run-a' ? 12 : 0,
      nodes: [
        { id: 'a', status: 'COMPLETED' },
        { id: 'b', status: 'RUNNING' }
      ],
      edges: [{ fromNodeId: 'a', toNodeId: 'b' }]
    }));
    act(() => {
      sourceA.listeners.RUN_EVENT({
        data: '{"type":"HANDOFF_ACCEPTED","nodeId":"b","runSeq":12}'
      });
    });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['execution-view', 'run-a'] });
    });
    await waitFor(() =>
      expect(result.current.pulses).toEqual([{ runId: 'run-a', edgeId: 'a:b', runSeq: 12 }])
    );

    // 脉冲仍在播放中，立刻切换到同样包含边 a:b 的 run-b：切换首帧 pulse / pulses 必须为空。
    rerender({ id: 'run-b' });
    expect(result.current.pulse).toBeNull();
    expect(result.current.pulses).toEqual([]);

    // 即使 run-b 的视图与 SSE 陆续就绪，run-a 的脉冲也绝不串播到 run-b。
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThanOrEqual(2));
    act(() => FakeEventSource.instances.at(-1).onopen());
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(result.current.pulse).toBeNull();
    expect(result.current.pulses).toEqual([]);
  });
});
describe('useRunStream', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('连接成功后接收 MODEL_DELTA 瞬态片段', async () => {
    class FakeEventSource {
      static instances = [];
      constructor(url) {
        this.url = url;
        this.listeners = {};
        this.closed = false;
        FakeEventSource.instances.push(this);
      }
      addEventListener(name, callback) {
        this.listeners[name] = callback;
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useRunStream('run-1', true), { wrapper });
    const source = FakeEventSource.instances[0];
    expect(source.url).toBe('/api/runs/run-1/stream');
    act(() => source.onopen());
    await waitFor(() => expect(result.current.connected).toBe(true));
    act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"run-1","text":"实时片段"}' }));
    await waitFor(() => expect(result.current.streamText).toBe('实时片段'));
  });

  describe('实时桶的观察计时、截断与断线停计（Step 2C）', () => {
    const makeClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

    beforeEach(() => {
      FakeEventSource.instances = [];
      vi.stubGlobal('EventSource', FakeEventSource);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function mountStream() {
      const client = makeClient();
      const view = renderHook(() => useRunStream('run-timing', true), {
        wrapper: makeWrapper(client)
      });
      const source = FakeEventSource.instances[0];
      act(() => source.onopen());
      return { source, view };
    }

    it('首个思考增量记录起点，首个正文增量锁定终点', async () => {
      const { source, view } = mountStream();
      expect(view.result.current.streamsByNode.a).toBeUndefined();

      act(() =>
        source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"先看文件"}' })
      );
      const started = view.result.current.streamsByNode.a?.reasoningStartedAt;
      expect(typeof started).toBe('number');
      expect(view.result.current.streamsByNode.a?.reasoningEndedAt).toBeNull();
      expect(view.result.current.streamsByNode.a?.timingValid).toBe(true);

      act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"结论"}' }));
      const ended = view.result.current.streamsByNode.a?.reasoningEndedAt;
      expect(typeof ended).toBe('number');
      expect(ended).toBeGreaterThanOrEqual(started);

      // 终点只锁定一次：后续正文增量不再改写。
      act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"续写"}' }));
      expect(view.result.current.streamsByNode.a?.reasoningEndedAt).toBe(ended);
    });

    it('思考超过 4,000 字时置 truncation 标记并一路保留', async () => {
      const { source, view } = mountStream();
      const long = 'x'.repeat(4500);
      act(() =>
        source.listeners.MODEL_REASONING_DELTA({
          data: JSON.stringify({ nodeId: 'a', text: long })
        })
      );

      expect(view.result.current.streamsByNode.a?.reasoning.length).toBe(4000);
      expect(view.result.current.streamsByNode.a?.reasoningTruncated).toBe(true);

      act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"正文"}' }));
      expect(view.result.current.streamsByNode.a?.reasoningTruncated).toBe(true);
    });

    it('断线立即停计；重连后无 MODEL_STARTED 直接收到新增量时切入新独立桶，不拼旧正文且保持停计', async () => {
      const { source, view } = mountStream();
      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"思考中"}' }));
      const beforeBucket = view.result.current.streamsByNode.a?.bucketId;
      expect(view.result.current.streamsByNode.a?.reasoningStartedAt).not.toBeNull();

      act(() => source.onerror());
      const stopped = view.result.current.streamsByNode.a;
      expect(stopped?.reasoningStartedAt).toBeNull();
      expect(stopped?.reasoningEndedAt).toBeNull();
      expect(stopped?.timingValid).toBe(false);

      // 重连后未收到 MODEL_STARTED 就直接到达新思考增量：
      // 失去连续性证据，必须切入新 bucketId 的独立桶（不拼旧正文）且继续保持停计。
      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"新片段"}' }));
      const next = view.result.current.streamsByNode.a;
      expect(next?.bucketId).toBeGreaterThan(beforeBucket);
      expect(next?.reasoning).toBe('新片段');
      expect(next?.reasoning).not.toContain('思考中');
      expect(next?.reasoningStartedAt).toBeNull();
      expect(next?.timingValid).toBe(false);

      // 同一连通新桶的后续增量正常追加，但仍未收到 MODEL_STARTED 故继续停计。
      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"续写"}' }));
      expect(view.result.current.streamsByNode.a?.bucketId).toBe(next?.bucketId);
      expect(view.result.current.streamsByNode.a?.reasoning).toBe('新片段续写');
      expect(view.result.current.streamsByNode.a?.reasoningStartedAt).toBeNull();
      expect(view.result.current.streamsByNode.a?.timingValid).toBe(false);
    });

    it('StrictMode 下断线后无 MODEL_STARTED 连续到达两帧：只换桶一次、两帧正文均保留且持续停计', async () => {
      const client = makeClient();
      const strictWrapper = ({ children }) => (
        <StrictMode>
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        </StrictMode>
      );
      const view = renderHook(() => useRunStream('run-strict-disconnect', true), {
        wrapper: strictWrapper
      });
      const source = FakeEventSource.instances[FakeEventSource.instances.length - 1];
      act(() => source.onopen());

      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"旧轮"}' }));
      const oldBucket = view.result.current.streamsByNode.a?.bucketId;

      // 断线 + 同一事件批次内无 MODEL_STARTED 连续到达两帧（触发 StrictMode 更新器双重调用）。
      act(() => {
        source.onerror();
        source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"首帧"}' });
        source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"次帧"}' });
      });

      const current = view.result.current.streamsByNode.a;
      expect(current?.bucketId).toBe(oldBucket + 1);
      expect(current?.reasoning).toBe('首帧次帧');
      expect(current?.reasoning).not.toContain('旧轮');
      expect(current?.reasoningStartedAt).toBeNull();
      expect(current?.reasoningEndedAt).toBeNull();
      expect(current?.timingValid).toBe(false);
    });

    it('收到 MODEL_STARTED 后清除中断态，新一轮重新具备合法计时与新桶号', async () => {
      const { source, view } = mountStream();
      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"第一轮"}' }));
      const firstBucket = view.result.current.streamsByNode.a?.bucketId;
      act(() => source.onerror());

      act(() => source.listeners.RUN_EVENT({ data: '{"type":"MODEL_STARTED","nodeId":"a"}' }));
      expect(view.result.current.streamsByNode.a).toBeUndefined();

      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"第二轮"}' }));
      const next = view.result.current.streamsByNode.a;
      expect(next?.timingValid).toBe(true);
      expect(typeof next?.reasoningStartedAt).toBe('number');
      expect(next?.bucketId).toBeGreaterThan(firstBucket);
    });

    it('并行双节点断线后，仅收到 MODEL_STARTED 的节点恢复计时，另一节点仍保持停计', async () => {
      const { source, view } = mountStream();
      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"A1"}' }));
      act(() => source.listeners.onerror?.());
      act(() => source.onerror());

      // 只有节点 a 收到新一轮 MODEL_STARTED；并行节点 b 尚未观测到新边界。
      act(() => source.listeners.RUN_EVENT({ data: '{"type":"MODEL_STARTED","nodeId":"a"}' }));
      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"a","text":"A2"}' }));
      act(() => source.listeners.MODEL_REASONING_DELTA({ data: '{"nodeId":"b","text":"B1"}' }));

      expect(view.result.current.streamsByNode.a?.timingValid).toBe(true);
      expect(typeof view.result.current.streamsByNode.a?.reasoningStartedAt).toBe('number');
      expect(view.result.current.streamsByNode.b?.reasoning).toBe('B1');
      expect(view.result.current.streamsByNode.b?.timingValid).toBe(false);
      expect(view.result.current.streamsByNode.b?.reasoningStartedAt).toBeNull();
    });

    it('clearNode 之后同一节点的新轮拿到更大的 bucketId', async () => {
      const { source, view } = mountStream();
      act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"第一轮正文"}' }));
      const first = view.result.current.streamsByNode.a?.bucketId;

      act(() => source.listeners.RUN_EVENT({ data: '{"type":"MODEL_FINISHED","nodeId":"a"}' }));
      expect(view.result.current.streamsByNode.a).toBeUndefined();

      act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"第二轮正文"}' }));
      expect(view.result.current.streamsByNode.a?.bucketId).toBeGreaterThan(first);
    });

    it('MODEL_DELTA / MODEL_REASONING_DELTA 高频吐字不改变 gatesByNode 引用，仅在真实安检门变化时更新', () => {
      const { source, view } = mountStream();
      const initialGates = view.result.current.gatesByNode;
      expect(initialGates).toBeInstanceOf(Map);
      expect(initialGates.size).toBe(0);

      // 连续推送正文与思考增量：gatesByNode 必须严格维持同一 Map 引用（不触发画布重建）。
      for (let i = 0; i < 5; i += 1) {
        act(() =>
          source.listeners.MODEL_DELTA({ data: JSON.stringify({ nodeId: 'a', text: `d-${i}` }) })
        );
        act(() =>
          source.listeners.MODEL_REASONING_DELTA({
            data: JSON.stringify({ nodeId: 'a', text: `r-${i}` })
          })
        );
        expect(view.result.current.gatesByNode).toBe(initialGates);
      }

      // 真实安检门进度到达：更新 gatesByNode；后续吐字仍保持该引用不变。
      act(() =>
        source.listeners.TOOL_GATE_PROGRESS({
          data: JSON.stringify({
            nodeId: 'a',
            text: 'read_authorized_file',
            detail: { gate: 'PATH_WHITELIST', status: 'PASS' }
          })
        })
      );
      const afterGate = view.result.current.gatesByNode;
      expect(afterGate).not.toBe(initialGates);
      expect(afterGate.get('a')).toEqual({
        gate: 'PATH_WHITELIST',
        status: 'PASS',
        tool: 'read_authorized_file'
      });

      act(() => source.listeners.MODEL_DELTA({ data: '{"nodeId":"a","text":"after-gate"}' }));
      expect(view.result.current.gatesByNode).toBe(afterGate);

      // 工具完成后撤下瞬态安检提示。
      act(() => source.listeners.RUN_EVENT({ data: '{"type":"TOOL_FINISHED","nodeId":"a"}' }));
      expect(view.result.current.gatesByNode.size).toBe(0);
    });
  });
});
