import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, act, render, screen, waitFor } from '@testing-library/react';
import RunReplayPanel, { matchesKeyword, scopeEvents } from './RunReplayPanel';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';
import { runsApi } from '../../api/runs';

describe('RunReplayPanel loading', () => {
  it('运行详情尚未返回时显示加载状态而不读取工具记录', () => {
    render(<RunReplayPanel view={{ runId: 'run-b' }} detail={undefined} events={[]} />);
    expect(screen.getByText('正在读取当前运行的执行记录…')).toBeInTheDocument();
  });

  it('详情已返回但事件尚未加载时显示事件加载状态', () => {
    render(
      <RunReplayPanel
        view={{ runId: 'run-b' }}
        detail={{ run: { ID: 'run-b' }, tools: [], models: [], agents: [] }}
        events={[]}
        eventsLoading
      />
    );
    expect(screen.getByText('正在读取当前运行的事件…')).toBeInTheDocument();
  });

  it('只展示当前运行的事件，残留的旧运行事件不会触发节点请求', () => {
    render(
      <RunReplayPanel
        view={{ runId: 'run-b' }}
        detail={{ run: { ID: 'run-b' }, tools: [], models: [], agents: [] }}
        events={[
          {
            ID: 1,
            RUN_ID: 'run-a',
            NODE_ID: 'node-of-run-a',
            EVENT_TYPE: 'HANDOFF_SENT',
            MESSAGE: '旧运行事件'
          }
        ]}
      />
    );
    expect(screen.getByText('当前运行没有已记录的事件。')).toBeInTheDocument();
    expect(screen.queryByText('旧运行事件')).not.toBeInTheDocument();
  });
});

describe('scopeEvents', () => {
  it('按运行标识过滤，历史事件缺少标识时保留', () => {
    expect(
      scopeEvents([{ ID: 1, RUN_ID: 'run-a' }, { ID: 2, RUN_ID: 'run-b' }, { ID: 3 }], 'run-b').map(
        item => item.ID
      )
    ).toEqual([2, 3]);
    expect(scopeEvents([{ ID: 1 }], '')).toEqual([]);
  });
});

const CREATED_AT = '2026-01-01T00:00:00Z';

const makeEvent = (id, overrides = {}) => ({
  ID: id,
  RUN_ID: 'run-1',
  RUN_SEQ: id,
  EVENT_TYPE: 'PLAN_APPROVED',
  CREATED_AT,
  NODE_ID: `node-${id}`,
  ...overrides
});

const EVENT_NAMES = {
  PLAN_APPROVED: '计划已批准',
  TOOL_FINISHED: '工具执行完成 · 这是一个非常非常长的事件名称，用于验证自然折行而不会被单行截断',
  HANDOFF_SENT: '发生交接',
  MODEL_FINISHED: '模型推理完成',
  RUN_COMPLETED: '运行完成'
};

const LONG_MESSAGE =
  '这是一段很长的事件正文，用来验证行内展开后可以完整展示而不被裁切；' +
  '它还会包含换行与长英文串 supercalifragilisticexpialidocious-abcdefghijklmnopqrstuvwxyz。';

function makeEvents() {
  return [
    makeEvent(1, { EVENT_TYPE: 'PLAN_APPROVED', NODE_ID: 'node-1', MESSAGE: LONG_MESSAGE }),
    makeEvent(2, {
      EVENT_TYPE: 'TOOL_FINISHED',
      NODE_ID: 'node-2',
      MESSAGE: '工具执行完成',
      REASON_CODE: 'OK'
    }),
    makeEvent(3, {
      EVENT_TYPE: 'HANDOFF_SENT',
      NODE_ID: 'node-3',
      ATTEMPT_ID: 'attempt-1',
      MESSAGE: '交接已发出'
    }),
    makeEvent(4, { EVENT_TYPE: 'RUN_COMPLETED', NODE_ID: 'node-4', MESSAGE: '运行完成' })
  ];
}

function renderPanel(overrides = {}) {
  setModuleLocale('zh-CN');
  const onLocate = vi.fn();
  const props = {
    view: { runId: 'run-1' },
    detail: { run: { ID: 'run-1' }, tools: [], models: [], agents: [] },
    events: makeEvents(),
    eventNames: EVENT_NAMES,
    onLocate,
    ...overrides
  };
  const renderTree = nextProps => (
    <I18nProvider initialLocale="zh-CN">
      <RunReplayPanel {...nextProps} />
    </I18nProvider>
  );
  const result = render(renderTree(props));
  return {
    ...result,
    props,
    onLocate,
    rerenderWith(nextProps) {
      const merged = { ...props, ...nextProps };
      result.rerender(renderTree(merged));
      return merged;
    }
  };
}

function keywordInput() {
  const field = screen.getByTestId('replay-keyword');
  const input = field.querySelector('input');
  expect(input).not.toBeNull();
  return input;
}

describe('matchesKeyword（纯函数）', () => {
  it('大小写不敏感的子串匹配，覆盖事件名、正文、原因码与 #序号', () => {
    const event = makeEvent(7, {
      EVENT_TYPE: 'TOOL_FINISHED',
      MESSAGE: '读取配置完成',
      REASON_CODE: 'PATH_DENIED'
    });
    expect(matchesKeyword(event, '', {})).toBe(true);
    expect(matchesKeyword(event, '   ', {})).toBe(true);
    expect(matchesKeyword(event, 'tool_finish', {})).toBe(true);
    expect(matchesKeyword(event, '读取配置', {})).toBe(true);
    expect(matchesKeyword(event, '配置完成', {})).toBe(true);
    expect(matchesKeyword(event, 'path_denied', {})).toBe(true);
    expect(matchesKeyword(event, '#7', {})).toBe(true);
    // 测本地化事件名也参与匹配。
    expect(matchesKeyword(event, '工具完成', { TOOL_FINISHED: '工具完成' })).toBe(true);
    expect(matchesKeyword(event, 'missing', {})).toBe(false);
  });

  it('正则元字符按字面量处理，不抛错也不当正则执行', () => {
    const event = makeEvent(2, { MESSAGE: '普通正文' });
    expect(() => matchesKeyword(event, '[foo](bar)*', {})).not.toThrow();
    expect(matchesKeyword(event, '[foo](bar)*', {})).toBe(false);
    expect(matchesKeyword(event, '.*', {})).toBe(false);
    // 字面量命中：正文里真的包含方括号时仍然能匹配。
    expect(matchesKeyword(makeEvent(3, { MESSAGE: '含 [foo] 的正文' }), '[foo]', {})).toBe(true);
  });
});

describe('RunReplayPanel 动态行高与筛选用例', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.spyOn(runsApi, 'nodeDetail').mockResolvedValue({ checks: [], inboundHandoffs: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('长事件名自然折行：行内无固定高度、无嵌套按钮，展开/收起可真实显隐正文且不改变选中', async () => {
    const { container, onLocate } = renderPanel();
    const list = await screen.findByTestId('replay-event-list');
    expect(list).toHaveAttribute('data-total', '4');

    const row = screen.getByTestId('replay-row-2');
    expect(row.style.height).toBe('');
    // 行容器是非按钮的 Flex 容器：选中按钮与展开按钮互为兄弟，不存在 <button> 嵌套。
    expect(container.querySelectorAll('button button')).toHaveLength(0);

    // 选中项默认展示摘要；未选中项默认收起。
    expect(screen.getByTestId('replay-row-body-1')).toHaveTextContent('这是一段很长的事件正文');
    expect(screen.queryByTestId('replay-row-body-2')).toBeNull();

    fireEvent.click(screen.getByTestId('replay-row-toggle-2'));
    const body = screen.getByTestId('replay-row-body-2');
    expect(body).toHaveTextContent('工具执行完成');
    expect(body).toHaveTextContent('原因编码 OK');

    // 展开第 2 行不改变选中：定位按钮仍指向第 1 条事件。
    fireEvent.click(screen.getByRole('button', { name: /在流程图定位/ }));
    expect(onLocate).toHaveBeenCalledWith('node-1', 'PLAN_APPROVED');

    fireEvent.click(screen.getByTestId('replay-row-toggle-2'));
    expect(screen.queryByTestId('replay-row-body-2')).toBeNull();
  });

  it('同一面板内经分类与关键词筛选重排下标后，展开态按 ID 保留且「在流程图定位」精准命中目标事件', async () => {
    const onLocate = vi.fn();
    renderPanel({
      onLocate,
      events: [
        makeEvent(1, { EVENT_TYPE: 'PLAN_APPROVED', NODE_ID: 'node-1', MESSAGE: '计划批准' }),
        makeEvent(2, {
          EVENT_TYPE: 'TOOL_FINISHED',
          NODE_ID: 'node-2',
          MESSAGE: '工具执行完成',
          REASON_CODE: 'OK'
        }),
        makeEvent(3, { EVENT_TYPE: 'HANDOFF_SENT', NODE_ID: 'node-3', MESSAGE: '交接已发出' }),
        makeEvent(4, {
          EVENT_TYPE: 'MODEL_FINISHED',
          NODE_ID: 'node-4',
          MESSAGE: '模型推理完成 · target-marker'
        })
      ]
    });
    await screen.findByTestId('replay-event-list');

    // 先展开原下标 3 的事件 #4，再切换分类使其下标变为 1。
    fireEvent.click(screen.getByTestId('replay-row-toggle-4'));
    expect(screen.getByTestId('replay-row-body-4')).toHaveTextContent('target-marker');

    fireEvent.click(screen.getByRole('button', { name: '模型与工具' }));
    expect(screen.getByTestId('replay-row-body-4')).toHaveTextContent('target-marker');

    // 再叠加关键词筛选使 #4 移动到下标 0，直接点击定位必须精准命中 node-4 / MODEL_FINISHED（而非原下标 0 的 node-1）。
    fireEvent.change(keywordInput(), { target: { value: 'target-marker' } });
    await waitFor(() => expect(screen.queryByTestId('replay-row-2')).toBeNull());
    expect(screen.getByTestId('replay-row-body-4')).toHaveTextContent('target-marker');
    fireEvent.click(screen.getByRole('button', { name: /在流程图定位/ }));
    expect(onLocate).toHaveBeenLastCalledWith('node-4', 'MODEL_FINISHED');

    // 正则元字符输入不抛错并给出无匹配提示；清空后仍处于「模型与工具」分类，#4 仍保持展开，
    // 点击已移动到下标 0 的 #2 并定位，必须命中 node-2 / TOOL_FINISHED。
    fireEvent.change(keywordInput(), { target: { value: '[foo](bar)*' } });
    expect(await screen.findByText('没有匹配该关键词的事件。')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('replay-keyword-clear'));
    expect(await screen.findByTestId('replay-row-2')).toBeInTheDocument();
    expect(screen.getByTestId('replay-row-body-4')).toHaveTextContent('target-marker');

    fireEvent.click(screen.getByTestId('replay-row-2'));
    fireEvent.click(screen.getByRole('button', { name: /在流程图定位/ }));
    expect(onLocate).toHaveBeenLastCalledWith('node-2', 'TOOL_FINISHED');
  });

  it('点击事件行后右侧详情卡与「在流程图定位」准确命中该事件', async () => {
    const onLocate = vi.fn();
    renderPanel({ onLocate });
    await screen.findByTestId('replay-event-list');

    fireEvent.click(screen.getByTestId('replay-row-3'));
    const locate = await screen.findByRole('button', { name: /在流程图定位/ });
    fireEvent.click(locate);
    expect(onLocate).toHaveBeenCalledWith('node-3', 'HANDOFF_SENT');

    // 右侧详情卡与行内摘要都会展示该事件正文（选中行默认展开摘要）。
    expect(screen.getAllByText('交接已发出').length).toBeGreaterThan(1);
  });

  it('关联节点详情存在竞态保护：旧请求晚到不会覆盖新事件的证据', async () => {
    const pending = new Map();
    vi.mocked(runsApi.nodeDetail).mockImplementation((runId, nodeId) => {
      const deferred = {};
      deferred.promise = new Promise(resolve => {
        deferred.resolve = resolve;
      });
      pending.set(nodeId, deferred);
      return deferred.promise;
    });

    renderPanel({
      events: [
        makeEvent(3, {
          EVENT_TYPE: 'HANDOFF_SENT',
          NODE_ID: 'node-3',
          ATTEMPT_ID: 'attempt-1',
          MESSAGE: '交接一'
        }),
        makeEvent(5, {
          EVENT_TYPE: 'HANDOFF_SENT',
          NODE_ID: 'node-5',
          ATTEMPT_ID: 'attempt-1',
          MESSAGE: '交接二'
        })
      ]
    });
    await screen.findByTestId('replay-event-list');

    fireEvent.click(screen.getByTestId('replay-row-3'));
    fireEvent.click(await screen.findByTestId('replay-row-5'));

    // 新事件（node-5）先返回。
    pending.get('node-5').resolve({
      checks: [],
      inboundHandoffs: [
        { receiverAttemptId: 'attempt-1', dependencyNodeId: 'd2', sourceResult: '新节点交接正文' }
      ]
    });
    expect(await screen.findByText('新节点交接正文')).toBeInTheDocument();

    // 旧事件（node-3）晚到：必须被丢弃，不得覆盖当前证据。
    await act(async () => {
      pending.get('node-3').resolve({
        checks: [],
        inboundHandoffs: [
          { receiverAttemptId: 'attempt-1', dependencyNodeId: 'd1', sourceResult: '旧节点交接正文' }
        ]
      });
    });
    expect(screen.queryByText('旧节点交接正文')).toBeNull();
    expect(screen.getByText('新节点交接正文')).toBeInTheDocument();
  });

  it('切换节点后的首次提交即按目标隔离旧证据与旧错误，绝不同帧错配给新事件', async () => {
    let rejectNode5;
    let mode = 'body';
    vi.mocked(runsApi.nodeDetail).mockImplementation((_runId, nodeId) => {
      if (nodeId === 'node-3') {
        if (mode === 'error') return Promise.reject(new Error('旧节点拉取失败'));
        return Promise.resolve({
          checks: [],
          inboundHandoffs: [
            {
              receiverAttemptId: 'attempt-1',
              dependencyNodeId: 'd1',
              sourceResult: '旧节点交接正文'
            }
          ]
        });
      }
      return new Promise((_resolve, reject) => {
        rejectNode5 = reject;
      });
    });

    const events = [
      makeEvent(3, {
        EVENT_TYPE: 'HANDOFF_SENT',
        NODE_ID: 'node-3',
        ATTEMPT_ID: 'attempt-1',
        MESSAGE: '交接一'
      }),
      makeEvent(5, {
        EVENT_TYPE: 'HANDOFF_SENT',
        NODE_ID: 'node-5',
        ATTEMPT_ID: 'attempt-1',
        MESSAGE: '交接二'
      })
    ];

    // 场景 1：旧节点已成功加载同 ATTEMPT_ID 交接正文 → 切到 node-5，逐次提交核查首次提交无错配。
    const bodyCommits = [];
    setModuleLocale('zh-CN');
    const firstRender = render(
      <I18nProvider initialLocale="zh-CN">
        <Profiler
          id="replay-body-commit"
          onRender={() => {
            const text = document.body.textContent ?? '';
            bodyCommits.push({
              hasNewEvent: text.includes('交接二'),
              hasOldBody: text.includes('旧节点交接正文')
            });
          }}
        >
          <RunReplayPanel
            view={{ runId: 'run-1' }}
            detail={{ run: { ID: 'run-1' }, tools: [], models: [], agents: [] }}
            events={events}
            eventNames={EVENT_NAMES}
          />
        </Profiler>
      </I18nProvider>
    );
    await screen.findByTestId('replay-event-list');
    expect(await screen.findByText('旧节点交接正文')).toBeInTheDocument();

    bodyCommits.length = 0;
    fireEvent.click(screen.getByTestId('replay-row-5'));
    expect(bodyCommits.some(commit => commit.hasNewEvent)).toBe(true);
    // 包含切节点后的首次提交在内，新事件从未与上一节点的旧交接正文同帧出现。
    expect(bodyCommits.every(commit => !(commit.hasNewEvent && commit.hasOldBody))).toBe(true);

    // node-5 请求失败：展示告警，且绝不残留 node-3 的旧正文。
    await act(async () => {
      rejectNode5(new Error('node detail unavailable'));
    });
    expect(await screen.findByText(/node detail unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('旧节点交接正文')).toBeNull();
    firstRender.unmount();

    // 场景 2：旧节点拉取报错 → 切到 node-5，逐次提交核查首次提交绝不残留旧错误告警。
    mode = 'error';
    const errorCommits = [];
    render(
      <I18nProvider initialLocale="zh-CN">
        <Profiler
          id="replay-error-commit"
          onRender={() => {
            const text = document.body.textContent ?? '';
            errorCommits.push({
              hasNewEvent: text.includes('交接二'),
              hasOldError: text.includes('旧节点拉取失败')
            });
          }}
        >
          <RunReplayPanel
            view={{ runId: 'run-1' }}
            detail={{ run: { ID: 'run-1' }, tools: [], models: [], agents: [] }}
            events={events}
            eventNames={EVENT_NAMES}
          />
        </Profiler>
      </I18nProvider>
    );
    expect(await screen.findByText(/旧节点拉取失败/)).toBeInTheDocument();

    errorCommits.length = 0;
    fireEvent.click(screen.getByTestId('replay-row-5'));
    expect(errorCommits.some(commit => commit.hasNewEvent)).toBe(true);
    expect(errorCommits.every(commit => !(commit.hasNewEvent && commit.hasOldError))).toBe(true);
  });

  it('同运行同节点下检查 A 失败后切到检查 B：首次提交即隐藏 A 的错误，重新发起请求并展示 B 的证据', async () => {
    let resolveCheckB;
    vi.mocked(runsApi.nodeDetail)
      .mockRejectedValueOnce(new Error('检查 A 拉取失败'))
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveCheckB = resolve;
          })
      );

    const checkEvents = [
      makeEvent(10, {
        EVENT_TYPE: 'CHECK_FINISHED',
        NODE_ID: 'node-3',
        CHECK_ID: 'chk-a',
        MESSAGE: '检查事件 A'
      }),
      makeEvent(11, {
        EVENT_TYPE: 'CHECK_FINISHED',
        NODE_ID: 'node-3',
        CHECK_ID: 'chk-b',
        MESSAGE: '检查事件 B'
      })
    ];

    const commits = [];
    setModuleLocale('zh-CN');
    render(
      <I18nProvider initialLocale="zh-CN">
        <Profiler
          id="replay-same-node-check-switch"
          onRender={() => {
            const text = document.body.textContent ?? '';
            commits.push({
              hasCheckB: text.includes('检查事件 B'),
              hasErrorA: text.includes('检查 A 拉取失败')
            });
          }}
        >
          <RunReplayPanel
            view={{ runId: 'run-1' }}
            detail={{ run: { ID: 'run-1' }, tools: [], models: [], agents: [] }}
            events={checkEvents}
            eventNames={{ CHECK_FINISHED: '检查完成' }}
          />
        </Profiler>
      </I18nProvider>
    );

    expect(await screen.findByText(/检查 A 拉取失败/)).toBeInTheDocument();
    expect(runsApi.nodeDetail).toHaveBeenCalledTimes(1);

    commits.length = 0;
    fireEvent.click(screen.getByTestId('replay-row-11'));

    // 同一节点切换到另一 CHECK_ID 必须重新取证，且首次提交即隔离检查 A 的错误告警。
    await waitFor(() => expect(runsApi.nodeDetail).toHaveBeenCalledTimes(2));
    expect(runsApi.nodeDetail).toHaveBeenNthCalledWith(2, 'run-1', 'node-3');
    expect(commits.some(commit => commit.hasCheckB)).toBe(true);
    expect(commits.every(commit => !(commit.hasCheckB && commit.hasErrorA))).toBe(true);

    await act(async () => {
      resolveCheckB({
        checks: [
          {
            id: 'chk-b',
            checkId: 'lint-check',
            status: 'PASSED',
            summary: '检查 B 摘要',
            evidence: '检查 B 证据正文'
          }
        ],
        inboundHandoffs: []
      });
    });

    expect(await screen.findByText('检查 B 摘要')).toBeInTheDocument();
    expect(screen.getByText('检查 B 证据正文')).toBeInTheDocument();
    expect(screen.queryByText(/检查 A 拉取失败/)).toBeNull();
  });

  it('千级回放事件只渲染窗口量级 DOM，切换运行后关键词/展开态/关联详情全部复位', async () => {
    const many = Array.from({ length: 1000 }, (_, index) =>
      makeEvent(index + 1, {
        EVENT_TYPE: index % 2 === 0 ? 'TOOL_FINISHED' : 'PLAN_APPROVED',
        NODE_ID: `node-${index + 1}`,
        MESSAGE: `事件 ${index + 1} 的正文`
      })
    );
    const { rerenderWith } = renderPanel({ events: many });
    const list = await screen.findByTestId('replay-event-list');
    expect(list).toHaveAttribute('data-total', '1000');
    expect(Number(list.getAttribute('data-rendered'))).toBeLessThanOrEqual(25);

    // 输入关键词：命中的事件被保留在列表中。
    fireEvent.change(keywordInput(), { target: { value: '#1' } });
    expect(await screen.findByTestId('replay-row-1')).toBeInTheDocument();
    expect(screen.queryByTestId('replay-row-2')).toBeNull();

    // 清空关键词后展开一条未选中的事件（ID=2），再切换分类并输入关键词作为「切换前状态」。
    fireEvent.click(screen.getByTestId('replay-keyword-clear'));
    await waitFor(() => expect(screen.getByTestId('replay-row-2')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('replay-row-toggle-2'));
    expect(screen.getByTestId('replay-row-body-2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '模型与工具' }));
    fireEvent.change(keywordInput(), { target: { value: '#1' } });
    await waitFor(() => expect(screen.getByTestId('replay-row-1')).toBeInTheDocument());

    // 切换运行：run-2 故意包含非默认选中的同 ID=2（与 run-1 展开过的事件同号），
    // 用以实证 expandedOverrides / filter / keyword 均已真正清空而非因行不存在而侥幸通过。
    rerenderWith({
      view: { runId: 'run-2' },
      events: [
        makeEvent(101, { RUN_ID: 'run-2', EVENT_TYPE: 'PLAN_APPROVED', MESSAGE: '新运行首条事件' }),
        makeEvent(2, {
          RUN_ID: 'run-2',
          EVENT_TYPE: 'PLAN_APPROVED',
          MESSAGE: '新运行同号事件正文'
        })
      ],
      eventNames: { PLAN_APPROVED: '计划已批准' }
    });

    await waitFor(() => expect(keywordInput().value).toBe(''));
    expect(screen.getByTestId('replay-event-list')).toHaveAttribute('data-total', '2');
    expect(screen.getByTestId('replay-row-101')).toBeInTheDocument();
    // 同 ID=2 的行真实存在，但展开态已复位为收起。
    expect(screen.getByTestId('replay-row-2')).toBeInTheDocument();
    expect(screen.queryByTestId('replay-row-body-2')).toBeNull();
    expect(screen.getByTestId('replay-row-toggle-2')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByText('新运行首条事件').length).toBeGreaterThan(0);
  });
});

describe('RunReplayPanel 视口跟随（上一步 / 下一步）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('用户滚到深处后点「下一步」，目标行被重新滚进视口', async () => {
    const originalScrollTo = Element.prototype.scrollTo;
    Element.prototype.scrollTo = function scrollTo(x, y) {
      const top = typeof x === 'number' ? (y ?? 0) : x?.top;
      if (typeof top !== 'number') return;
      Object.defineProperty(this, 'scrollTop', {
        value: top,
        writable: true,
        configurable: true
      });
      this.dispatchEvent(new Event('scroll'));
    };
    try {
      renderPanel();
      const list = await screen.findByTestId('replay-event-list');

      // 手动滚动到深处：此时选中项（第 1 条）已不在视口。
      Object.defineProperty(list, 'scrollTop', {
        value: 2000,
        writable: true,
        configurable: true
      });
      fireEvent.scroll(list);
      expect(list.scrollTop).toBe(2000);

      fireEvent.click(screen.getByRole('button', { name: '下一步' }));
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 80));
      });

      // 选中第 2 条后视口被带回目标行附近，不再停留在越界偏移处。
      expect(list.scrollTop).toBeLessThan(100);
      expect(screen.getByTestId('replay-row-2')).toBeInTheDocument();
    } finally {
      Element.prototype.scrollTo = originalScrollTo;
    }
  });

  it('长列表下连续点击「下一步」越过视口底部时，视口跟随下移至非零目标偏移', async () => {
    const originalScrollTo = Element.prototype.scrollTo;
    Element.prototype.scrollTo = function scrollTo(x, y) {
      const top = typeof x === 'number' ? (y ?? 0) : x?.top;
      if (typeof top !== 'number') return;
      Object.defineProperty(this, 'scrollTop', {
        value: top,
        writable: true,
        configurable: true
      });
      this.dispatchEvent(new Event('scroll'));
    };
    try {
      const many = Array.from({ length: 120 }, (_, idx) =>
        makeEvent(idx + 1, {
          EVENT_TYPE: 'PLAN_APPROVED',
          NODE_ID: `node-${idx + 1}`,
          MESSAGE: `第 ${idx + 1} 条事件`
        })
      );
      renderPanel({ events: many });
      const list = await screen.findByTestId('replay-event-list');
      // 补齐滚动容器在真实浏览器中的可滚动几何属性，避免 maxOffset 在 jsdom 下恒为 0。
      Object.defineProperty(list, 'clientHeight', { value: 220, configurable: true });
      Object.defineProperty(list, 'scrollHeight', { value: 120 * 56, configurable: true });

      const nextBtn = screen.getByRole('button', { name: '下一步' });
      // 连续推进 8 步（跨出 220px 视口底部），应触发非零偏移的视口跟随。
      for (let step = 0; step < 8; step += 1) {
        fireEvent.click(nextBtn);
      }
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 80));
      });

      expect(list.scrollTop).toBeGreaterThan(0);
      expect(screen.getByTestId('replay-row-9')).toBeInTheDocument();
    } finally {
      Element.prototype.scrollTo = originalScrollTo;
    }
  });
});
