import type { RefObject } from 'react';
import { Box } from '@mui/material';
import type {
  RunMechanismIndex,
  ReaderActionDetail,
  ReaderActionSummary,
  ReaderModuleOccurrence,
  ReaderOverview,
  ReaderRecordSummary,
  ReaderRelationEdge,
  ReaderRelationsResponse,
  TeachingCard,
  TeachingFocus
} from '../../../api/reader';
import ResultTrailBar from '../ResultTrailBar';
import StepCausalCard from '../StepCausalCard';
import TeachingContrastPanel, { type TeachingMaterialOpenRequest } from '../TeachingContrastPanel';
import { TeachingLauncherBar } from './ReaderRunHeader';

interface ResultTrailViewState {
  active: boolean;
  loading: boolean;
  error: string;
  actionIds: string[];
  onlyTrail: boolean;
}

interface ReaderCenterPaneProps {
  runId: string;
  identity: string;
  accountEpoch: number;
  overview: ReaderOverview | null;
  actions: ReaderActionSummary[];
  selectedAction: ReaderActionSummary | null;
  selectedActionId: string | null;
  previousAction: ReaderActionSummary | null;
  nextAction: ReaderActionSummary | null;
  activeBranch: string;
  canCompareRound: boolean;
  mechanismsIndex: RunMechanismIndex | null;
  detail: ReaderActionDetail | null;
  detailLoading: boolean;
  detailError: string;
  selectedOccurrence: ReaderModuleOccurrence | null;
  relations: ReaderRelationsResponse | null;
  relationsDirection: 'UPSTREAM' | 'DOWNSTREAM';
  relationsLoading: boolean;
  relationsError: string;
  resultTrail: ResultTrailViewState;
  launcherRef: RefObject<HTMLButtonElement | null>;
  launcherFocus: TeachingFocus;
  contrastOpen: boolean;
  contrastFocus: TeachingFocus;
  contrastSession: number;
  modalOpen: boolean;
  assistedKeys: Set<string>;
  onPrevTrail: () => void;
  onNextTrail: () => void;
  onToggleOnlyTrail: () => void;
  onClearTrail: () => void;
  onOpenContrast: (focus: TeachingFocus) => void;
  onCloseContrast: () => void;
  onAssisted: (key: string) => void;
  onOpenMaterial: (request: TeachingMaterialOpenRequest) => void;
  onOpenAction: (actionId: string) => void;
  onReauthorize: () => void;
  onActiveCardChange: (card: TeachingCard | null) => void;
  onContrastExperiment: (experiment: 'E01' | 'E02', actionId: string) => void;
  onStepExperiment: () => void;
  onSelectModule: (occ: ReaderModuleOccurrence) => void;
  onInspectRecord: (rec: ReaderRecordSummary, blockId?: string) => void;
  onTraceDirection: (dir: 'UPSTREAM' | 'DOWNSTREAM') => void;
  onJumpToEndpoint: (direction: 'UPSTREAM' | 'DOWNSTREAM', edge: ReaderRelationEdge) => void;
  onSelectStep: (action: ReaderActionSummary) => void;
  onOpenCompare: () => void;
  onFollowResultTrail: () => void;
}

/** 阅读器中间主列：跨轮追踪条、教学对照入口以及因果卡 / 对照面板切换。 */
export function ReaderCenterPane({
  runId,
  identity,
  accountEpoch,
  overview,
  actions,
  selectedAction,
  selectedActionId,
  previousAction,
  nextAction,
  activeBranch,
  canCompareRound,
  mechanismsIndex,
  detail,
  detailLoading,
  detailError,
  selectedOccurrence,
  relations,
  relationsDirection,
  relationsLoading,
  relationsError,
  resultTrail,
  launcherRef,
  launcherFocus,
  contrastOpen,
  contrastFocus,
  contrastSession,
  modalOpen,
  assistedKeys,
  onPrevTrail,
  onNextTrail,
  onToggleOnlyTrail,
  onClearTrail,
  onOpenContrast,
  onCloseContrast,
  onAssisted,
  onOpenMaterial,
  onOpenAction,
  onReauthorize,
  onActiveCardChange,
  onContrastExperiment,
  onStepExperiment,
  onSelectModule,
  onInspectRecord,
  onTraceDirection,
  onJumpToEndpoint,
  onSelectStep,
  onOpenCompare,
  onFollowResultTrail
}: ReaderCenterPaneProps) {
  const focusKey =
    contrastFocus.kind === 'ACTION'
      ? contrastFocus.actionId
      : contrastFocus.kind === 'BRANCH'
        ? contrastFocus.branchId
        : '';

  const modelContext = mechanismsIndex?.items
    .flatMap(item => item.occurrences ?? [])
    .find(
      o =>
        selectedAction?.kind === 'MODEL_CALL' &&
        o.actionId === selectedActionId &&
        o.contextDetails &&
        Object.keys(o.contextDetails).length
    )?.contextDetails;

  return (
    <Box sx={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
      {resultTrail.active && (
        <ResultTrailBar
          loading={resultTrail.loading}
          error={resultTrail.error}
          actionIds={resultTrail.actionIds}
          selectedActionId={selectedAction?.actionId}
          onlyTrail={resultTrail.onlyTrail}
          onPrev={onPrevTrail}
          onNext={onNextTrail}
          onToggleFilter={onToggleOnlyTrail}
          onClear={onClearTrail}
        />
      )}
      {overview?.capabilities?.teachingContrastV1 && (
        <TeachingLauncherBar
          launcherRef={launcherRef}
          contrastOpen={contrastOpen}
          launcherFocus={launcherFocus}
          onOpenContrast={onOpenContrast}
        />
      )}
      {contrastOpen && overview?.capabilities?.teachingContrastV1 ? (
        <TeachingContrastPanel
          key={`${contrastFocus.kind}:${focusKey}:${contrastSession}`}
          runId={runId}
          identity={identity}
          accountEpoch={accountEpoch}
          initialFocus={contrastFocus}
          selectedAction={selectedAction}
          activeBranch={activeBranch}
          modalOpen={modalOpen}
          canCompareRound={canCompareRound}
          onOpenCompareRound={onOpenCompare}
          assistedKeys={assistedKeys}
          onAssisted={onAssisted}
          onClose={onCloseContrast}
          onOpenMaterial={onOpenMaterial}
          onOpenAction={onOpenAction}
          onReauthorize={onReauthorize}
          onActiveCardChange={onActiveCardChange}
          onExperiment={onContrastExperiment}
        />
      ) : (
        <StepCausalCard
          key={selectedAction?.actionId}
          template={overview?.capabilities?.lessonTemplateId ?? undefined}
          actions={actions}
          context={modelContext}
          onExperiment={onStepExperiment}
          action={selectedAction}
          detail={detail}
          loading={detailLoading}
          error={detailError}
          selectedOccurrenceId={selectedOccurrence?.occurrenceId ?? null}
          relations={relations}
          relationsDirection={relationsDirection}
          relationsLoading={relationsLoading}
          relationsError={relationsError}
          previousAction={previousAction}
          nextAction={nextAction}
          canCompareRound={canCompareRound}
          onSelectModule={onSelectModule}
          onInspectRecord={onInspectRecord}
          onTraceDirection={onTraceDirection}
          onJumpToEndpoint={onJumpToEndpoint}
          onSelectStep={onSelectStep}
          onOpenCompare={onOpenCompare}
          onFollowResultTrail={onFollowResultTrail}
          resultTrailLoading={resultTrail.loading}
        />
      )}
    </Box>
  );
}
