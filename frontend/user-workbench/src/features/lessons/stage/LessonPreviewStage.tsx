import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  CircularProgress,
  Collapse,
  Divider,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Terminal,
  Wifi
} from 'lucide-react';
import {
  BUILTIN_DEMO_CONNECTION_ID,
  type LessonLaunchView,
  type LessonPreviewResponse,
  type LessonTemplateView
} from '../../../api/lessons';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import type { ModelConnectionItem } from './types';

interface LessonPreviewStageProps {
  templateId: 'shipping-v1' | 'activities-v1';
  selectedTemplate?: LessonTemplateView;
  connections: ModelConnectionItem[];
  connectionId: string;
  selectedConnection: ModelConnectionItem | null;
  preview: LessonPreviewResponse | null;
  previewLoading: boolean;
  previewError: string;
  isBuiltinDemo: boolean;
  isLocalEndpoint: boolean;
  testBusy: boolean;
  testNotice: { kind: 'success' | 'error'; text: string } | null;
  maxRoundsOverride: number | null;
  starterExpanded: boolean;
  launching: boolean;
  launchState: LessonLaunchView | null;
  launchError: string;
  onChangeTemplate: (next: 'shipping-v1' | 'activities-v1') => void;
  onChangeConnection: (nextId: string) => void;
  onTestConnection: () => void;
  onCloseTestNotice: () => void;
  onRetryPreview: () => void;
  onChangeMaxRounds: (rounds: number) => void;
  onToggleStarter: () => void;
  onBackToConnect: () => void;
  onLaunch: () => void;
}

/** F02 首课预览与幂等启动舞台。 */
export function LessonPreviewStage({
  templateId,
  selectedTemplate,
  connections,
  connectionId,
  selectedConnection,
  preview,
  previewLoading,
  previewError,
  isBuiltinDemo,
  isLocalEndpoint,
  testBusy,
  testNotice,
  maxRoundsOverride,
  starterExpanded,
  launching,
  launchState,
  launchError,
  onChangeTemplate,
  onChangeConnection,
  onTestConnection,
  onCloseTestNotice,
  onRetryPreview,
  onChangeMaxRounds,
  onToggleStarter,
  onBackToConnect,
  onLaunch
}: LessonPreviewStageProps) {
  const { t } = useI18n();
  return (
    <Stack spacing={2.5} data-testid="lesson-f02-preview">
      <Box>
        <Typography component="h1" sx={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.01em' }}>
          {templateId === 'shipping-v1'
            ? t('lesson.f02ShippingTitle')
            : t('lesson.f02ActivitiesTitle')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {selectedTemplate?.goal || t('lesson.f02SubtitleFallback')}
        </Typography>
      </Box>

      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        value={templateId}
        onChange={(_, val) => val && onChangeTemplate(val)}
        aria-label={t('lesson.templateSwitchAria')}
        sx={{
          bgcolor: 'var(--wb-surface-subtle)',
          p: 0.5,
          borderRadius: '10px',
          '& .MuiToggleButton-root': {
            flex: 1,
            border: 0,
            borderRadius: '8px',
            py: 0.75,
            fontSize: 13
          }
        }}
      >
        <ToggleButton value="shipping-v1" data-testid="launch-lesson-shipping">
          {t('lesson.templateTabShipping')}
        </ToggleButton>
        <ToggleButton value="activities-v1" data-testid="launch-lesson-activities">
          {t('lesson.templateTabActivities')}
        </ToggleButton>
      </ToggleButtonGroup>

      {previewLoading && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 2 }}>
          <CircularProgress size={16} />
          <Typography variant="body2" color="text.secondary">
            {t('lesson.previewLoading')}
          </Typography>
        </Stack>
      )}

      {previewError && (
        <Alert
          severity="error"
          action={
            <Button size="small" color="inherit" onClick={onRetryPreview}>
              {t('lesson.retryRefresh')}
            </Button>
          }
        >
          {previewError}
        </Alert>
      )}

      {preview && (
        <Stack spacing={1.5}>
          <Box
            sx={{
              p: 2,
              borderRadius: '12px',
              border: `1px solid ${googleTokens.outline}`,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '110px 1fr auto' },
              gap: 1.25,
              alignItems: 'center'
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {t('lesson.usageLabel')}
            </Typography>
            <Box sx={{ minWidth: 0 }}>
              <TextField
                select
                size="small"
                value={connectionId}
                onChange={e => onChangeConnection(e.target.value)}
                fullWidth
                slotProps={{ htmlInput: { 'data-testid': 'lesson-connection-select' } }}
              >
                <MenuItem value={BUILTIN_DEMO_CONNECTION_ID}>
                  {t('lesson.builtinDemoOption')}
                </MenuItem>
                {connections.map(conn => (
                  <MenuItem key={conn.id} value={conn.id}>
                    {conn.displayName ||
                      `${conn.providerLabel || conn.providerType} / ${conn.modelName}`}
                  </MenuItem>
                ))}
              </TextField>
              <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center', flexWrap: 'wrap', mt: 0.6 }}
              >
                {isBuiltinDemo ? (
                  <Chip
                    size="small"
                    color="info"
                    variant="outlined"
                    data-testid="lesson-builtin-demo-badge"
                    label={t('lesson.builtinDemoBadge')}
                    sx={{ height: 22, fontSize: 11.5 }}
                  />
                ) : (
                  <Typography variant="caption" color="text.secondary">
                    {isLocalEndpoint
                      ? t('lesson.endpointLocalNote')
                      : t('lesson.endpointCloudNote')}
                  </Typography>
                )}
              </Stack>
            </Box>
            {!isBuiltinDemo && (
              <Button
                size="small"
                variant="outlined"
                disabled={testBusy}
                onClick={onTestConnection}
                startIcon={testBusy ? <CircularProgress size={13} /> : <Wifi size={14} />}
                data-testid="lesson-test-connection"
                sx={{ borderRadius: '10px', flexShrink: 0 }}
              >
                {t('lesson.testConnectionBtn')}
              </Button>
            )}
          </Box>

          {testNotice && (
            <Alert severity={testNotice.kind} onClose={onCloseTestNotice}>
              {testNotice.text}
            </Alert>
          )}

          <Box
            sx={{
              p: 2,
              borderRadius: '12px',
              bgcolor: 'var(--wb-surface-subtle)',
              border: `1px solid ${googleTokens.outline}`,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
              gap: 1.25,
              alignItems: 'start'
            }}
          >
            <Typography variant="body2" sx={{ color: 'var(--ia-accent-main)', fontWeight: 500 }}>
              {t('lesson.scopeLabel')}
            </Typography>
            <Stack spacing={0.5}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <ShieldCheck size={15} />
                <Typography
                  sx={{
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: 'var(--ia-accent-main)',
                    fontFamily: googleTokens.mono
                  }}
                >
                  {preview.writeEnabled
                    ? t('lesson.writableBadge', { paths: preview.writePaths.join(', ') })
                    : t('lesson.readonlyBadge', { paths: preview.readPaths.join(', ') })}
                </Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {preview.isolationSummary}
              </Typography>
            </Stack>
          </Box>

          <Box
            sx={{
              p: 2,
              borderRadius: '12px',
              border: `1px solid ${googleTokens.outline}`,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
              gap: 1.25,
              alignItems: 'start'
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {t('lesson.costLabel')}
            </Typography>
            <Stack spacing={1}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                {preview.costRangeOrUnknown.summary}
              </Typography>
              <Stack
                direction="row"
                spacing={1}
                sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.75 }}
              >
                <Chip
                  size="small"
                  label={`${t('lesson.maxRoundsLabel')}: ${preview.limits.maxRounds}`}
                  sx={{ fontVariantNumeric: 'tabular-nums' }}
                />
                <Chip
                  size="small"
                  label={`${t('lesson.maxToolsLabel')}: ${preview.limits.maxTools}`}
                  sx={{ fontVariantNumeric: 'tabular-nums' }}
                />
                <Chip
                  size="small"
                  label={`${t('lesson.maxSecondsLabel')}: ${preview.limits.maxSeconds}s`}
                  sx={{ fontVariantNumeric: 'tabular-nums' }}
                />
                <TextField
                  size="small"
                  select
                  label={t('lesson.adjustRounds')}
                  value={maxRoundsOverride ?? preview.limits.maxRounds}
                  onChange={e => onChangeMaxRounds(Number(e.target.value))}
                  sx={{ minWidth: 120 }}
                >
                  {[4, 6, 8, 10, 12].map(n => (
                    <MenuItem key={n} value={n}>
                      {n}
                    </MenuItem>
                  ))}
                </TextField>
              </Stack>
            </Stack>
          </Box>

          <Box
            sx={{
              px: 2,
              py: 1.25,
              borderRadius: '12px',
              border: `1px solid ${googleTokens.outline}`
            }}
          >
            <ButtonBase
              onClick={onToggleStarter}
              sx={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                py: 0.25
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Terminal size={14} />
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {t('lesson.starterFileLabel')}: {preview.starterFile.path}
                </Typography>
              </Stack>
              {starterExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </ButtonBase>
            <Collapse in={starterExpanded}>
              <Box
                component="pre"
                sx={{
                  mt: 1,
                  p: 1.5,
                  borderRadius: '10px',
                  bgcolor: 'var(--wb-surface-subtle)',
                  fontFamily: googleTokens.mono,
                  fontSize: 12,
                  overflowX: 'auto',
                  m: 0
                }}
              >
                {preview.starterFile.content}
              </Box>
              {preview.stages.length > 0 && (
                <Stack direction="row" spacing={0.75} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
                  {preview.stages.map(st => (
                    <Chip key={st.id} size="small" label={st.label} />
                  ))}
                </Stack>
              )}
            </Collapse>
          </Box>
        </Stack>
      )}

      {launchState && !launchState.runId && !launchError && (
        <Alert severity="info" icon={<CircularProgress size={16} />}>
          {t('lesson.launching')} ({launchState.status})
        </Alert>
      )}

      {launchError && (
        <Alert severity="error" data-testid="lesson-launch-error">
          {launchError}
        </Alert>
      )}

      <Divider />

      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.5}
        sx={{ alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Button
            size="small"
            variant="text"
            startIcon={<ArrowLeft size={15} />}
            onClick={onBackToConnect}
            data-testid="lesson-back-to-connect"
          >
            {t('lesson.modifyConnection')}
          </Button>
          {selectedConnection && (
            <Typography variant="caption" color="text.secondary" noWrap>
              {selectedConnection.displayName || selectedConnection.modelName}
            </Typography>
          )}
        </Stack>

        <Button
          variant="contained"
          disabled={!preview || launching || previewLoading}
          onClick={onLaunch}
          endIcon={
            launching ? <CircularProgress size={14} color="inherit" /> : <ArrowRight size={16} />
          }
          data-testid="lesson-confirm-launch"
          sx={{ borderRadius: '10px', px: 2.5, py: 1 }}
        >
          {templateId === 'shipping-v1'
            ? t('lesson.confirmLaunch')
            : t('lesson.confirmLaunchTransfer')}
        </Button>
      </Stack>
    </Stack>
  );
}
