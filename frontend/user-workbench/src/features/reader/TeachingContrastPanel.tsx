import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Box } from '@mui/material';
import {
  readerApi,
  type ReaderActionSummary,
  type TeachingBasis,
  type TeachingCard,
  type TeachingFeedback,
  type TeachingFocus,
  type TeachingPage,
  type TeachingPrompt
} from '../../api/reader';
import { googleTokens } from '../../theme/googleTheme';
import { KeyedText, keyedParams } from './teaching/KeyedText';
import type { TeachingMaterialOpenRequest } from './teaching/MaterialPreviewCard';
import {
  S02AssemblyFlow,
  S05OperandCompare,
  S08BudgetSnapshot,
  s02AssemblyFlow,
  s05OperandCompare,
  s08BudgetSnapshot,
  type S02AssemblyFlowView,
  type S05OperandCompareView,
  type S08BudgetSnapshotView
} from './teaching/MechanismViews';
import { TeachingCardSection } from './teaching/TeachingCardSection';
import {
  TeachingCandidateList,
  TeachingStatusBanners,
  TeachingToolbar,
  type OperationProblem,
  type PageProblem
} from './teaching/TeachingContrastChrome';
import { TeachingFeedbackBox, TeachingPromptSection } from './teaching/TeachingPromptSection';

export {
  keyedParams,
  KeyedText,
  s05OperandCompare,
  S05OperandCompare,
  s02AssemblyFlow,
  S02AssemblyFlow,
  s08BudgetSnapshot,
  S08BudgetSnapshot
};
export type {
  TeachingMaterialOpenRequest,
  S05OperandCompareView,
  S02AssemblyFlowView,
  S08BudgetSnapshotView
};

interface Props {
  runId: string;
  identity: string;
  accountEpoch: number;
  initialFocus: TeachingFocus;
  selectedAction: ReaderActionSummary | null;
  activeBranch: string;
  modalOpen?: boolean;
  canCompareRound?: boolean;
  onOpenCompareRound?: () => void;
  assistedKeys: ReadonlySet<string>;
  onAssisted: (key: string) => void;
  onClose: () => void;
  onOpenMaterial: (request: TeachingMaterialOpenRequest) => void;
  onOpenAction: (actionId: string) => void;
  onReauthorize: () => void;
  onExperiment?: (experiment: 'E01' | 'E02', actionId: string) => void;
  onActiveCardChange?: (card: TeachingCard | null, page: TeachingPage | null) => void;
}

function problemStatus(error: unknown): number | null {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const value = Number((error as { status?: unknown }).status);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

function focusKey(focus: TeachingFocus): string {
  if (focus.kind === 'ACTION') return `ACTION:${focus.actionId}`;
  if (focus.kind === 'BRANCH') return `BRANCH:${focus.branchId}`;
  return 'OUTCOME';
}

function problemFromStatus(status: number | null): PageProblem {
  if (status === 404) return 'NOT_FOUND';
  if (status === 503) return 'UNAVAILABLE';
  if (status === 422 || status === 413) return 'INVALID';
  return 'ERROR';
}

function classifyOperationProblem(status: number | null): OperationProblem {
  if (status === 409) return 'STALE';
  if (status === 422) return 'INVALID';
  if (status === 413) return 'LIMIT';
  if (status === 503) return 'UNAVAILABLE';
  return 'ERROR';
}

export default function TeachingContrastPanel({
  runId,
  identity,
  accountEpoch,
  initialFocus,
  selectedAction,
  activeBranch,
  modalOpen = false,
  canCompareRound = false,
  onOpenCompareRound,
  assistedKeys,
  onAssisted,
  onClose,
  onOpenMaterial,
  onOpenAction,
  onReauthorize,
  onExperiment,
  onActiveCardChange
}: Props) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const headingId = useId();
  const [focus, setFocus] = useState<TeachingFocus>(initialFocus);
  const [mode, setMode] = useState<'GUIDED' | 'INDEPENDENT'>('GUIDED');
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState<TeachingPage | null>(null);
  const [pageLoading, setPageLoading] = useState(true);
  const [pageProblem, setPageProblem] = useState<PageProblem | null>(null);
  const [cardDetail, setCardDetail] = useState<TeachingCard | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [cardLoading, setCardLoading] = useState(false);
  const [cardProblem, setCardProblem] = useState<'INVALID' | 'ERROR' | null>(null);
  const [feedback, setFeedback] = useState<TeachingFeedback | null>(null);
  const [selectedChoiceId, setSelectedChoiceId] = useState('');
  const [countInput, setCountInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [stale, setStale] = useState(false);
  const [operationProblem, setOperationProblem] = useState<OperationProblem | null>(null);
  const [wasAssisted, setWasAssisted] = useState(false);

  const panelEpochRef = useRef(0);
  const cardSeqRef = useRef(0);
  const cardAbortRef = useRef<AbortController | null>(null);
  const evalAbortRef = useRef<AbortController | null>(null);
  const onReauthorizeRef = useRef(onReauthorize);
  onReauthorizeRef.current = onReauthorize;
  const onActiveCardChangeRef = useRef(onActiveCardChange);
  onActiveCardChangeRef.current = onActiveCardChange;

  const lastMaterialTriggerRef = useRef<{
    element: HTMLButtonElement | null;
    materialId?: string;
  } | null>(null);
  const prevModalOpenRef = useRef(modalOpen);
  const panelRootRef = useRef<HTMLElement | null>(null);

  const currentFocusKey = focusKey(focus);
  // 服务端返回的权威模式优先（只收紧不放宽），不再反写 mode 引发二次冗余请求。
  const effectiveMode: 'GUIDED' | 'INDEPENDENT' = page?.mode ?? mode;

  const resetInteraction = useCallback(() => {
    setSelectedChoiceId('');
    setCountInput('');
    setFeedback(null);
    setOperationProblem(null);
    setStale(false);
    setWasAssisted(false);
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [selectedCardId, currentFocusKey, reloadKey]);

  // PayloadReaderModal 关闭回到对照面板时，精确还焦到触发打开的原按钮。
  useEffect(() => {
    const wasOpen = prevModalOpenRef.current;
    prevModalOpenRef.current = modalOpen;
    if (!wasOpen || modalOpen) return undefined;
    const saved = lastMaterialTriggerRef.current;
    if (!saved) return undefined;
    const frameId = window.requestAnimationFrame(() => {
      if (saved.element && saved.element.isConnected) {
        saved.element.focus();
        return;
      }
      if (saved.materialId && panelRootRef.current) {
        const safeId =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(saved.materialId)
            : saved.materialId.replace(/["\\]/g, '\\$&');
        panelRootRef.current
          .querySelector<HTMLButtonElement>(
            `[data-material-id="${safeId}"] [data-testid="teaching-open-material"]`
          )
          ?.focus();
      }
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [modalOpen]);

  // 页面读取只在显式进入/切换焦点/主动收紧模式/手动重新核对时发起；不自动轮询、不把令牌写进地址栏。
  useEffect(() => {
    const epoch = ++panelEpochRef.current;
    const controller = new AbortController();
    cardSeqRef.current += 1;
    cardAbortRef.current?.abort();
    evalAbortRef.current?.abort();
    setPageLoading(true);
    setPageProblem(null);
    setPage(null);
    setCardDetail(null);
    setSelectedCardId(null);
    setCardLoading(false);
    setCardProblem(null);
    setSubmitting(false);
    resetInteraction();
    readerApi
      .teachingPage(runId, { focus, mode }, { signal: controller.signal })
      .then(result => {
        if (epoch !== panelEpochRef.current || controller.signal.aborted) return;
        setPage(result);
        setPageLoading(false);
      })
      .catch(error => {
        if (epoch !== panelEpochRef.current || controller.signal.aborted) return;
        setPageLoading(false);
        const status = problemStatus(error);
        setPageProblem(problemFromStatus(status));
        if (status === 404) onReauthorizeRef.current();
      });
    return () => {
      panelEpochRef.current += 1;
      controller.abort();
      cardAbortRef.current?.abort();
      evalAbortRef.current?.abort();
      cardSeqRef.current += 1;
    };
  }, [runId, identity, accountEpoch, currentFocusKey, mode, reloadKey, focus, resetInteraction]);

  useEffect(() => {
    if (modalOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, onClose]);

  const displayedCard: TeachingCard | null =
    feedback?.revealedCard ?? cardDetail ?? page?.primary ?? null;
  const revealGuidance = effectiveMode === 'GUIDED' || Boolean(feedback?.revealedCard);

  // 稳定通知父壳层右侧检视栏同步当前展示卡片；仅在卡片 ID / 证据水位 / 揭示态变化时触发
  const activeCardKey = displayedCard?.cardId ?? '';
  const activePageVersion = page?.watermark?.evidenceVersion ?? '';
  const activeRevealedFlag = Boolean(feedback?.revealedCard);
  const displayedCardRef = useRef(displayedCard);
  displayedCardRef.current = displayedCard;
  const pageRef = useRef(page);
  pageRef.current = page;

  useEffect(() => {
    onActiveCardChangeRef.current?.(displayedCardRef.current, pageRef.current);
  }, [activeCardKey, activePageVersion, activeRevealedFlag]);

  useEffect(() => {
    return () => {
      onActiveCardChangeRef.current?.(null, null);
    };
  }, []);
  const locked =
    feedback?.verdict === 'CORRECT' || feedback?.verdict === 'REVEALED' || Boolean(stale);
  const currentPrompt: TeachingPrompt | undefined = displayedCard?.prompt;
  const assistantKey =
    displayedCard && currentPrompt ? `${runId}:${displayedCard.cardId}:${currentPrompt.id}` : '';
  const thisWasAssisted = Boolean(feedback && assistantKey && wasAssisted);
  const highlightSet = useMemo(
    () => new Set(feedback?.highlightBasisIds ?? []),
    [feedback?.highlightBasisIds]
  );
  const basesById = useMemo(() => {
    const map = new Map<string, TeachingBasis>();
    for (const basis of displayedCard?.bases ?? []) map.set(basis.id, basis);
    return map;
  }, [displayedCard]);

  const handleFailure = useCallback(
    (error: unknown, where: 'card' | 'evaluate') => {
      const problem = classifyOperationProblem(problemStatus(error));
      if (problem === 'STALE') {
        setStale(true);
        setFeedback(null);
        setSelectedChoiceId('');
        setCountInput('');
        setOperationProblem(null);
        return;
      }
      if (problem === 'UNAVAILABLE') {
        setOperationProblem('UNAVAILABLE');
        return;
      }
      if (where === 'card' && (problem === 'INVALID' || problem === 'ERROR')) {
        if (problemStatus(error) === 404) {
          setCardDetail(null);
          setSelectedCardId(null);
          setPage(null);
          setPageProblem('NOT_FOUND');
          setFeedback(null);
          onReauthorize();
          setReloadKey(value => value + 1);
          return;
        }
        setCardProblem(problem === 'INVALID' ? 'INVALID' : 'ERROR');
        return;
      }
      setOperationProblem(problem);
    },
    [onReauthorize]
  );

  const openCard = useCallback(
    async (cardId: string) => {
      if (!page?.snapshotToken || stale || submitting) return;
      const epoch = ++panelEpochRef.current;
      const seq = ++cardSeqRef.current;
      cardAbortRef.current?.abort();
      evalAbortRef.current?.abort();
      const controller = new AbortController();
      cardAbortRef.current = controller;
      setCardLoading(true);
      setCardProblem(null);
      setOperationProblem(null);
      try {
        const next = await readerApi.teachingCard(
          runId,
          cardId,
          { snapshotToken: page.snapshotToken, focus: page.focus, mode: effectiveMode },
          { signal: controller.signal }
        );
        if (
          epoch !== panelEpochRef.current ||
          seq !== cardSeqRef.current ||
          controller.signal.aborted
        )
          return;
        lastMaterialTriggerRef.current = null;
        setCardDetail(next);
        setSelectedCardId(next.cardId);
        setFeedback(null);
        setSelectedChoiceId('');
        setCountInput('');
        setStale(false);
        setWasAssisted(false);
        setCardLoading(false);
      } catch (error) {
        if (
          epoch !== panelEpochRef.current ||
          seq !== cardSeqRef.current ||
          controller.signal.aborted
        )
          return;
        setCardLoading(false);
        handleFailure(error, 'card');
      }
    },
    [page, runId, stale, submitting, effectiveMode, handleFailure]
  );

  const submit = useCallback(
    async (op: 'ANSWER' | 'REVEAL') => {
      if (!page?.snapshotToken || !displayedCard || !currentPrompt || submitting || locked) return;
      if (page.state === 'UNSTABLE') return;
      const payload: Parameters<typeof readerApi.teachingEvaluate>[1] = {
        snapshotToken: page.snapshotToken,
        focus: page.focus,
        cardId: displayedCard.cardId,
        promptId: currentPrompt.id,
        mode: effectiveMode,
        op
      };
      if (op === 'ANSWER') {
        if (currentPrompt.intent === 'COMPARE') {
          if (!/^[0-9]{1,9}$/.test(countInput)) return;
          payload.count = countInput;
        } else {
          if (!selectedChoiceId) return;
          payload.choiceId = selectedChoiceId;
        }
      }
      const epoch = ++panelEpochRef.current;
      evalAbortRef.current?.abort();
      const controller = new AbortController();
      evalAbortRef.current = controller;
      const wasPreviouslyAssisted = assistedKeys.has(assistantKey);
      setSubmitting(true);
      setOperationProblem(null);
      try {
        const result = await readerApi.teachingEvaluate(runId, payload, {
          signal: controller.signal
        });
        if (epoch !== panelEpochRef.current || controller.signal.aborted) return;
        if (result.cardId !== displayedCard.cardId || result.promptId !== currentPrompt.id) {
          setOperationProblem('ERROR');
          return;
        }
        setFeedback(result);
        setWasAssisted(wasPreviouslyAssisted);
        if (assistantKey) onAssisted(assistantKey);
      } catch (error) {
        if (epoch !== panelEpochRef.current || controller.signal.aborted) return;
        handleFailure(error, 'evaluate');
      } finally {
        if (epoch === panelEpochRef.current && !controller.signal.aborted) setSubmitting(false);
      }
    },
    [
      page,
      displayedCard,
      currentPrompt,
      submitting,
      locked,
      effectiveMode,
      countInput,
      selectedChoiceId,
      assistedKeys,
      assistantKey,
      runId,
      onAssisted,
      handleFailure
    ]
  );

  const retry = useCallback(() => {
    if (feedback?.verdict !== 'INCORRECT' || stale) return;
    setFeedback(null);
    setSelectedChoiceId('');
    setCountInput('');
    setOperationProblem(null);
    setWasAssisted(true);
  }, [feedback, stale]);

  const reloadAfterStale = useCallback(() => {
    resetInteraction();
    setReloadKey(value => value + 1);
  }, [resetInteraction]);

  const handleMaterialOpen = useCallback(
    (request: TeachingMaterialOpenRequest, trigger?: HTMLButtonElement | null) => {
      lastMaterialTriggerRef.current = { element: trigger ?? null, materialId: request.materialId };
      onOpenMaterial(request);
    },
    [onOpenMaterial]
  );

  const requirementMissing =
    currentPrompt?.intent === 'COMPARE' ? !/^[0-9]{1,9}$/.test(countInput) : !selectedChoiceId;
  const disabledForAnswer =
    !page?.snapshotToken ||
    page.state === 'UNSTABLE' ||
    Boolean(stale) ||
    submitting ||
    Boolean(feedback);
  const candidateDisabled = cardLoading || submitting || stale || !page?.snapshotToken;

  return (
    <Box
      ref={panelRootRef}
      component="section"
      aria-labelledby={headingId}
      aria-busy={pageLoading || cardLoading || submitting}
      data-testid="teaching-contrast-panel"
      sx={{
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: '20px',
        p: { xs: 1.5, sm: 2.5 },
        display: 'flex',
        flexDirection: 'column',
        gap: 1.75,
        minWidth: 0,
        overflowWrap: 'anywhere'
      }}
    >
      <TeachingToolbar
        headingId={headingId}
        headingRef={headingRef}
        focus={focus}
        effectiveMode={effectiveMode}
        selectedAction={selectedAction}
        activeBranch={activeBranch}
        submitting={submitting}
        onSelectFocus={next => {
          if (submitting || focusKey(next) === currentFocusKey) return;
          setFocus(next);
        }}
        onTightenMode={() => {
          if (submitting) return;
          resetInteraction();
          setMode('INDEPENDENT');
        }}
        onClose={onClose}
      />

      <TeachingStatusBanners
        page={page}
        pageLoading={pageLoading}
        pageProblem={pageProblem}
        stale={stale}
        operationProblem={operationProblem}
        hasDisplayedCard={Boolean(displayedCard)}
        onReload={() => setReloadKey(value => value + 1)}
        onRecheckStale={reloadAfterStale}
      />

      {displayedCard && (
        <TeachingCardSection
          runId={runId}
          card={displayedCard}
          revealGuidance={revealGuidance}
          cardLoading={cardLoading}
          cardProblem={cardProblem}
          basesById={basesById}
          highlightSet={highlightSet}
          canCompareRound={canCompareRound}
          onOpenCompareRound={onOpenCompareRound}
          onOpenMaterial={handleMaterialOpen}
          onOpenAction={onOpenAction}
          onExperiment={onExperiment}
          promptSlot={
            currentPrompt && !feedback ? (
              <TeachingPromptSection
                card={displayedCard}
                prompt={currentPrompt}
                selectedChoiceId={selectedChoiceId}
                countInput={countInput}
                disabledForAnswer={disabledForAnswer}
                requirementMissing={requirementMissing}
                onSelectChoice={setSelectedChoiceId}
                onChangeCount={setCountInput}
                onSubmit={op => void submit(op)}
              />
            ) : feedback ? (
              <TeachingFeedbackBox
                feedback={feedback}
                assisted={thisWasAssisted}
                onRetry={retry}
                onClose={onClose}
              />
            ) : null
          }
        />
      )}

      <TeachingCandidateList
        page={page}
        disabled={candidateDisabled}
        onOpenCard={cardId => void openCard(cardId)}
      />
    </Box>
  );
}
