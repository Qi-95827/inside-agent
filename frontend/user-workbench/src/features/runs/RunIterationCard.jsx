import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import AutoAwesomeMotionRounded from '@mui/icons-material/AutoAwesomeMotionRounded';
import { useQuery } from '@tanstack/react-query';
import { runsApi } from '../../api/runs';
import { useToast } from '../../components/ToastProvider';
import { googleTokens } from '../../theme/googleTheme';
import { statusLabel } from '../../constants/labels';
import { useI18n } from '../../i18n/I18nProvider';
import { useModelConnections } from '../../hooks/useModelConnections';

const TERMINAL = new Set(['COMPLETED', 'BLOCKED', 'FAILED', 'CANCELLED', 'INTERRUPTED', 'LIMITED']);
const MAX_FEEDBACK = 2000;

/**
 * 交付说明底部的「提调改意见继续运行」卡片。
 *
 * <p>只在运行进入终态后出现：提交后服务端会在同一个 taskId 下新建一轮运行（源运行的证据保持不变），
 * 页面随即跳到新一轮实时观看执行。模型可沿用当前任务设置，也可显式切换到自有 BYOK/Ollama 连接；
 * 历史模拟模型运行必须显式选择连接后才能继续，绝不再静默复用内置模型。
 */
export default function RunIterationCard({ run, taskId, roundIndex, onStarted }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [feedback, setFeedback] = useState('');
  const [modelMode, setModelMode] = useState('');
  const [modelConnectionId, setModelConnectionId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const runStatus = run?.STATUS ?? null;
  const terminal = Boolean(runStatus && TERMINAL.has(runStatus));
  const nextRound = (Number(roundIndex) || 1) + 1;
  const connections = useModelConnections(terminal);
  // 源任务模型模式仅用于「历史内置模型不能静默沿用」的前置提示；最终仍由服务端策略裁决。
  const source = useQuery({
    queryKey: ['run', run?.ID],
    queryFn: () => runsApi.get(run.ID),
    enabled: terminal && Boolean(run?.ID)
  });
  const sourceMode = source.data?.task?.MODEL_MODE ?? null;
  // 历史 mock / 宿主机 deepseek 运行只读回看；继续调改必须显式选择自有连接，不再静默沿用。
  const legacyModelSource = sourceMode === 'mock' || sourceMode === 'deepseek';
  const byokOptions = (connections.data?.connections ?? []).filter(item => item.enabled);
  const needsByokConnection = modelMode === 'user' && !modelConnectionId;
  const blockedByLegacyModel = legacyModelSource && !modelMode;

  if (!terminal) {
    return (
      <Box
        sx={{
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          borderRadius: 4,
          p: { xs: 2, sm: 2.5 }
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <AutoAwesomeMotionRounded sx={{ fontSize: 18, color: 'var(--wb-text-secondary)' }} />
          <Typography sx={{ fontSize: 15, fontWeight: 500 }}>{t('run.iteration.title')}</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.6 }}>
          {t('run.iteration.unavailable')}
        </Typography>
      </Box>
    );
  }

  const submit = async () => {
    const text = feedback.trim();
    if (!text) {
      setError(t('run.iteration.feedbackRequired'));
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const created = await runsApi.iterate(run.ID, {
        feedback: text.slice(0, MAX_FEEDBACK),
        ...(modelMode ? { modelMode } : {}),
        ...(modelMode === 'user' ? { modelConnectionId } : {})
      });
      toast.success(t('run.iteration.started', { round: created.roundIndex }));
      setFeedback('');
      onStarted?.(created);
    } catch (failure) {
      setError(failure.message);
      toast.error(failure.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box
      data-testid="run-iteration-card"
      data-task-id={taskId || undefined}
      sx={{
        bgcolor: 'var(--wb-primary-tint)',
        border: '1px solid var(--wb-primary-border-soft)',
        borderRadius: 4,
        p: { xs: 2, sm: 2.5 }
      }}
    >
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <AutoAwesomeMotionRounded sx={{ fontSize: 18, color: 'var(--wb-info-fg)' }} />
          <Typography sx={{ fontSize: 15, fontWeight: 500 }}>{t('run.iteration.title')}</Typography>
          <Chip
            size="small"
            label={t('run.iteration.nextRound', { round: nextRound })}
            sx={{ bgcolor: 'var(--wb-surface)' }}
          />
        </Stack>
        <Chip
          size="small"
          label={statusLabel(runStatus, locale)}
          sx={{ bgcolor: 'var(--wb-surface)', alignSelf: { xs: 'flex-start', sm: 'center' } }}
        />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.6 }}>
        {t('run.iteration.description')}
      </Typography>
      <TextField
        fullWidth
        multiline
        minRows={3}
        maxRows={8}
        value={feedback}
        slotProps={{
          htmlInput: { maxLength: MAX_FEEDBACK, 'data-testid': 'run-iteration-feedback' }
        }}
        label={t('run.iteration.feedbackLabel')}
        placeholder={t('run.iteration.feedbackPlaceholder')}
        onChange={event => setFeedback(event.target.value)}
        sx={{ mt: 1.5, bgcolor: 'var(--wb-surface)' }}
        helperText={`${feedback.trim().length} / ${MAX_FEEDBACK}`}
      />
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1.2}
        sx={{ mt: 1.2, alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
      >
        <FormControl size="small" sx={{ minWidth: 220, bgcolor: 'var(--wb-surface)' }}>
          <InputLabel id="run-iteration-model-label">{t('run.iteration.modelMode')}</InputLabel>
          <Select
            labelId="run-iteration-model-label"
            label={t('run.iteration.modelMode')}
            value={modelMode}
            onChange={event => setModelMode(event.target.value)}
          >
            <MenuItem value="">{t('run.iteration.modelInherit')}</MenuItem>
            <MenuItem value="user">{t('run.iteration.modelUser')}</MenuItem>
          </Select>
        </FormControl>
        {modelMode === 'user' && (
          <FormControl size="small" sx={{ minWidth: 240, bgcolor: 'var(--wb-surface)' }}>
            <InputLabel id="run-iteration-connection-label">
              {t('run.iteration.modelConnection')}
            </InputLabel>
            <Select
              labelId="run-iteration-connection-label"
              label={t('run.iteration.modelConnection')}
              value={modelConnectionId}
              onChange={event => setModelConnectionId(event.target.value)}
            >
              <MenuItem value="" disabled>
                {t('composer.noConnection')}
              </MenuItem>
              {byokOptions.map(item => (
                <MenuItem key={item.id} value={item.id}>
                  {item.displayName} · {item.modelName}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}
        <Button
          variant="contained"
          data-testid="run-iteration-submit"
          loading={submitting}
          disabled={
            submitting ||
            source.isLoading ||
            !feedback.trim() ||
            needsByokConnection ||
            blockedByLegacyModel
          }
          onClick={submit}
          sx={{ whiteSpace: 'nowrap' }}
        >
          {submitting ? t('run.iteration.submitting') : t('run.iteration.submit')}
        </Button>
      </Stack>
      {blockedByLegacyModel && (
        <Alert severity="warning" sx={{ mt: 1.2 }} data-testid="run-iteration-legacy-model-hint">
          {t('run.iteration.historicalModelHint')}
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mt: 1.2 }} data-testid="run-iteration-error">
          {error}
        </Alert>
      )}
    </Box>
  );
}
