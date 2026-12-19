import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Box, useMediaQuery } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ReaderActionSummary,
  ReaderOverview,
  ReaderRecordSummary,
  ReaderRelationEdge,
  TeachingCard,
  TeachingFocus
} from '../../api/reader';
import { initialReaderState, readerReducer } from './readerReducer';
import { useAuth } from '../auth/AuthGate';
import { useI18n } from '../../i18n/I18nProvider';
import ReaderTopIsland, { type ReaderNavTab } from './ReaderTopIsland';
import ActionRail from './ActionRail';
import PayloadReaderModal, { type PayloadReaderViewMode } from './PayloadReaderModal';
import PendingCommandBar from './PendingCommandBar';
import type { TeachingMaterialOpenRequest } from './TeachingContrastPanel';
import {
  buildAnchor,
  createPlaceholderRecord,
  matchEndpointAction
} from './shell/readerShellHelpers';
import { ReaderRunHeader } from './shell/ReaderRunHeader';
import { ReaderCenterPane } from './shell/ReaderCenterPane';
import { ReaderInspectorDrawer, ReaderWideInspectorColumn } from './shell/ReaderInspectorDrawer';
import {
  ReaderOverviewError,
  ReaderOverviewLoading,
  ReaderSecondaryTabContent
} from './shell/ReaderShellStates';
import { useReaderActionDetail } from './shell/useReaderActionDetail';
import { useReaderQueries } from './shell/useReaderQueries';
import { useResultTrail } from './shell/useResultTrail';

interface Props {
  runId: string;
  initialOverview?: ReaderOverview | null;
  liveLastRunSeq?: number | null;
  streamConnected?: boolean;
  onSwitchToClassic: () => void;
}

interface ModalState {
  open: boolean;
  record: ReaderRecordSummary | null;
  blockId?: string;
  initialTab: 'payload' | 'search' | 'compare';
  preferredViewMode?: PayloadReaderViewMode;
  actionId?: string;
  actionRevision?: number;
}

const CLOSED_MODAL: ModalState = { open: false, record: null, initialTab: 'payload' };

/** InsideAgent 2.0/2.2 因果阅读器主壳层：查询、详情与跨轮追踪已拆分至 shell/ Hooks。 */
export default function ReaderPageShell({
  runId,
  initialOverview = null,
  liveLastRunSeq = null,
  streamConnected = true,
  onSwitchToClassic
}: Props) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const auth = useAuth() as { user?: { id?: string; username?: string } } | null;
  const identity = auth?.user?.id ?? auth?.user?.username ?? '';
  const accountEpoch = useMemo(
    () => identity.split('').reduce((v, ch) => (Math.imul(v, 31) + ch.charCodeAt(0)) | 0, 0),
    [identity]
  );

  const isWideThreeCol = useMediaQuery('(min-width: 1280px)');
  const [navTab, setNavTab] = useState<ReaderNavTab>('run');
  const [mechFocusTopic, setMechFocusTopic] = useState<string | null>(null);
  const [drawerInspectorOpen, setDrawerInspectorOpen] = useState(false);
  const [pendingDrawerOpen, setPendingDrawerOpen] = useState(false);
  const [state, dispatch] = useReducer(readerReducer, undefined, () =>
    initialReaderState(runId, accountEpoch)
  );

  const [payloadModal, setPayloadModal] = useState<ModalState>(CLOSED_MODAL);
  const [experimentPreset, setExperimentPreset] = useState<'E01' | 'E02'>('E01');
  const [contrastOpen, setContrastOpen] = useState(false);
  const [contrastFocus, setContrastFocus] = useState<TeachingFocus>({ kind: 'OUTCOME' });
  const [contrastSession, setContrastSession] = useState(0);
  const [activeTeachingCard, setActiveTeachingCard] = useState<TeachingCard | null>(null);
  const [teachingAssisted, setTeachingAssisted] = useState<Set<string>>(() => new Set());
  const contrastLauncherRef = useRef<HTMLButtonElement | null>(null);
  const contrastReturnFocusRef = useRef<TeachingFocus | null>(null);
  const inspectorDismissedRef = useRef(false);
  const [accessLost, setAccessLost] = useState(false);

  const onWatermarkAdvance = useCallback(() => dispatch({ type: 'LIVE_WATERMARK_ADVANCED' }), []);
  const { overviewQuery, overview, actionsQuery, mechanismsQuery, branches, actions } =
    useReaderQueries({
      runId,
      identity,
      accountEpoch,
      locale,
      activeBranch: state.activeBranch,
      accessLost,
      initialOverview,
      liveLastRunSeq,
      streamConnected,
      t,
      onWatermarkAdvance
    });

  const selectedActionId = state.current?.actionId ?? actions[actions.length - 1]?.actionId ?? null;
  const selectedActionIndex = useMemo(
    () => actions.findIndex(a => a.actionId === selectedActionId),
    [actions, selectedActionId]
  );
  const selectedAction =
    selectedActionIndex >= 0 ? actions[selectedActionIndex] : (actions[actions.length - 1] ?? null);
  const previousAction = selectedActionIndex > 0 ? actions[selectedActionIndex - 1] : null;
  const nextAction =
    selectedActionIndex >= 0 && selectedActionIndex < actions.length - 1
      ? actions[selectedActionIndex + 1]
      : null;

  const prevModelCallAction = useMemo(() => {
    if (selectedActionIndex <= 0) return null;
    for (let i = selectedActionIndex - 1; i >= 0; i -= 1) {
      const a = actions[i];
      const s = selectedAction?.scope;
      if (
        a.kind === 'MODEL_CALL' &&
        s &&
        a.scope.agentId === s.agentId &&
        a.scope.branchId === s.branchId &&
        a.scope.nodeId === s.nodeId &&
        a.scope.attemptId === s.attemptId
      )
        return a;
    }
    return null;
  }, [actions, selectedActionIndex, selectedAction]);

  const detail = useReaderActionDetail({ runId, identity, accessLost, selectedAction });

  const handleSelectAction = useCallback(
    (action: ReaderActionSummary, pushToStack = true) => {
      setNavTab('run');
      dispatch({
        type: 'SELECT_ACTION',
        anchor: buildAnchor(accountEpoch, runId, action),
        pushToStack
      });
    },
    [accountEpoch, runId]
  );

  const handleJumpToActionId = useCallback(
    (actionId: string) => {
      const target = actions.find(a => a.actionId === actionId);
      if (target) handleSelectAction(target, true);
    },
    [actions, handleSelectAction]
  );

  const pin = useCallback(() => {
    if (selectedAction && state.mode === 'FOLLOW') handleSelectAction(selectedAction, false);
  }, [selectedAction, state.mode, handleSelectAction]);

  const trail = useResultTrail({
    runId,
    actions,
    selectedAction,
    selectedDetail: detail.selectedDetail,
    t,
    onPin: pin,
    onJumpToActionId: handleJumpToActionId
  });

  const resetAllPanels = useCallback(() => {
    detail.resetActionDetail();
    trail.clearResultTrail();
    setPayloadModal(CLOSED_MODAL);
    setExperimentPreset('E01');
    setContrastOpen(false);
    setActiveTeachingCard(null);
    contrastReturnFocusRef.current = null;
    inspectorDismissedRef.current = false;
    setTeachingAssisted(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.resetActionDetail, trail.clearResultTrail]);

  useEffect(() => {
    setAccessLost(false);
    const revoke = (event: Event) => {
      if ((event as CustomEvent).detail !== encodeURIComponent(runId)) return;
      setAccessLost(true);
      resetAllPanels();
      dispatch({ type: 'RESET_FOR_RUN', runId, accountEpoch });
      queryClient.removeQueries({
        predicate: q =>
          q.queryKey[0] === 'reader' && q.queryKey[2] === identity && q.queryKey[4] === runId
      });
    };
    window.addEventListener('reader-access-lost', revoke);
    return () => window.removeEventListener('reader-access-lost', revoke);
  }, [identity, accountEpoch, runId, queryClient, resetAllPanels]);

  const resetKey = `${runId}\0${accountEpoch}\0${identity}`;
  const lastResetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (lastResetKeyRef.current === resetKey) return;
    lastResetKeyRef.current = resetKey;
    resetAllPanels();
    dispatch({ type: 'RESET_FOR_RUN', runId, accountEpoch });
    setNavTab('run');
    setMechFocusTopic(null);
    setDrawerInspectorOpen(false);
    setPendingDrawerOpen(false);
    setContrastFocus({ kind: 'OUTCOME' });
  }, [resetKey, runId, accountEpoch, resetAllPanels]);

  useEffect(() => {
    if (actions.length === 0) return;
    const latest = actions[actions.length - 1];
    if (state.mode === 'FOLLOW' && (!state.current || state.current.actionId !== latest.actionId)) {
      dispatch({ type: 'FOLLOW_LIVE', anchor: buildAnchor(accountEpoch, runId, latest) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions]);

  const selectedOccurrence = useMemo(() => {
    const list = detail.selectedDetail?.modules ?? [];
    return list.length === 0
      ? null
      : (list.find(m => m.occurrenceId === detail.selectedOccurrenceId) ?? list[0]);
  }, [detail.selectedDetail, detail.selectedOccurrenceId]);

  const activeMechanismDef = useMemo(
    () =>
      selectedOccurrence && mechanismsQuery.data
        ? (mechanismsQuery.data.items.find(
            i => i.definition.moduleKey === selectedOccurrence.moduleKey
          )?.definition ?? null)
        : null,
    [selectedOccurrence, mechanismsQuery.data]
  );

  const openContrast = (focus: TeachingFocus) => {
    pin();
    contrastReturnFocusRef.current = null;
    setContrastFocus(focus);
    setContrastSession(v => v + 1);
    setContrastOpen(true);
    if (isWideThreeCol && !inspectorDismissedRef.current) setDrawerInspectorOpen(true);
  };

  const closeContrast = useCallback(() => {
    contrastReturnFocusRef.current = null;
    setContrastOpen(false);
    setActiveTeachingCard(null);
    window.requestAnimationFrame(() => contrastLauncherRef.current?.focus());
  }, []);

  const handleOpenTeachingMaterial = (request: TeachingMaterialOpenRequest) => {
    pin();
    setPayloadModal({
      open: true,
      record: createPlaceholderRecord(request),
      blockId: request.blockId ?? undefined,
      initialTab: 'payload',
      preferredViewMode: request.preferredViewMode,
      actionId: request.actionId,
      actionRevision: request.actionRevision
    });
  };

  const handleTeachingAssisted = useCallback((key: string) => {
    setTeachingAssisted(prev => (prev.has(key) ? prev : new Set(prev).add(key)));
  }, []);
  const handleTeachingReauthorize = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ['reader'] }),
    [queryClient]
  );
  const handleActiveCardChange = useCallback(
    (card: TeachingCard | null) => setActiveTeachingCard(card),
    []
  );
  const handleContrastAction = useCallback(
    (actionId: string) => {
      setContrastOpen(false);
      handleJumpToActionId(actionId);
      window.requestAnimationFrame(() => contrastLauncherRef.current?.focus());
    },
    [handleJumpToActionId]
  );
  const handleJumpToEndpoint = (direction: 'UPSTREAM' | 'DOWNSTREAM', edge: ReaderRelationEdge) => {
    const matched = matchEndpointAction(actions, direction === 'UPSTREAM' ? edge.from : edge.to);
    if (matched) handleSelectAction(matched, true);
  };
  const openCompareModal = () => {
    pin();
    const rec =
      detail.selectedDetail?.records?.find(r => r.direction === 'INPUT') ??
      detail.selectedDetail?.records?.[0] ??
      null;
    if (rec) setPayloadModal({ open: true, record: rec, initialTab: 'compare' });
  };

  if (overviewQuery.isLoading && !overview) return <ReaderOverviewLoading />;
  if (
    accessLost ||
    overviewQuery.isError ||
    actionsQuery.isError ||
    (mechanismsQuery.isError && !mechanismsQuery.data && !overview)
  ) {
    return <ReaderOverviewError onSwitchToClassic={onSwitchToClassic} />;
  }

  const workspaceSummary = overview?.workspaceScope?.fileScopes?.length
    ? `${overview.workspaceScope.writeEnabled ? t('reader.scopeWritable') : t('reader.scopeReadonly')} · ${overview.workspaceScope.fileScopes.join(', ')}`
    : t('reader.scopeDefault');
  const pendingItems = overview?.pending ?? [];
  const launcherFocus: TeachingFocus =
    selectedAction && selectedAction.kind !== 'OUTCOME'
      ? { kind: 'ACTION', actionId: selectedAction.actionId }
      : { kind: 'OUTCOME' };
  const handleInspectorOpenMechanisms = (topicKey?: string) => {
    setMechFocusTopic(topicKey ?? null);
    setNavTab('mechanisms');
    setDrawerInspectorOpen(false);
  };
  const handleInspectorInspectRecord = (rec: ReaderRecordSummary) => {
    setPayloadModal({ open: true, record: rec, initialTab: 'payload' });
    setDrawerInspectorOpen(false);
  };

  return (
    <Box
      data-testid="reader-page-shell"
      sx={{
        maxWidth: 1440,
        width: '100%',
        minWidth: 0,
        mx: 'auto',
        px: { xs: 1.5, sm: 2.5 },
        py: 2,
        display: 'flex',
        flexDirection: 'column',
        gap: 2
      }}
    >
      <ReaderTopIsland
        goal={overview?.goal || ''}
        phase={overview?.phase || 'UNKNOWN'}
        workspaceSummary={workspaceSummary}
        navTab={navTab}
        onChangeTab={tab => {
          contrastReturnFocusRef.current = null;
          setContrastOpen(false);
          setActiveTeachingCard(null);
          if (tab !== 'run') pin();
          setNavTab(tab);
        }}
        pendingCount={pendingItems.length}
        onOpenPending={() => setPendingDrawerOpen(v => !v)}
        onSwitchToClassic={onSwitchToClassic}
      />
      {(pendingDrawerOpen || pendingItems.length > 0) && overview && (
        <PendingCommandBar
          runId={runId}
          phase={overview.phase}
          lastRunSeq={overview.lastRunSeq}
          pending={pendingItems}
          onRefreshOverview={() => void queryClient.invalidateQueries({ queryKey: ['reader'] })}
        />
      )}
      {navTab === 'run' && (
        <>
          <ReaderRunHeader
            stages={overview?.capabilities?.planStages ?? []}
            activeNodeId={selectedAction?.scope?.nodeId}
            runPhase={overview?.phase || 'UNKNOWN'}
            mode={state.mode}
            unseenStepsSincePin={state.unseenStepsSincePin}
            stackLength={state.stack.length}
            streamConnected={streamConnected}
            drawerInspectorOpen={drawerInspectorOpen}
            onSelectStage={nodeId => {
              setContrastOpen(false);
              const target = actions.find(a => a.scope?.nodeId === nodeId);
              if (target) handleSelectAction(target, true);
            }}
            onSelectOutcome={() => {
              setContrastOpen(false);
              const outcome =
                actions.find(a => a.kind === 'OUTCOME') ?? actions[actions.length - 1];
              if (outcome) handleSelectAction(outcome, true);
            }}
            onFollowLive={() => {
              const latest = actions[actions.length - 1];
              dispatch({
                type: 'FOLLOW_LIVE',
                pushCurrent: true,
                anchor: latest ? buildAnchor(accountEpoch, runId, latest) : undefined
              });
            }}
            onPopBack={() => {
              dispatch({ type: 'POP_BACK' });
              setNavTab('run');
            }}
            onOpenInspector={() => {
              pin();
              setDrawerInspectorOpen(true);
            }}
          />
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: 'minmax(0,1fr)',
                md:
                  isWideThreeCol && drawerInspectorOpen
                    ? '235px minmax(0,1fr) 300px'
                    : 'minmax(248px, 23%) minmax(0,1fr)'
              },
              gap: 2,
              alignItems: 'start'
            }}
          >
            <ActionRail
              actions={actions}
              selectedActionId={selectedAction?.actionId}
              branches={branches}
              activeBranch={state.activeBranch}
              trailActionIds={trail.trailIdSet}
              trailFilterOnly={trail.resultTrail.active && trail.resultTrail.onlyTrail}
              onSelectBranch={branch => {
                setContrastOpen(false);
                setActiveTeachingCard(null);
                dispatch({ type: 'SET_BRANCH', branch });
              }}
              onSelectAction={act => {
                setContrastOpen(false);
                setActiveTeachingCard(null);
                handleSelectAction(act, true);
              }}
              onOpenMechanisms={() => {
                pin();
                setContrastOpen(false);
                setActiveTeachingCard(null);
                setMechFocusTopic(null);
                setNavTab('mechanisms');
              }}
            />
            <ReaderCenterPane
              runId={runId}
              identity={identity}
              accountEpoch={accountEpoch}
              overview={overview}
              actions={actions}
              selectedAction={selectedAction}
              selectedActionId={selectedActionId}
              previousAction={previousAction}
              nextAction={nextAction}
              activeBranch={state.activeBranch}
              canCompareRound={Boolean(prevModelCallAction)}
              mechanismsIndex={mechanismsQuery.data ?? null}
              detail={detail.selectedDetail}
              detailLoading={detail.detailLoading}
              detailError={detail.detailError}
              selectedOccurrence={selectedOccurrence}
              relations={detail.relations}
              relationsDirection={detail.relationsDirection}
              relationsLoading={detail.relationsLoading}
              relationsError={detail.relationsError}
              resultTrail={trail.resultTrail}
              launcherRef={contrastLauncherRef}
              launcherFocus={launcherFocus}
              contrastOpen={contrastOpen}
              contrastFocus={contrastFocus}
              contrastSession={contrastSession}
              modalOpen={payloadModal.open}
              assistedKeys={teachingAssisted}
              onPrevTrail={() => trail.navigateTrailStep(-1)}
              onNextTrail={() => trail.navigateTrailStep(1)}
              onToggleOnlyTrail={trail.toggleOnlyTrail}
              onClearTrail={trail.clearResultTrail}
              onOpenContrast={openContrast}
              onCloseContrast={closeContrast}
              onAssisted={handleTeachingAssisted}
              onOpenMaterial={handleOpenTeachingMaterial}
              onOpenAction={handleContrastAction}
              onReauthorize={handleTeachingReauthorize}
              onActiveCardChange={handleActiveCardChange}
              onContrastExperiment={(experiment, actionId) => {
                contrastReturnFocusRef.current = { kind: 'ACTION', actionId };
                setExperimentPreset(experiment === 'E02' ? 'E02' : 'E01');
                setContrastOpen(false);
                setActiveTeachingCard(null);
                handleJumpToActionId(actionId);
                setNavTab('experiments');
              }}
              onStepExperiment={() => {
                pin();
                setNavTab('experiments');
              }}
              onSelectModule={occ => {
                pin();
                detail.setSelectedOccurrenceId(occ.occurrenceId);
                setDrawerInspectorOpen(true);
              }}
              onInspectRecord={(rec, blockId) => {
                pin();
                setPayloadModal({ open: true, record: rec, blockId, initialTab: 'payload' });
              }}
              onTraceDirection={dir => {
                pin();
                void detail.traceDirection(dir);
              }}
              onJumpToEndpoint={handleJumpToEndpoint}
              onSelectStep={act => handleSelectAction(act, true)}
              onOpenCompare={openCompareModal}
              onFollowResultTrail={() => void trail.followResultTrail()}
            />
            {isWideThreeCol && drawerInspectorOpen && (
              <ReaderWideInspectorColumn
                action={selectedAction}
                detail={detail.selectedDetail}
                selectedOccurrence={selectedOccurrence}
                mechanismDef={activeMechanismDef}
                teachingCard={contrastOpen ? activeTeachingCard : null}
                onDismiss={() => {
                  inspectorDismissedRef.current = true;
                  setDrawerInspectorOpen(false);
                }}
                onOpenMechanisms={handleInspectorOpenMechanisms}
                onInspectRecord={handleInspectorInspectRecord}
              />
            )}
          </Box>
          <ReaderInspectorDrawer
            isWideThreeCol={isWideThreeCol}
            open={drawerInspectorOpen}
            action={selectedAction}
            detail={detail.selectedDetail}
            selectedOccurrence={selectedOccurrence}
            mechanismDef={activeMechanismDef}
            teachingCard={contrastOpen ? activeTeachingCard : null}
            onCloseDrawer={() => setDrawerInspectorOpen(false)}
            onOpenMechanisms={handleInspectorOpenMechanisms}
            onInspectRecord={handleInspectorInspectRecord}
          />
        </>
      )}
      <ReaderSecondaryTabContent
        navTab={navTab}
        runId={runId}
        actions={actions}
        selectedActionId={selectedActionId}
        mechanismsIndex={mechanismsQuery.data ?? null}
        mechanismsLoading={mechanismsQuery.isLoading}
        mechFocusTopic={mechFocusTopic}
        experimentPreset={experimentPreset}
        onJumpToAction={handleJumpToActionId}
        onBackToStep={() => setNavTab('run')}
        onBackFromExperiment={() => {
          const returnFocus = contrastReturnFocusRef.current;
          contrastReturnFocusRef.current = null;
          setNavTab('run');
          if (returnFocus) {
            setContrastFocus(returnFocus);
            setContrastSession(v => v + 1);
            setContrastOpen(true);
          }
        }}
      />
      <PayloadReaderModal
        open={payloadModal.open}
        runId={runId}
        actionId={payloadModal.actionId ?? selectedAction?.actionId ?? ''}
        actionRevision={payloadModal.actionRevision ?? selectedAction?.revision ?? 1}
        record={payloadModal.record}
        compareLeftActionId={prevModelCallAction?.actionId ?? null}
        initialBlockId={payloadModal.blockId}
        initialTab={payloadModal.initialTab}
        preferredViewMode={payloadModal.preferredViewMode}
        onClose={() => setPayloadModal(CLOSED_MODAL)}
      />
    </Box>
  );
}
