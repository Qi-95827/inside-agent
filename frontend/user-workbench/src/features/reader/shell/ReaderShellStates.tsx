import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import type { RunMechanismIndex, ReaderActionSummary } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import MechanismIndexView from '../MechanismIndexView';
import ExperimentLabView from '../ExperimentLabView';

/** 阅读器概览首屏加载态。 */
export function ReaderOverviewLoading() {
  const { t } = useI18n();
  return (
    <Stack
      direction="row"
      spacing={1.5}
      sx={{ height: '100%', alignItems: 'center', justifyContent: 'center', p: 4 }}
    >
      <CircularProgress size={20} />
      <Typography variant="body2" color="text.secondary">
        {t('reader.loadingOverview')}
      </Typography>
    </Stack>
  );
}

interface ReaderOverviewErrorProps {
  onSwitchToClassic: () => void;
}

/** 阅读器概览不可用或权限失效时的降级提示。 */
export function ReaderOverviewError({ onSwitchToClassic }: ReaderOverviewErrorProps) {
  const { t } = useI18n();
  return (
    <Box sx={{ maxWidth: 680, mx: 'auto', p: 3 }}>
      <Alert
        severity="warning"
        action={
          <Button size="small" color="inherit" onClick={onSwitchToClassic}>
            {t('reader.switchToClassic')}
          </Button>
        }
      >
        {t('reader.overviewUnavailable')}
      </Alert>
    </Box>
  );
}

interface ReaderSecondaryTabContentProps {
  navTab: 'run' | 'mechanisms' | 'experiments';
  runId: string;
  actions: ReaderActionSummary[];
  selectedActionId: string | null;
  mechanismsIndex: RunMechanismIndex | null;
  mechanismsLoading: boolean;
  mechFocusTopic: string | null;
  experimentPreset: 'E01' | 'E02';
  onJumpToAction: (actionId: string) => void;
  onBackToStep: () => void;
  onBackFromExperiment: () => void;
}

/** 机制索引与实验推演两个二级标签页渲染容器。 */
export function ReaderSecondaryTabContent({
  navTab,
  runId,
  actions,
  selectedActionId,
  mechanismsIndex,
  mechanismsLoading,
  mechFocusTopic,
  experimentPreset,
  onJumpToAction,
  onBackToStep,
  onBackFromExperiment
}: ReaderSecondaryTabContentProps) {
  if (navTab === 'mechanisms') {
    return (
      <MechanismIndexView
        actions={actions}
        currentId={selectedActionId}
        index={mechanismsIndex}
        loading={mechanismsLoading}
        initialTopicKey={mechFocusTopic}
        onJumpToAction={onJumpToAction}
        onBackToStep={onBackToStep}
      />
    );
  }
  if (navTab === 'experiments') {
    return (
      <ExperimentLabView
        runId={runId}
        actions={actions}
        selectedActionId={selectedActionId ?? undefined}
        initialPresetKind={experimentPreset}
        onJumpToAction={onJumpToAction}
        onBackToStep={onBackFromExperiment}
      />
    );
  }
  return null;
}
