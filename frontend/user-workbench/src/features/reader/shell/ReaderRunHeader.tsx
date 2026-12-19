import type { RefObject } from 'react';
import { Box, Button, Stack } from '@mui/material';
import { Eye, PanelRight } from 'lucide-react';
import type { PlanStageSummary, TeachingFocus } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import StageStepper from '../StageStepper';

interface ReaderRunHeaderProps {
  stages: PlanStageSummary[];
  activeNodeId?: string | null;
  runPhase: string;
  mode: 'FOLLOW' | 'PIN';
  unseenStepsSincePin: number;
  stackLength: number;
  streamConnected: boolean;
  drawerInspectorOpen: boolean;
  onSelectStage: (nodeId: string) => void;
  onSelectOutcome: () => void;
  onFollowLive: () => void;
  onPopBack: () => void;
  onOpenInspector: () => void;
}

/** 运行主视图顶部阶段进度条与检视抽屉开关。 */
export function ReaderRunHeader({
  stages,
  activeNodeId,
  runPhase,
  mode,
  unseenStepsSincePin,
  stackLength,
  streamConnected,
  drawerInspectorOpen,
  onSelectStage,
  onSelectOutcome,
  onFollowLive,
  onPopBack,
  onOpenInspector
}: ReaderRunHeaderProps) {
  const { t } = useI18n();
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        flexWrap: 'wrap',
        '& > :first-of-type': { flex: '1 1 auto', minWidth: 0 }
      }}
    >
      <StageStepper
        stages={stages}
        activeNodeId={activeNodeId}
        runPhase={runPhase}
        mode={mode}
        unseenStepsSincePin={unseenStepsSincePin}
        stackLength={stackLength}
        streamConnected={streamConnected}
        onSelectStage={onSelectStage}
        onSelectOutcome={onSelectOutcome}
        onFollowLive={onFollowLive}
        onPopBack={onPopBack}
      />
      {!drawerInspectorOpen && (
        <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<PanelRight size={14} />}
            onClick={onOpenInspector}
            data-testid="open-mobile-inspector"
            sx={{ borderRadius: '10px' }}
          >
            {t('reader.inspectorTitle')}
          </Button>
        </Stack>
      )}
    </Box>
  );
}

interface TeachingLauncherBarProps {
  launcherRef: RefObject<HTMLButtonElement | null>;
  contrastOpen: boolean;
  launcherFocus: TeachingFocus;
  onOpenContrast: (focus: TeachingFocus) => void;
}

/** 2.2 教学对照入口按钮栏。 */
export function TeachingLauncherBar({
  launcherRef,
  contrastOpen,
  launcherFocus,
  onOpenContrast
}: TeachingLauncherBarProps) {
  const { t } = useI18n();
  return (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      sx={{ flexWrap: 'wrap', gap: 1 }}
      data-testid="teaching-launcher"
    >
      <Button
        ref={launcherRef}
        variant={contrastOpen ? 'contained' : 'outlined'}
        size="small"
        startIcon={<Eye size={15} />}
        aria-expanded={contrastOpen}
        onClick={() => onOpenContrast(launcherFocus)}
        data-testid="teaching-open"
        sx={{ minHeight: 44, borderRadius: '10px' }}
      >
        {t(
          launcherFocus.kind === 'OUTCOME'
            ? 'teaching.ui.openContrast'
            : 'teaching.ui.openCurrentContrast'
        )}
      </Button>
      {launcherFocus.kind !== 'OUTCOME' && (
        <Button
          variant="text"
          size="small"
          onClick={() => onOpenContrast({ kind: 'OUTCOME' })}
          data-testid="teaching-open-outcome"
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.openOutcome')}
        </Button>
      )}
    </Stack>
  );
}
