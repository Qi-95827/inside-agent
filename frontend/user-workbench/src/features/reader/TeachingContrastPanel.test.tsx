import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  readerApi,
  type TeachingCard,
  type TeachingFeedback,
  type TeachingPage
} from '../../api/reader';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';
import TeachingContrastPanel, {
  keyedParams,
  type TeachingMaterialOpenRequest
} from './TeachingContrastPanel';

vi.mock('../../api/reader', () => ({
  readerApi: {
    teachingPage: vi.fn(),
    teachingCard: vi.fn(),
    teachingEvaluate: vi.fn()
  }
}));

const userBasis = {
  id: 'b-user',
  actionId: 'act_mc_m1_d0',
  actionRevision: 1,
  scope: {},
  kind: 'BLOCK' as const,
  anchor: {
    ref: 'r-in@1#blk-user',
    recordId: 'r-in',
    revision: 1,
    direction: 'INPUT',
    blockId: 'blk-user',
    coverage: 'COMPLETE',
    referenceIntact: true,
    startByte: '0',
    endByte: '12'
  },
  precision: 'PARENT' as const,
  representation: 'TEXT',
  coverage: 'COMPLETE'
};

const assistantBasis = {
  ...userBasis,
  id: 'b-assistant',
  anchor: {
    ...userBasis.anchor,
    ref: 'r-out@1#blk-assistant',
    recordId: 'r-out',
    direction: 'OUTPUT',
    blockId: 'blk-assistant',
    endByte: '20'
  }
};

const checkBasis = {
  id: 'b-check',
  actionId: 'act_tc_tw1',
  actionRevision: 2,
  scope: { branchId: 'main' },
  kind: 'CHECK' as const,
  occurrenceId: 'gateway:ATOMIC_WRITE_COMMIT',
  precision: 'ACTION' as const,
  representation: 'GATEWAY_CHECK',
  coverage: 'COMPLETE'
};

function makeB01Card(independent: boolean): TeachingCard {
  return {
    cardId: 'card-b01',
    ruleKey: 'B01',
    ruleVersion: '1',
    anchorActionId: 'act_mc_m1_d0',
    title: {
      key: independent ? 'teaching.independent.title' : 'teaching.b01.title',
      slots: []
    },
    materials: [
      {
        id: 'm-user',
        role: 'USER',
        caption: {
          key: independent ? 'teaching.material.raw.user' : 'teaching.material.userText',
          slots: []
        },
        preview: {
          key: 'teaching.preview.excerpt',
          slots: [{ name: 'text', kind: 'TEXT', value: '这一段用户文字', basisIds: ['b-user'] }]
        },
        basisIds: ['b-user'],
        openAs: 'TEXT'
      },
      {
        id: 'm-assistant',
        role: 'ASSISTANT',
        caption: {
          key: independent ? 'teaching.material.raw.assistant' : 'teaching.material.assistantText',
          slots: []
        },
        basisIds: ['b-assistant'],
        openAs: 'TEXT'
      }
    ],
    bases: [userBasis, assistantBasis],
    relation: 'NOT_APPLICABLE',
    facts: [],
    limits: independent ? [] : [{ key: 'teaching.b01.limit.textOnly', slots: [] }],
    mechanismKeys: independent ? [] : ['teaching.mechanism.b01'],
    occurrenceIds: [],
    prompt: {
      id: 'q-b01',
      intent: 'BOUNDARY',
      question: { key: 'teaching.b01.question', slots: [] },
      choices: [
        {
          id: 'opt-enough',
          label: {
            key: independent ? 'teaching.choice.option.1' : 'teaching.choice.enough',
            slots: []
          },
          materialIds: []
        },
        {
          id: 'opt-insufficient',
          label: {
            key: independent ? 'teaching.choice.option.2' : 'teaching.choice.insufficient',
            slots: []
          },
          materialIds: []
        }
      ]
    },
    principleKey: independent ? undefined : 'teaching.b01.principle'
  };
}

function makeW01Card(): TeachingCard {
  return {
    cardId: 'card-w01',
    ruleKey: 'W01',
    ruleVersion: '1',
    anchorActionId: 'act_tc_tw1',
    title: {
      key: 'teaching.w01.title.complete',
      slots: [
        { name: 'successful', kind: 'COUNT', value: '1', basisIds: ['b-check'] },
        { name: 'changed', kind: 'COUNT', value: '1', basisIds: ['b-check'] },
        { name: 'same', kind: 'COUNT', value: '0', basisIds: ['b-check'] }
      ]
    },
    materials: [
      {
        id: 'm-write',
        role: 'TOOL',
        caption: { key: 'teaching.material.write', slots: [] },
        preview: {
          key: 'teaching.preview.writeDigests',
          slots: [
            { name: 'before', kind: 'VERSION', value: 'aaaaaaaaaaaa…', basisIds: ['b-check'] },
            { name: 'after', kind: 'VERSION', value: 'bbbbbbbbbbbb…', basisIds: ['b-check'] }
          ]
        },
        basisIds: ['b-check'],
        openAs: 'ACTION'
      }
    ],
    bases: [checkBasis],
    relation: 'NOT_APPLICABLE',
    facts: [
      {
        key: 'teaching.w01.fact.changed',
        slots: [{ name: 'count', kind: 'COUNT', value: '1', basisIds: ['b-check'] }]
      }
    ],
    limits: [{ key: 'teaching.w01.limit.readbackNotBehavior', slots: [] }],
    mechanismKeys: ['teaching.mechanism.w01'],
    occurrenceIds: ['occ_gw_act_tc_tw1'],
    prompt: {
      id: 'q-w01',
      intent: 'COMPARE',
      question: { key: 'teaching.w01.question.count', slots: [] },
      choices: []
    },
    principleKey: 'teaching.w01.principle'
  };
}

function makePage(card: TeachingCard, mode: 'GUIDED' | 'INDEPENDENT' = 'GUIDED'): TeachingPage {
  return {
    schema: '2.2',
    state: 'READY',
    focus: { kind: 'OUTCOME' },
    mode,
    watermark: { evidenceVersion: '3', lastRunSeq: '8', totalActions: 4 },
    snapshotToken: 'opaque-token-not-persisted',
    ruleSetVersion: '2.2.0',
    primary: card,
    others: [
      {
        cardId: 'card-other',
        ruleKey: 'W01',
        title: { key: 'teaching.w01.title.complete', slots: [] },
        anchorActionId: 'act_tc_tw1'
      }
    ]
  };
}

function feedback(
  card: TeachingCard,
  verdict: TeachingFeedback['verdict'],
  explanationKey: string,
  highlightBasisIds: string[],
  next: TeachingFeedback['next'],
  revealedCard?: TeachingCard
): TeachingFeedback {
  return {
    cardId: card.cardId,
    promptId: card.prompt!.id,
    verdict,
    explanation: [{ key: explanationKey, slots: [] }],
    highlightBasisIds,
    next,
    revealedCard
  };
}

function Harness({
  onClose = vi.fn(),
  onOpenMaterial = vi.fn(),
  onOpenAction = vi.fn(),
  onReauthorize = vi.fn(),
  onExperiment = vi.fn()
}: {
  onClose?: () => void;
  onOpenMaterial?: (request: TeachingMaterialOpenRequest) => void;
  onOpenAction?: (actionId: string) => void;
  onReauthorize?: () => void;
  onExperiment?: (experiment: 'E01' | 'E02', actionId: string) => void;
}) {
  const [assisted, setAssisted] = useState<Set<string>>(() => new Set());
  return (
    <I18nProvider initialLocale="zh-CN">
      <TeachingContrastPanel
        runId="run-1"
        identity="u1"
        accountEpoch={1}
        initialFocus={{ kind: 'OUTCOME' }}
        selectedAction={null}
        activeBranch="main"
        assistedKeys={assisted}
        onAssisted={key => setAssisted(previous => new Set(previous).add(key))}
        onClose={onClose}
        onOpenMaterial={onOpenMaterial}
        onOpenAction={onOpenAction}
        onReauthorize={onReauthorize}
        onExperiment={onExperiment}
      />
    </I18nProvider>
  );
}

describe('TeachingContrastPanel 2.2 对照作答闭环', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the E01 entry only when the teaching card carries the experiment link and forwards its anchor action', async () => {
    const card = { ...makeB01Card(false), experiment: 'E01' as const };
    vi.mocked(readerApi.teachingPage).mockResolvedValue(makePage(card));
    const onExperiment = vi.fn();
    render(<Harness onExperiment={onExperiment} />);
    const link = await screen.findByTestId('teaching-experiment-link');
    expect(link).toHaveTextContent('到实验中推演：如果磁盘版本已经变化？');
    expect(link.parentElement).toHaveTextContent('只读条件推演');
    fireEvent.click(link);
    expect(onExperiment).toHaveBeenCalledWith('E01', 'act_mc_m1_d0');
    cleanup();

    vi.mocked(readerApi.teachingPage).mockResolvedValue(makePage(makeB01Card(false)));
    render(<Harness onExperiment={onExperiment} />);
    expect(await screen.findByText('只有文字记录时，能证明什么？')).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-experiment-link')).not.toBeInTheDocument();
  });

  it('keeps the first screen concise and opens a ranked-out related candidate only on demand', async () => {
    const page = makePage(makeB01Card(false));
    page.related = [
      ...page.others,
      {
        cardId: 'card-s05',
        ruleKey: 'S05',
        title: { key: 'teaching.s05.title.gatewayAllowed', slots: [] },
        anchorActionId: 'act_tc_tw1'
      },
      {
        cardId: 'card-s02',
        ruleKey: 'S02',
        title: { key: 'teaching.s02.title.assembledNoCut', slots: [] },
        anchorActionId: 'act_tc_tw1'
      }
    ];
    vi.mocked(readerApi.teachingPage).mockResolvedValue(page);
    vi.mocked(readerApi.teachingCard).mockResolvedValue({ ...makeW01Card(), cardId: 'card-s02' });
    render(<Harness />);

    await screen.findByText('只有文字记录时，能证明什么？');
    expect(screen.getAllByTestId('teaching-other-card')).toHaveLength(1);
    const details = screen.getByTestId('teaching-all-related');
    expect(details.tagName).toBe('DETAILS');
    expect(details).not.toHaveAttribute('open');
    expect(screen.getAllByTestId('teaching-related-card')).toHaveLength(3);

    fireEvent.click(screen.getAllByTestId('teaching-related-card')[2]);
    await waitFor(() =>
      expect(readerApi.teachingCard).toHaveBeenCalledWith(
        'run-1',
        'card-s02',
        {
          snapshotToken: 'opaque-token-not-persisted',
          focus: { kind: 'OUTCOME' },
          mode: 'GUIDED'
        },
        expect.any(Object)
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId('teaching-card')).toHaveAttribute('data-card-id', 'card-s02')
    );
  });

  it('renders guided material contrast, feedback with retry/assisted state, and calls no command API', async () => {
    const card = makeB01Card(false);
    vi.mocked(readerApi.teachingPage).mockResolvedValue(makePage(card));
    vi.mocked(readerApi.teachingEvaluate)
      .mockResolvedValueOnce(
        feedback(card, 'INCORRECT', 'teaching.b01.feedback.enoughWrong', ['b-assistant'], 'RETRY')
      )
      .mockResolvedValueOnce(
        feedback(
          card,
          'CORRECT',
          'teaching.b01.feedback.insufficient',
          ['b-user', 'b-assistant'],
          'TRANSFER'
        )
      );
    const onClose = vi.fn();
    const onOpenMaterial = vi.fn();
    render(<Harness onClose={onClose} onOpenMaterial={onOpenMaterial} />);

    expect(await screen.findByText('只有文字记录时，能证明什么？')).toBeInTheDocument();
    expect(screen.getByText('用户文字')).toBeInTheDocument();
    expect(screen.getByText('模型文字')).toBeInTheDocument();
    expect(screen.getByTestId('teaching-materials')).toHaveTextContent('这一段用户文字');
    expect(screen.getByText('证据边界')).toBeInTheDocument();

    // Figma Page 06 首屏视觉主次：问题与等权选项紧贴材料之后，并位于证据边界（支撑说明）之前
    const materialsEl = screen.getByTestId('teaching-materials');
    const promptEl = screen.getByTestId('teaching-prompt');
    const limitsHeadingEl = screen.getByText('证据边界');
    expect(
      materialsEl.compareDocumentPosition(promptEl) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      promptEl.compareDocumentPosition(limitsHeadingEl) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    expect(readerApi.teachingPage).toHaveBeenCalledWith(
      'run-1',
      { focus: { kind: 'OUTCOME' }, mode: 'GUIDED' },
      expect.any(Object)
    );

    const openButtons = screen.getAllByTestId('teaching-open-material');
    fireEvent.click(openButtons[0]);
    expect(onOpenMaterial).toHaveBeenCalledWith(
      expect.objectContaining({
        recordId: 'r-in',
        revision: 1,
        blockId: 'blk-user',
        actionId: 'act_mc_m1_d0',
        actionRevision: 1
      })
    );

    const choices = screen.getAllByTestId('teaching-choice');
    const enough = choices.find(choice => choice.textContent?.includes('足以证明所问命题'))!;
    fireEvent.click(enough);
    fireEvent.click(screen.getByTestId('teaching-submit'));
    await waitFor(() => expect(readerApi.teachingEvaluate).toHaveBeenCalledTimes(1));
    const firstPayload = vi.mocked(readerApi.teachingEvaluate).mock.calls[0][1];
    expect(firstPayload).toMatchObject({
      snapshotToken: 'opaque-token-not-persisted',
      focus: { kind: 'OUTCOME' },
      cardId: 'card-b01',
      promptId: 'q-b01',
      mode: 'GUIDED',
      op: 'ANSWER',
      choiceId: 'opt-enough'
    });
    expect('count' in firstPayload).toBe(false);

    expect(await screen.findByText('先再核对一下')).toBeInTheDocument();
    expect(screen.getByText(/双方都只是在说话或书写/)).toBeInTheDocument();
    expect(screen.getAllByTestId('teaching-highlight')).toHaveLength(1);
    expect(screen.queryByTestId('teaching-choice')).toBeNull();

    fireEvent.click(screen.getByTestId('teaching-retry'));
    const retryChoices = screen.getAllByTestId('teaching-choice');
    const insufficient = retryChoices.find(choice =>
      choice.textContent?.includes('证据不足，不能证明所问命题')
    )!;
    fireEvent.click(insufficient);
    fireEvent.click(screen.getByTestId('teaching-submit'));
    await waitFor(() => expect(readerApi.teachingEvaluate).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('回答正确')).toBeInTheDocument();
    expect(screen.getByText('看过反馈后再答，本次为辅助作答')).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-retry')).toBeNull();
    expect((readerApi as unknown as Record<string, unknown>).teachingCommand).toBeUndefined();

    fireEvent.click(screen.getByTestId('teaching-return'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('independent blind mode stays neutral before reveal and uses REVEAL without an answer', async () => {
    const independent = makeB01Card(true);
    const guided = makeB01Card(false);
    vi.mocked(readerApi.teachingPage).mockResolvedValue(makePage(independent, 'INDEPENDENT'));
    vi.mocked(readerApi.teachingEvaluate).mockResolvedValue(
      feedback(
        guided,
        'REVEALED',
        'teaching.b01.feedback.insufficient',
        ['b-user', 'b-assistant'],
        'RETURN',
        guided
      )
    );
    render(<Harness />);

    expect(await screen.findByText('查看材料')).toBeInTheDocument();
    expect(screen.queryByText('证据边界')).toBeNull();
    expect(screen.queryByText(/两侧都是文字/)).toBeNull();
    expect(screen.queryByText('为什么这样看')).toBeNull();
    expect(screen.getByText('选项 1')).toBeInTheDocument();
    expect(screen.getByText('选项 2')).toBeInTheDocument();
    // 直接采用服务端权威 mode=INDEPENDENT，不再通过 setMode 触发第二次冗余 teachingPage 请求
    expect(readerApi.teachingPage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(readerApi.teachingPage).mock.calls[0][1]).toEqual({
      focus: { kind: 'OUTCOME' },
      mode: 'GUIDED'
    });
    expect(screen.queryByTestId('teaching-tighten-mode')).toBeNull();

    fireEvent.click(screen.getByTestId('teaching-reveal'));
    await waitFor(() => expect(readerApi.teachingEvaluate).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(readerApi.teachingEvaluate).mock.calls[0][1];
    expect(payload).toMatchObject({ op: 'REVEAL', mode: 'INDEPENDENT' });
    expect('choiceId' in payload).toBe(false);
    expect('count' in payload).toBe(false);
    expect(await screen.findByText('已主动揭示')).toBeInTheDocument();
    expect(screen.getByText('只有文字记录时，能证明什么？')).toBeInTheDocument();
    expect(screen.getAllByText('证据边界').length).toBeGreaterThan(0);
    expect(screen.getByText(/两侧都是文字/)).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-choice')).toBeNull();
  });

  it('COMPARE accepts only a decimal count string and keeps the old question on 409 until manual recheck', async () => {
    const card = makeW01Card();
    const page = makePage(card);
    vi.mocked(readerApi.teachingPage).mockResolvedValue(page);
    vi.mocked(readerApi.teachingEvaluate)
      .mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 409 }))
      .mockResolvedValueOnce(
        feedback(card, 'CORRECT', 'teaching.w01.feedback.countCorrect', ['b-check'], 'TRANSFER')
      );
    render(<Harness />);

    expect(await screen.findByText(/已有 1 次成功且原子提交的写入/)).toBeInTheDocument();
    const countInput = screen.getByLabelText('改变次数');
    const submit = screen.getByTestId('teaching-submit');
    expect(submit).toBeDisabled();
    fireEvent.change(countInput, { target: { value: '1+1' } });
    expect(submit).toBeDisabled();
    fireEvent.change(countInput, { target: { value: '1' } });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);

    expect(await screen.findByText(/证据或条件已变化，旧题已失效/)).toBeInTheDocument();
    expect(screen.queryByText('回答正确')).toBeNull();
    expect(readerApi.teachingPage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('teaching-recheck'));
    await waitFor(() => expect(readerApi.teachingPage).toHaveBeenCalledTimes(2));
    const refreshedInput = await screen.findByLabelText('改变次数');
    fireEvent.change(refreshedInput, { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('teaching-submit'));
    await waitFor(() => expect(readerApi.teachingEvaluate).toHaveBeenCalledTimes(2));
    const payload = vi.mocked(readerApi.teachingEvaluate).mock.calls[1][1];
    expect(payload).toMatchObject({ op: 'ANSWER', count: '1' });
    expect('choiceId' in payload).toBe(false);
    expect(await screen.findByText('回答正确')).toBeInTheDocument();
  });

  it('a 404 candidate clears the old card and rechecks access; Escape closes the panel', async () => {
    const card = makeB01Card(false);
    vi.mocked(readerApi.teachingPage)
      .mockResolvedValueOnce(makePage(card))
      .mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
    vi.mocked(readerApi.teachingCard).mockRejectedValue(
      Object.assign(new Error('not found'), { status: 404 })
    );
    const onClose = vi.fn();
    const onReauthorize = vi.fn();
    render(<Harness onClose={onClose} onReauthorize={onReauthorize} />);

    expect(await screen.findByText('只有文字记录时，能证明什么？')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('teaching-other-card'));
    await waitFor(() => expect(onReauthorize).toHaveBeenCalled());
    await waitFor(() => expect(readerApi.teachingPage).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/当前无法访问这份对照/)).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-card')).toBeNull();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('neutral keyed interpolation does not substitute braces inside slot values recursively', () => {
    expect(
      keyedParams({
        key: 'teaching.preview.excerpt',
        slots: [{ name: 'text', kind: 'TEXT', value: '{status} literal', basisIds: ['b'] }]
      })
    ).toEqual({ text: '{status} literal' });
  });
});
