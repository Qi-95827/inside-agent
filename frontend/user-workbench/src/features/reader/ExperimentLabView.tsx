import { writes } from './teaching';
import { VersionRows } from './TeachingBody';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import { ArrowLeft, FlaskConical, RotateCcw } from 'lucide-react';
import { readerApi, type ExperimentResponse, type ReaderActionSummary } from '../../api/reader';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import { humanActionTitle, isWriteToolAction } from './readerCopy';

function translateOrFallback(
  t: (key: string, params?: Record<string, unknown>) => string,
  key: string,
  fallback: string
): string {
  const translated = t(key);
  return translated === key ? fallback : translated;
}

function formatExperimentError(
  err: unknown,
  t: (key: string, params?: Record<string, unknown>) => string
): string {
  if (err && typeof err === 'object') {
    const anyErr = err as { body?: { code?: string; message?: string }; message?: string };
    const code = anyErr.body?.code;
    if (code) {
      const codeKey = `reader.exp.errCode.${code}`;
      const translated = t(codeKey);
      if (translated !== codeKey) return translated;
    }
    if (anyErr.body?.message) return anyErr.body.message;
    if (anyErr.message) return anyErr.message;
  }
  return String(err);
}

interface Props {
  runId: string;
  actions: ReaderActionSummary[];
  selectedActionId?: string | null;
  initialPresetKind?: 'E01' | 'E02';
  onJumpToAction: (actionId: string) => void;
  onBackToStep: () => void;
}

type ExperimentPresetKind = 'E01' | 'E02';

function resolveInitialTargetActionId(
  presetKind: ExperimentPresetKind,
  actions: ReaderActionSummary[],
  selectedActionId?: string | null
): string {
  const selected = selectedActionId
    ? actions.find(a => a.actionId === selectedActionId)
    : undefined;
  if (presetKind === 'E02' && selected) {
    return selected.actionId;
  }
  if (selected && selected.kind === 'TOOL_EXECUTION' && isWriteToolAction(selected)) {
    return selected.actionId;
  }
  const writeExec = actions.find(a => a.kind === 'TOOL_EXECUTION' && isWriteToolAction(a));
  if (presetKind === 'E01' && writeExec) return writeExec.actionId;
  if (selected) return selected.actionId;
  if (writeExec) return writeExec.actionId;
  const preferred =
    actions.find(a => a.kind === 'TOOL_EXECUTION' || a.kind === 'TOOL_REQUEST') ?? actions[0];
  return preferred?.actionId ?? '';
}

interface ExperimentPreset {
  kind: ExperimentPresetKind;
  ruleVersion: string;
  change: string;
  titleKey: string;
  hypothesisKey: string;
  baselineLabelKey: string;
  predictionOptions: { value: string; labelKey: string }[];
}

const EXPERIMENT_PRESETS: Record<ExperimentPresetKind, ExperimentPreset> = {
  E01: {
    kind: 'E01',
    ruleVersion: 'cas-v1',
    change: 'OBSERVED_VERSION_DIFFERS',
    titleKey: 'reader.exp.e01Title',
    hypothesisKey: 'reader.exp.e01Hypothesis',
    baselineLabelKey: 'reader.exp.e01BaselineLabel',
    predictionOptions: [
      { value: 'MATCH', labelKey: 'reader.exp.predMatch' },
      { value: 'CONFLICT', labelKey: 'reader.exp.predConflict' }
    ]
  },
  E02: {
    kind: 'E02',
    ruleVersion: 'assembly-v1',
    change: 'REMOVE_WRITE_GRANT',
    titleKey: 'reader.exp.e02Title',
    hypothesisKey: 'reader.exp.e02Hypothesis',
    baselineLabelKey: 'reader.exp.e02BaselineLabel',
    predictionOptions: [
      { value: 'KEEP_WRITE', labelKey: 'reader.exp.predKeepWrite' },
      { value: 'DROP_WRITE', labelKey: 'reader.exp.predDropWrite' }
    ]
  }
};

/**
 * 教学实验视图（5.9 · E01–E04 后端纯内存 Dry-Run）：
 *
 * <p>严格不变量：
 * - 预测阶段不提前暗示正确选项；
 * - 提交调用真实 POST /reader/experiments，零模型外呼、零写盘、零改库；
 * - 诚实展示决定性操作数（basisRefs）、不可推演边界（unprovableConsequences）及 409/422 异常。
 */
export default function ExperimentLabView({
  runId,
  actions,
  selectedActionId,
  initialPresetKind = 'E01',
  onJumpToAction,
  onBackToStep
}: Props) {
  const { t } = useI18n();
  const safeInitialPreset: ExperimentPresetKind = initialPresetKind === 'E02' ? 'E02' : 'E01';
  const [presetKind, setPresetKind] = useState<ExperimentPresetKind>(safeInitialPreset);
  const [targetActionId, setTargetActionId] = useState<string>(() =>
    resolveInitialTargetActionId(safeInitialPreset, actions, selectedActionId)
  );

  const [prediction, setPrediction] = useState<string>('');
  const [predictionSkipped, setPredictionSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ExperimentResponse | null>(null);
  const requestGenerationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lastSyncedPresetRef = useRef<string>(`${safeInitialPreset}|${selectedActionId ?? ''}`);

  useEffect(() => {
    const syncKey = `${safeInitialPreset}|${selectedActionId ?? ''}`;
    if (syncKey === lastSyncedPresetRef.current) return;
    lastSyncedPresetRef.current = syncKey;
    requestGenerationRef.current += 1;
    abortRef.current?.abort();
    setBusy(false);
    setPresetKind(safeInitialPreset);
    setTargetActionId(resolveInitialTargetActionId(safeInitialPreset, actions, selectedActionId));
    setPrediction('');
    setPredictionSkipped(false);
    setResult(null);
    setError('');
  }, [safeInitialPreset, selectedActionId, actions]);

  useEffect(() => {
    return () => {
      requestGenerationRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  const preset = EXPERIMENT_PRESETS[presetKind];
  const targetAction = useMemo(
    () => actions.find(a => a.actionId === targetActionId) ?? actions[0] ?? null,
    [actions, targetActionId]
  );

  const handleReset = () => {
    requestGenerationRef.current += 1;
    abortRef.current?.abort();
    setBusy(false);
    setPrediction('');
    setPredictionSkipped(false);
    setResult(null);
    setError('');
  };

  const handleRunExperiment = async () => {
    if (!targetAction || busy) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const generation = ++requestGenerationRef.current;
    const reqActionId = targetAction.actionId;
    const reqRevision = targetAction.revision;
    const reqRuleVersion = preset.ruleVersion;

    setBusy(true);
    setError('');
    setResult(null);
    try {
      const res = await readerApi.experiment(
        runId,
        {
          actionId: reqActionId,
          actionRevision: reqRevision,
          ruleVersion: reqRuleVersion,
          kind: preset.kind,
          change: preset.change
        },
        { signal: ctrl.signal }
      );
      if (
        generation !== requestGenerationRef.current ||
        res.actionId !== reqActionId ||
        res.actionRevision !== reqRevision ||
        res.ruleVersion !== reqRuleVersion
      ) {
        return;
      }
      setResult(res);
    } catch (err) {
      if (ctrl.signal.aborted || generation !== requestGenerationRef.current) return;
      setError(formatExperimentError(err, t));
    } finally {
      if (generation === requestGenerationRef.current) {
        setBusy(false);
      }
    }
  };

  const predictionMatched = useMemo(() => {
    if (!result || predictionSkipped || !prediction) return null;
    if (presetKind === 'E01') {
      return result.alternative.decision === prediction;
    }
    const hasWrite = result.alternative.tools.some(
      name => name.toLowerCase().includes('write') || name.toLowerCase().includes('edit')
    );
    return (prediction === 'KEEP_WRITE' && hasWrite) || (prediction === 'DROP_WRITE' && !hasWrite);
  }, [result, predictionSkipped, prediction, presetKind]);

  return (
    <Box
      data-testid="experiment-lab-view"
      sx={{
        maxWidth: 880,
        mx: 'auto',
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: '16px',
        p: { xs: 2, sm: 3 },
        boxShadow: 'var(--wb-shadow-sm)',
        display: 'flex',
        flexDirection: 'column',
        gap: 2.25
      }}
    >
      {/* 标题与只读边界提示 */}
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <FlaskConical size={18} />
          <Typography component="h2" sx={{ fontSize: 19, fontWeight: 600 }}>
            {t('reader.exp.title')}
          </Typography>
        </Stack>
        <Chip size="small" label={t('reader.exp.dryRunBadge')} />
      </Stack>

      <Typography variant="body2" color="text.secondary">
        {t('reader.exp.subtitle')}
      </Typography>

      {/* 实验类型切换 */}
      <ToggleButtonGroup
        exclusive
        fullWidth
        size="small"
        value={presetKind}
        onChange={(_, val) => {
          if (!val) return;
          const nextKind = val as ExperimentPresetKind;
          setPresetKind(nextKind);
          if (nextKind === 'E01') {
            const writeExec = actions.find(
              a => a.kind === 'TOOL_EXECUTION' && isWriteToolAction(a)
            );
            if (
              writeExec &&
              !(targetAction?.kind === 'TOOL_EXECUTION' && isWriteToolAction(targetAction))
            ) {
              setTargetActionId(writeExec.actionId);
            }
          }
          if (nextKind === 'E02') {
            const candidate =
              actions.find(
                a =>
                  a.scope.agentId &&
                  a.scope.agentId === targetAction?.scope.agentId &&
                  Array.isArray(a.args.assembledTools)
              ) ?? actions.find(a => a.scope.agentId && Array.isArray(a.args.assembledTools));
            if (candidate) setTargetActionId(candidate.actionId);
          }
          handleReset();
        }}
      >
        <ToggleButton value="E01" data-testid="exp-select-e01">
          {t('reader.exp.e01Tab')}
        </ToggleButton>
        <ToggleButton value="E02" data-testid="exp-select-e02">
          {t('reader.exp.e02Tab')}
        </ToggleButton>
      </ToggleButtonGroup>

      {/* 目标动作选择 + 单一假设 */}
      <Box
        sx={{
          p: 2,
          borderRadius: '12px',
          bgcolor: 'var(--wb-surface-subtle)',
          border: `1px solid ${googleTokens.outline}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 1.25
        }}
      >
        <Typography sx={{ fontSize: 15, fontWeight: 600 }}>{t(preset.titleKey)}</Typography>
        <Typography variant="body2" color="text.secondary">
          {t(preset.hypothesisKey)}
        </Typography>

        {actions.length > 0 && (
          <TextField
            select
            size="small"
            label={t('reader.exp.targetActionLabel')}
            value={targetAction?.actionId ?? ''}
            onChange={e => {
              setTargetActionId(e.target.value);
              setResult(null);
              setError('');
            }}
            fullWidth
            slotProps={{ htmlInput: { 'data-testid': 'exp-target-action-select' } }}
          >
            {actions.map((act, idx) => (
              <MenuItem key={act.actionId} value={act.actionId}>
                #{String(idx + 1).padStart(2, '0')} · {humanActionTitle(act, t)} ({act.kind})
              </MenuItem>
            ))}
          </TextField>
        )}

        <Typography variant="caption" color="text.secondary">
          {t(preset.baselineLabelKey)} · ruleVersion: {preset.ruleVersion}
        </Typography>
      </Box>

      {presetKind === 'E01' && targetAction && writes(targetAction) && (
        <Box>
          <Typography variant="subtitle2">{t('learn.real')}</Typography>
          <VersionRows fact={writes(targetAction)!} />
        </Box>
      )}
      {presetKind === 'E02' && (
        <Box
          data-testid="exp-e02-scope-notice"
          sx={{
            p: 1.5,
            borderRadius: '12px',
            bgcolor: 'action.hover',
            border: `1px solid ${googleTokens.outline}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 0.5
          }}
        >
          <Typography variant="subtitle2">{t('learn.assembly')}</Typography>
          {targetAction && (
            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {t('reader.exp.e02TargetScope', {
                actor:
                  targetAction.scope.agentId || targetAction.scope.nodeId || targetAction.actionId,
                branch: targetAction.scope.branchId || 'main',
                action: humanActionTitle(targetAction, t)
              })}
            </Typography>
          )}
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {Array.isArray(targetAction?.args.assembledTools)
              ? targetAction.args.assembledTools.join(' · ')
              : t('learn.noAssembly')}
          </Typography>
        </Box>
      )}
      {/* E04 本地预测（不提前暗示答案） */}
      <Box
        sx={{
          p: 2,
          borderRadius: '12px',
          border: `1px solid ${googleTokens.outline}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 1.25
        }}
      >
        <Typography variant="subtitle2" sx={{ fontSize: 13.5, fontWeight: 600 }}>
          {t('reader.exp.predictionPrompt')}
        </Typography>

        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
          {preset.predictionOptions.map(opt => (
            <Button
              key={opt.value}
              size="small"
              variant={prediction === opt.value && !predictionSkipped ? 'contained' : 'outlined'}
              onClick={() => {
                setPrediction(opt.value);
                setPredictionSkipped(false);
              }}
              data-testid={`exp-predict-${opt.value}`}
              sx={{ borderRadius: '10px' }}
            >
              {t(opt.labelKey)}
            </Button>
          ))}
          <Button
            size="small"
            variant={predictionSkipped ? 'contained' : 'text'}
            onClick={() => {
              setPredictionSkipped(true);
              setPrediction('');
            }}
            data-testid="exp-skip-prediction"
            sx={{ borderRadius: '10px' }}
          >
            {t('reader.exp.skipPrediction')}
          </Button>
        </Stack>

        <Stack direction="row" spacing={1} sx={{ pt: 0.5 }}>
          <Button
            variant="contained"
            disabled={busy || !targetAction || (!prediction && !predictionSkipped)}
            onClick={() => void handleRunExperiment()}
            startIcon={busy ? <CircularProgress size={14} color="inherit" /> : undefined}
            data-testid="exp-submit-dry-run"
            sx={{ borderRadius: '10px' }}
          >
            {t('reader.exp.submitBtn')}
          </Button>
          <Button
            variant="text"
            startIcon={<RotateCcw size={14} />}
            onClick={handleReset}
            data-testid="exp-reset-btn"
          >
            {t('reader.exp.resetBtn')}
          </Button>
        </Stack>
      </Box>

      {error && (
        <Alert severity="warning" data-testid="exp-error-alert">
          {error}
        </Alert>
      )}

      {/* 后端真实 Dry-Run 结果 */}
      {result && (
        <Stack spacing={1.5} data-testid="exp-result-panel">
          {predictionMatched !== null && (
            <Alert severity={predictionMatched ? 'success' : 'info'}>
              {predictionMatched
                ? t('reader.exp.predictionMatched')
                : t('reader.exp.predictionMismatch')}
            </Alert>
          )}

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <Box
              sx={{
                flex: 1,
                p: 1.75,
                borderRadius: '12px',
                border: `1px solid ${googleTokens.outline}`
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {t('reader.exp.baselineTitle')}
              </Typography>
              <Typography sx={{ fontSize: 15, fontWeight: 600, mt: 0.35 }}>
                {translateOrFallback(
                  t,
                  `reader.exp.decision.${result.baseline.decision}`,
                  result.baseline.decision
                )}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.4 }}
              >
                {translateOrFallback(
                  t,
                  `reader.exp.reason.${result.baseline.reasonKey}`,
                  result.baseline.reasonKey
                )}
                {result.baseline.stopAt ? ` · stopAt: ${result.baseline.stopAt}` : ''}
              </Typography>
              {result.baseline.tools.length > 0 && (
                <Stack direction="row" spacing={0.5} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
                  {result.baseline.tools.map(tool => (
                    <Chip
                      key={tool}
                      size="small"
                      label={tool}
                      sx={{ height: 20, fontSize: 11, fontFamily: googleTokens.mono }}
                    />
                  ))}
                </Stack>
              )}
            </Box>

            <Box
              sx={{
                flex: 1,
                p: 1.75,
                borderRadius: '12px',
                bgcolor: 'var(--wb-surface-subtle)',
                border: `1px solid var(--ia-accent-main)`
              }}
            >
              <Typography
                variant="caption"
                sx={{ color: 'var(--ia-accent-main)', fontWeight: 600 }}
              >
                {t('reader.exp.alternativeTitle')} ({result.boundary})
              </Typography>
              <Typography sx={{ fontSize: 15, fontWeight: 600, mt: 0.35 }}>
                {translateOrFallback(
                  t,
                  `reader.exp.decision.${result.alternative.decision}`,
                  result.alternative.decision
                )}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.4 }}
              >
                {translateOrFallback(
                  t,
                  `reader.exp.reason.${result.alternative.reasonKey}`,
                  result.alternative.reasonKey
                )}
                {result.alternative.stopAt ? ` · stopAt: ${result.alternative.stopAt}` : ''}
              </Typography>
              {result.alternative.tools.length > 0 && (
                <Stack direction="row" spacing={0.5} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
                  {result.alternative.tools.map(tool => (
                    <Chip
                      key={tool}
                      size="small"
                      label={tool}
                      sx={{ height: 20, fontSize: 11, fontFamily: googleTokens.mono }}
                    />
                  ))}
                </Stack>
              )}
              {Object.keys(result.alternative.itemReasons ?? {}).length > 0 && (
                <Stack spacing={0.25} sx={{ mt: 1 }}>
                  {Object.entries(result.alternative.itemReasons).map(([toolKey, reasonCode]) => (
                    <Typography
                      key={toolKey}
                      variant="caption"
                      color="text.secondary"
                      sx={{ fontFamily: googleTokens.mono, fontSize: 11 }}
                    >
                      {toolKey}:{' '}
                      {translateOrFallback(t, `reader.exp.itemReason.${reasonCode}`, reasonCode)}
                    </Typography>
                  ))}
                </Stack>
              )}
            </Box>
          </Stack>

          {/* 决定性操作数 & 不可推演边界 */}
          <Box
            sx={{
              p: 1.5,
              borderRadius: '12px',
              border: `1px solid ${googleTokens.outline}`
            }}
          >
            <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
              {t('learn.compare')} ·{' '}
              {result.kind === 'E01' ? t('learn.stop') : t('reader.exp.e02Title')}
            </Typography>
            {result.unprovableConsequences.length > 0 && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.5 }}
              >
                {t('reader.exp.unprovableLabel')}:{' '}
                {result.unprovableConsequences
                  .map(item => translateOrFallback(t, `reader.exp.unprovable.${item}`, item))
                  .join(' · ')}
              </Typography>
            )}
          </Box>
        </Stack>
      )}

      <Divider />

      <Stack direction="row" spacing={1.5}>
        <Button
          size="small"
          variant="text"
          startIcon={<ArrowLeft size={14} />}
          onClick={onBackToStep}
          data-testid="exp-back-to-step"
        >
          {t('reader.backToPreviousStep')}
        </Button>
        {targetAction && (
          <Button
            size="small"
            variant="outlined"
            onClick={() => onJumpToAction(targetAction.actionId)}
            data-testid="exp-jump-target-action"
          >
            {t('reader.exp.backToTargetField')}
          </Button>
        )}
      </Stack>
    </Box>
  );
}
