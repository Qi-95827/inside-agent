import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ReActSwimlane, { buildReActTurns } from './ReActSwimlane';
import { useRunStream } from '../../../hooks/useRunExecution';
import { setModuleLocale } from '../../../i18n';

const attempts = [
  {
    number: 1,
    models: [
      {
        id: 'm1',
        name: 'deepseek-flash',
        status: 'COMPLETED',
        durationMs: 1200,
        createdAt: '2026-11-26T10:00:00Z',
        payload: {
          responseContent: '先读取授权文件。',
          reasoningContent: '我需要确认读取范围。',
          streamed: true
        }
      },
      {
        id: 'm2',
        name: 'deepseek-flash',
        status: 'COMPLETED',
        durationMs: 900,
        createdAt: '2026-11-26T10:00:10Z',
        payload: { responseContent: '结论：可以修改。', reasoningContent: '', streamed: false }
      }
    ],
    tools: [
      {
        id: 't1',
        name: 'read_authorized_file',
        version: 1,
        status: 'SUCCEEDED',
        durationMs: 30,
        createdAt: '2026-11-26T10:00:05Z',
        trace: {
          inputArgs: '{"path":"src/App.jsx"}',
          fullResult: 'export default function App(){}',
          gatewayChecks: [
            { gate: 'OWNERSHIP_AND_SCOPE', label: '身份与归属鉴权', status: 'PASS', detail: 'ok' },
            { gate: 'PATH_WHITELIST', label: '路径白名单', status: 'PASS', detail: '命中只读授权' }
          ]
        }
      }
    ]
  }
];

describe('buildReActTurns', () => {
  it('每次模型调用开启一个 Turn，随后的工具调用归入该 Turn', () => {
    const turns = buildReActTurns(attempts);
    expect(turns).toHaveLength(2);
    expect(turns[0].model?.id).toBe('m1');
    expect(turns[0].tools.map(call => call.id)).toEqual(['t1']);
    expect(turns[1].model?.id).toBe('m2');
    expect(turns[1].tools).toEqual([]);
  });

  it('同一 Turn 内可以连续调用多个工具', () => {
    const turns = buildReActTurns([
      {
        number: 1,
        models: [{ id: 'm1', createdAt: '2026-11-26T10:00:00Z' }],
        tools: [
          { id: 't1', createdAt: '2026-11-26T10:00:01Z' },
          { id: 't2', createdAt: '2026-11-26T10:00:02Z' }
        ]
      }
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0].tools.map(call => call.id)).toEqual(['t1', 't2']);
  });

  it('先有工具记录、无模型记录的历史尝试单独成轮而不是被丢弃', () => {
    const turns = buildReActTurns([
      { number: 2, models: [], tools: [{ id: 't9', createdAt: '2026-11-26T10:00:00Z' }] }
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0].model).toBeNull();
    expect(turns[0].tools.map(call => call.id)).toEqual(['t9']);
  });

  it('多尝试按各自时间累积成连续编号', () => {
    const turns = buildReActTurns([
      { number: 1, models: [{ id: 'a', createdAt: '2026-11-26T10:00:00Z' }], tools: [] },
      { number: 2, models: [{ id: 'b', createdAt: '2026-11-26T10:05:00Z' }], tools: [] }
    ]);
    expect(turns.map(turn => turn.number)).toEqual([1, 2]);
  });
});

describe('ReActSwimlane', () => {
  it('按 Turn 渲染模型输出、思考链与工具安检流水线', () => {
    setModuleLocale('zh-CN');
    render(<ReActSwimlane attempts={attempts} />);

    expect(screen.getByTestId('react-swimlane')).toBeInTheDocument();
    expect(screen.getAllByTestId('swimlane-turn')).toHaveLength(2);
    expect(screen.getByText('先读取授权文件。')).toBeInTheDocument();
    expect(screen.getByText('结论：可以修改。')).toBeInTheDocument();
    expect(screen.getByTestId('swimlane-tool')).toBeInTheDocument();
    expect(screen.getByTestId('gate-pipeline')).toBeInTheDocument();
  });

  it('思考链默认折叠，点击后才展开', () => {
    setModuleLocale('zh-CN');
    render(<ReActSwimlane attempts={attempts} />);

    expect(screen.queryByText('我需要确认读取范围。')).toBeNull();
    fireEvent.click(screen.getByTestId('swimlane-reasoning-toggle'));
    expect(screen.getByText('我需要确认读取范围。')).toBeInTheDocument();
  });

  it('只有流式完成的调用才标记流式增量', () => {
    setModuleLocale('zh-CN');
    const { container } = render(<ReActSwimlane attempts={attempts} />);
    const badges = Array.from(container.querySelectorAll('*')).filter(
      node => node.textContent === '流式增量' && node.children.length === 0
    );
    // 两次模型调用中只有第一次带 payload.streamed = true。
    expect(badges).toHaveLength(1);
  });

  it('没有记录时显示空状态并说明原因', () => {
    setModuleLocale('zh-CN');
    render(<ReActSwimlane attempts={[]} />);
    expect(screen.getByText('暂无 ReAct 轮次')).toBeInTheDocument();
  });

  it('运行中时在泳道底部渲染实时正文、思考链与当前关卡', () => {
    setModuleLocale('zh-CN');
    render(
      <ReActSwimlane
        attempts={[]}
        liveStream={{
          content: '正在生成的正文',
          reasoning: '正在推理',
          gate: { gate: 'PATH_WHITELIST', label: '路径白名单', status: 'PASS', tool: 'read_file' }
        }}
      />
    );

    expect(screen.getByTestId('swimlane-live')).toBeInTheDocument();
    expect(screen.getByTestId('swimlane-live-content')).toHaveTextContent('正在生成的正文');
    expect(screen.getByText(/正在过检：路径白名单 · PASS/)).toBeInTheDocument();
    // 实时思考链同样默认折叠。
    expect(screen.queryByTestId('swimlane-live-reasoning')).toBeNull();
    fireEvent.click(screen.getByTestId('swimlane-live-reasoning-toggle'));
    expect(screen.getByTestId('swimlane-live-reasoning')).toHaveTextContent('正在推理');
  });

  it('只有通道没有增量时给出等待提示而不是伪造内容', () => {
    setModuleLocale('zh-CN');
    render(
      <ReActSwimlane
        attempts={[]}
        liveStream={{ content: '', reasoning: '', gate: { gate: 'BUDGET_AND_LOOP' } }}
      />
    );
    expect(screen.getByText('已建立实时通道，等待模型首个增量…')).toBeInTheDocument();
    expect(screen.queryByTestId('swimlane-live-content')).toBeNull();
  });

  it('既无落库轮次也无实时增量时不渲染实时块', () => {
    setModuleLocale('zh-CN');
    render(<ReActSwimlane attempts={[]} liveStream={null} />);
    expect(screen.queryByTestId('swimlane-live')).toBeNull();
    expect(screen.getByText('暂无 ReAct 轮次')).toBeInTheDocument();
  });

  describe('实时思考折叠与思考状态流（Step 2C，M4 六项场景）', () => {
    const liveBase = {
      content: '',
      reasoning: '正在推理',
      gate: null,
      bucketId: 1,
      reasoningStartedAt: null,
      reasoningEndedAt: null,
      reasoningTruncated: false,
      timingValid: true
    };

    it('① 仅输出思考链且尚无正文时自动展开', () => {
      setModuleLocale('zh-CN');
      render(<ReActSwimlane attempts={[]} liveStream={{ ...liveBase }} />);
      expect(screen.getByTestId('swimlane-live-reasoning')).toHaveTextContent('正在推理');
      expect(screen.getByTestId('swimlane-live-reasoning-toggle')).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it('② 正文到达后未手动操作则自动收起让位', () => {
      setModuleLocale('zh-CN');
      const { rerender } = render(<ReActSwimlane attempts={[]} liveStream={{ ...liveBase }} />);
      expect(screen.getByTestId('swimlane-live-reasoning')).toBeInTheDocument();

      rerender(
        <ReActSwimlane attempts={[]} liveStream={{ ...liveBase, content: '正在生成的正文' }} />
      );
      expect(screen.queryByTestId('swimlane-live-reasoning')).toBeNull();
      expect(screen.getByTestId('swimlane-live-content')).toHaveTextContent('正在生成的正文');
    });

    it('② 用户手动展开后，后续增量与 SSE 刷新都不强行折叠', () => {
      setModuleLocale('zh-CN');
      const { rerender } = render(
        <ReActSwimlane attempts={[]} liveStream={{ ...liveBase, content: '第一段正文' }} />
      );
      const toggle = screen.getByTestId('swimlane-live-reasoning-toggle');
      fireEvent.click(toggle);
      expect(screen.getByTestId('swimlane-live-reasoning')).toBeInTheDocument();

      rerender(
        <ReActSwimlane
          attempts={[]}
          liveStream={{ ...liveBase, content: '第一段正文 + 增量', reasoning: '正在推理再思考' }}
        />
      );
      expect(screen.getByTestId('swimlane-live-reasoning')).toHaveTextContent('正在推理再思考');
      expect(screen.getByTestId('swimlane-live-reasoning-toggle')).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it('① 同一节点开启新一轮（bucketId 变化）时折叠偏好双向复位为 auto', () => {
      setModuleLocale('zh-CN');
      // 方向 A：第一轮仅思考自动展开 → 手动收起 → 切到 bucketId=2 仅思考，必须重新自动展开。
      const { rerender } = render(<ReActSwimlane attempts={[]} liveStream={{ ...liveBase }} />);
      expect(screen.getByTestId('swimlane-live-reasoning')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('swimlane-live-reasoning-toggle'));
      expect(screen.queryByTestId('swimlane-live-reasoning')).toBeNull();

      rerender(
        <ReActSwimlane
          attempts={[]}
          liveStream={{ ...liveBase, bucketId: 2, content: '', reasoning: '第二轮思考' }}
        />
      );
      expect(screen.getByTestId('swimlane-live-reasoning')).toHaveTextContent('第二轮思考');

      // 方向 B：第二轮已有正文自动收起 → 手动展开 → 切到 bucketId=3 有正文，必须重新自动收起。
      rerender(
        <ReActSwimlane
          attempts={[]}
          liveStream={{ ...liveBase, bucketId: 2, content: '第二轮正文', reasoning: '第二轮思考' }}
        />
      );
      fireEvent.click(screen.getByTestId('swimlane-live-reasoning-toggle'));
      expect(screen.getByTestId('swimlane-live-reasoning')).toBeInTheDocument();

      rerender(
        <ReActSwimlane
          attempts={[]}
          liveStream={{ ...liveBase, bucketId: 3, content: '第三轮正文', reasoning: '第三轮思考' }}
        />
      );
      expect(screen.queryByTestId('swimlane-live-reasoning')).toBeNull();
    });

    it('③ 没有计时起点（断线停计）时不显示观察时长', () => {
      setModuleLocale('zh-CN');
      render(<ReActSwimlane attempts={[]} liveStream={{ ...liveBase }} />);
      expect(screen.queryByTestId('swimlane-live-reasoning-duration')).toBeNull();
    });

    it('③ 有计时起点时显示观察耗时', () => {
      setModuleLocale('zh-CN');
      const startedAt = Date.now() - 3000;
      render(
        <ReActSwimlane
          attempts={[]}
          liveStream={{
            ...liveBase,
            reasoningStartedAt: startedAt,
            reasoningEndedAt: startedAt + 3000
          }}
        />
      );
      expect(screen.getByTestId('swimlane-live-reasoning-duration')).toHaveTextContent('观察 3 秒');
    });

    it('④ 实时思考超限时如实提示只保留末尾 4,000 字', () => {
      setModuleLocale('zh-CN');
      render(
        <ReActSwimlane attempts={[]} liveStream={{ ...liveBase, reasoningTruncated: true }} />
      );
      expect(screen.getByTestId('swimlane-live-reasoning-truncated')).toHaveTextContent(
        '实时预览仅保留末尾 4,000 字，结束后可查看落库记录'
      );
    });

    it('⑤ payload.truncated 只陈述整份载荷被截断，绝不误报思考链被截断', () => {
      setModuleLocale('zh-CN');
      const truncated = [
        {
          number: 1,
          models: [
            {
              id: 'm-trunc',
              name: 'deepseek-flash',
              createdAt: '2026-11-26T10:00:00Z',
              payload: { responseContent: '正文', reasoningContent: '思考内容', truncated: true }
            }
          ],
          tools: []
        }
      ];
      render(<ReActSwimlane attempts={truncated} />);
      expect(screen.getByTestId('swimlane-payload-truncated')).toHaveTextContent(
        '本次模型调用载荷存在截断'
      );
      expect(screen.queryByText(/思考链已截断/)).toBeNull();
    });

    it('⑤ 无思考链但 payload.truncated=true 时不伪造思考区，仍如实展示载荷截断提示', () => {
      setModuleLocale('zh-CN');
      const truncatedPlain = [
        {
          number: 1,
          models: [
            {
              id: 'm-trunc-plain',
              name: 'deepseek-flash',
              createdAt: '2026-11-26T10:00:00Z',
              payload: { responseContent: '正文超长被截断', reasoningContent: '', truncated: true }
            }
          ],
          tools: []
        }
      ];
      render(<ReActSwimlane attempts={truncatedPlain} />);
      expect(screen.queryByTestId('swimlane-reasoning-toggle')).toBeNull();
      expect(screen.getByTestId('swimlane-payload-truncated')).toHaveTextContent(
        '本次模型调用载荷存在截断'
      );
    });

    it('⑥ 没有思考链的历史轮次不渲染思考折叠块', () => {
      setModuleLocale('zh-CN');
      const plain = [
        {
          number: 1,
          models: [
            {
              id: 'm-plain',
              name: 'deepseek-flash',
              createdAt: '2026-11-26T10:00:00Z',
              payload: { responseContent: '只有正文', reasoningContent: '' }
            }
          ],
          tools: []
        }
      ];
      render(<ReActSwimlane attempts={plain} />);
      expect(screen.queryByTestId('swimlane-reasoning-toggle')).toBeNull();
      expect(screen.getByText('只有正文')).toBeInTheDocument();
    });

    it('实时正文接入 2B 安全 Markdown：未闭合围栏保持纯文本，闭合后高亮', () => {
      setModuleLocale('zh-CN');
      const unclosed = '```javascript\nconst answer = 42;\n';
      const { rerender } = render(
        <ReActSwimlane
          attempts={[]}
          liveStream={{ ...liveBase, reasoning: '', content: unclosed }}
        />
      );
      const block = screen.getByTestId('swimlane-live-content');
      expect(block.textContent).toContain('const answer = 42;');
      // 未闭合时不生成任何语法 token，避免流式期间反复重解析闪烁。
      expect(block.querySelector('[class*="wb-tok-"]')).toBeNull();

      rerender(
        <ReActSwimlane
          attempts={[]}
          liveStream={{ ...liveBase, reasoning: '', content: `${unclosed}\`\`\`\n` }}
        />
      );
      expect(
        screen.getByTestId('swimlane-live-content').querySelector('[class*="wb-tok-"]')
      ).not.toBeNull();
    });

    describe('useRunStream + ReActSwimlane 断线重连真实联动（M3）', () => {
      afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      });

      it('旧桶手动折叠 → 断线 → 无 MODEL_STARTED 直接收到新思考增量：独立新正文、偏好复位 auto 展开且保持停计', () => {
        class FakeEventSource {
          static instances = [];
          constructor(url) {
            this.url = url;
            this.listeners = {};
            FakeEventSource.instances.push(this);
          }
          addEventListener(name, callback) {
            this.listeners[name] = callback;
          }
          close() {}
        }
        vi.stubGlobal('EventSource', FakeEventSource);
        setModuleLocale('zh-CN');

        function LiveBridge() {
          const stream = useRunStream('run-disconnect', true);
          return <ReActSwimlane attempts={[]} liveStream={stream.streamsByNode.n1 ?? null} />;
        }

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
          <QueryClientProvider client={client}>
            <LiveBridge />
          </QueryClientProvider>
        );
        const source = FakeEventSource.instances[0];
        act(() => source.onopen());

        // 1. 旧桶收到思考增量：自动展开并显示观察耗时；随后用户手动折叠。
        act(() =>
          source.listeners.MODEL_REASONING_DELTA({
            data: '{"nodeId":"n1","text":"旧轮思考内容"}'
          })
        );
        expect(screen.getByTestId('swimlane-live-reasoning')).toHaveTextContent('旧轮思考内容');
        expect(screen.getByTestId('swimlane-live-reasoning-duration')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('swimlane-live-reasoning-toggle'));
        expect(screen.queryByTestId('swimlane-live-reasoning')).toBeNull();

        // 2. SSE 断线：立刻停计并隐藏观察耗时。
        act(() => source.onerror());
        expect(screen.queryByTestId('swimlane-live-reasoning-duration')).toBeNull();

        // 3. 重连后没有 MODEL_STARTED 连续到达两帧新思考增量：
        //    只切入一次独立新桶（不拼旧正文且两帧均保留）、折叠偏好复位回 auto 自动展开、且持续停计。
        act(() => {
          source.listeners.MODEL_REASONING_DELTA({
            data: '{"nodeId":"n1","text":"重连后的首帧"}'
          });
          source.listeners.MODEL_REASONING_DELTA({
            data: '{"nodeId":"n1","text":"与次帧"}'
          });
        });
        const panel = screen.getByTestId('swimlane-live-reasoning');
        expect(panel).toHaveTextContent('重连后的首帧与次帧');
        expect(panel).not.toHaveTextContent('旧轮思考内容');
        expect(screen.getByTestId('swimlane-live-reasoning-toggle')).toHaveAttribute(
          'aria-expanded',
          'true'
        );
        expect(screen.queryByTestId('swimlane-live-reasoning-duration')).toBeNull();

        // 4. 直到明确收到该节点的 MODEL_STARTED 才恢复新轮观察计时。
        act(() => source.listeners.RUN_EVENT({ data: '{"type":"MODEL_STARTED","nodeId":"n1"}' }));
        act(() =>
          source.listeners.MODEL_REASONING_DELTA({
            data: '{"nodeId":"n1","text":"下一轮明确开始"}'
          })
        );
        expect(screen.getByTestId('swimlane-live-reasoning')).toHaveTextContent('下一轮明确开始');
        expect(screen.getByTestId('swimlane-live-reasoning-duration')).toBeInTheDocument();
      });
    });
  });
});
