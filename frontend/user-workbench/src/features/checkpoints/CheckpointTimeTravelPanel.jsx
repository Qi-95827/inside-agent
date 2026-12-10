import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import BiotechOutlined from '@mui/icons-material/BiotechOutlined';
import { runsApi } from '../../api/runs';
import { useModelConnections } from '../../hooks/useModelConnections';
import { useI18n } from '../../i18n/I18nProvider';

const MODEL_MODES = ['', 'user'];

/**
 * 把服务端资格原因码翻译成当前语言；未知原因码回退到后端人类可读原因。
 *
 * <p>节点列表来自资格里的可定位阻断项，只用 `nodeKey`/标签/标识，不回填或猜测缺失节点。
 */
function forkBlockedText(t, eligibility) {
  if (!eligibility || eligibility.eligible) return '';
  const nodes = (eligibility.nodes ?? [])
    .map(item => item.nodeKey || item.label || item.nodeId)
    .filter(Boolean);
  const key = `checkpoint.eligibility.${eligibility.reasonCode}`;
  const message = t(key, { nodes: nodes.join(' · ') });
  return message === key
    ? t('checkpoint.eligibilityBlocked', { reason: eligibility.reason || eligibility.reasonCode })
    : message;
}

/** 检查点的冻结状态：已完成节点、交接、模型调用与累计 Token，均为记录原值。 */
function FrozenSummary({ frozen, t }) {
  return (
    <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.5, mt: 0.5 }}>
      <Chip
        size="small"
        label={t('checkpoint.frozenNodes', {
          done: frozen.completedNodes,
          total: frozen.totalNodes
        })}
      />
      <Chip size="small" label={t('checkpoint.frozenHandoffs', { count: frozen.handoffs })} />
      <Chip size="small" label={t('checkpoint.frozenModels', { count: frozen.modelCalls })} />
      <Chip
        size="small"
        label={t('checkpoint.frozenTokens', {
          input: frozen.inputTokens,
          output: frozen.outputTokens
        })}
      />
    </Stack>
  );
}

/**
 * Checkpoint 时间旅行面板：检视冻结状态，并从某处开一条分支运行。
 *
 * <p>分叉不会改写原运行：它按已落库的计划重建受控图，走与候选计划确认相同的物化路径，并在
 * 新的分支运行上重新记录证据。面板明确写出它不复制节点级固定模型与上游交接载荷。
 */
export default function CheckpointTimeTravelPanel({
  runId,
  onForked,
  onOpenMicroscope,
  focusedCheckpointId = null
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [nodeKey, setNodeKey] = useState('');
  const [addendum, setAddendum] = useState('');
  const [modelMode, setModelMode] = useState('');
  const [modelConnectionId, setModelConnectionId] = useState('');
  const [error, setError] = useState('');

  const checkpoints = useQuery({
    queryKey: ['run-checkpoints', runId],
    queryFn: () => runsApi.checkpoints(runId),
    enabled: Boolean(runId)
  });
  const forks = useQuery({
    queryKey: ['run-forks', runId],
    queryFn: () => runsApi.forks(runId),
    enabled: Boolean(runId)
  });
  const timeline = useQuery({
    queryKey: ['run-timeline', runId],
    queryFn: () => runsApi.timeline(runId),
    enabled: Boolean(runId)
  });
  // 源运行的模型模式只用于「历史 mock 不能静默沿用」的提交前置判断；真实权限仍由服务端裁决。
  const source = useQuery({
    queryKey: ['run', runId],
    queryFn: () => runsApi.get(runId),
    enabled: Boolean(runId) && open
  });
  const connections = useModelConnections(open);
  const byokOptions = (connections.data?.connections ?? []).filter(item => item.enabled);

  const nodeKeys = [
    ...new Set(
      (timeline.data?.spans ?? []).filter(span => span.kind === 'NODE').map(span => span.nodeKey)
    )
  ].filter(Boolean);

  const fork = useMutation({
    mutationFn: payload => runsApi.fork(runId, payload),
    onSuccess: created => {
      setOpen(false);
      setError('');
      queryClient.invalidateQueries({ queryKey: ['run-forks', runId] });
      onForked?.(created.runId);
    },
    onError: failure => setError(failure.message)
  });

  const items = useMemo(() => checkpoints.data?.checkpoints ?? [], [checkpoints.data]);
  // 资格只以后端结论为准：未返回或未通过时按钮与提交都必须禁用，不能先让用户填完再失败。
  const eligibility = forks.data?.eligibility;
  const canFork = eligibility?.eligible === true;
  const blockedText = forkBlockedText(t, eligibility);
  const sourceMode = source.data?.task?.MODEL_MODE ?? null;
  // 历史 mock / 宿主机 deepseek 源运行可以只读回看，但不能再静默沿用；必须显式选择自有连接。
  const legacyModelSource = sourceMode === 'mock' || sourceMode === 'deepseek';
  const needsByokConnection = modelMode === 'user' && !modelConnectionId;

  // P6 从某条检查点进入时真实定位该行；不假设目标永远是 items[0]。
  useEffect(() => {
    if (!focusedCheckpointId) return;
    const row = document.querySelector(`[data-focused-checkpoint-id="${focusedCheckpointId}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [focusedCheckpointId, items]);

  return (
    <Box data-testid="checkpoint-time-travel">
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.75 }}>
        <Typography variant="subtitle2">{t('checkpoint.title')}</Typography>
        <Box sx={{ flex: 1 }} />
        {onOpenMicroscope && (
          <IconButton
            size="small"
            data-testid="checkpoint-open-microscope"
            aria-label={t('checkpoint.openMicroscope')}
            title={t('checkpoint.openMicroscope')}
            disabled={!items.length}
            onClick={() => onOpenMicroscope(items[0]?.id ?? null)}
          >
            <BiotechOutlined fontSize="small" />
          </IconButton>
        )}
        <Button
          size="small"
          variant="outlined"
          data-testid="checkpoint-fork-open"
          disabled={!canFork}
          title={canFork ? undefined : blockedText || t('checkpoint.forkUnavailable')}
          onClick={() => setOpen(true)}
        >
          {t('checkpoint.forkAction')}
        </Button>
      </Stack>

      {blockedText && (
        <Alert severity="warning" data-testid="checkpoint-fork-blocked" sx={{ mb: 1 }}>
          {blockedText}
        </Alert>
      )}

      {checkpoints.error && <Alert severity="error">{checkpoints.error.message}</Alert>}
      {!checkpoints.isLoading && !items.length && (
        <Alert severity="info" data-testid="checkpoint-empty">
          {canFork ? t('checkpoint.empty') : t('checkpoint.emptyNoFork')}
        </Alert>
      )}

      <Stack spacing={0.75}>
        {items.map(item => {
          const focused = focusedCheckpointId === item.id;
          return (
            <Box
              key={item.id}
              data-testid={`checkpoint-${item.stage}`}
              data-checkpoint-id={item.id}
              data-focused-checkpoint-id={focused ? item.id : undefined}
              aria-current={focused ? 'true' : undefined}
              sx={{
                border: '1px solid',
                borderColor: focused ? 'primary.main' : 'divider',
                bgcolor: focused ? 'var(--wb-selected-soft)' : 'transparent',
                borderRadius: 2,
                p: 1
              }}
            >
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {item.stage}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {item.createdAt}
                </Typography>
                <Box sx={{ flex: 1 }} />
                {onOpenMicroscope && (
                  <IconButton
                    size="small"
                    data-testid={`checkpoint-open-microscope-${item.id}`}
                    aria-label={t('checkpoint.openMicroscope')}
                    title={t('checkpoint.openMicroscope')}
                    onClick={() => onOpenMicroscope(item.id)}
                  >
                    <BiotechOutlined fontSize="small" />
                  </IconButton>
                )}
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {t('checkpoint.recorded', {
                  rounds: item.rounds,
                  tools: item.tools,
                  ms: item.elapsedMs
                })}
              </Typography>
              <FrozenSummary frozen={item.frozen} t={t} />
              {item.frozen.completedNodeKeys?.length > 0 && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {item.frozen.completedNodeKeys.join(' · ')}
                </Typography>
              )}
            </Box>
          );
        })}
      </Stack>

      {(forks.data?.forks ?? []).length > 0 && (
        <>
          <Divider sx={{ my: 1 }} />
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            {t('checkpoint.branches')}
          </Typography>
          <Stack spacing={0.5}>
            {forks.data.forks.map(item => (
              <Typography
                key={item.runId}
                variant="caption"
                data-testid={`fork-${item.runId}`}
                sx={{ cursor: 'pointer', color: 'primary.main' }}
                onClick={() => onForked?.(item.runId)}
              >
                {item.runId} · {item.sourceNodeKey ?? t('checkpoint.wholeGraph')} · {item.modelMode}
              </Typography>
            ))}
          </Stack>
        </>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('checkpoint.forkTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.25} sx={{ mt: 0.5 }}>
            <Alert severity="info">{t('checkpoint.forkBoundary')}</Alert>
            {blockedText && (
              <Alert severity="warning" data-testid="fork-dialog-blocked">
                {blockedText}
              </Alert>
            )}
            <TextField
              select
              size="small"
              label={t('checkpoint.sourceNode')}
              value={nodeKey}
              onChange={event => setNodeKey(event.target.value)}
              data-testid="fork-node"
            >
              <MenuItem value="">{t('checkpoint.wholeGraph')}</MenuItem>
              {nodeKeys.map(key => (
                <MenuItem key={key} value={key}>
                  {key}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              multiline
              minRows={2}
              label={t('checkpoint.addendum')}
              value={addendum}
              onChange={event => setAddendum(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 2000 } }}
              data-testid="fork-addendum"
            />
            <TextField
              select
              size="small"
              label={t('checkpoint.modelOverride')}
              value={modelMode}
              onChange={event => setModelMode(event.target.value)}
              data-testid="fork-model"
            >
              {MODEL_MODES.map(mode => (
                <MenuItem key={mode || 'inherit'} value={mode}>
                  {mode === 'user' ? t('composer.myModels') : t('checkpoint.inheritModel')}
                </MenuItem>
              ))}
            </TextField>
            {modelMode === 'user' && (
              <TextField
                select
                size="small"
                label={t('checkpoint.modelConnection')}
                value={modelConnectionId}
                onChange={event => setModelConnectionId(event.target.value)}
                data-testid="fork-model-connection"
              >
                <MenuItem value="" disabled>
                  {t('composer.noConnection')}
                </MenuItem>
                {byokOptions.map(item => (
                  <MenuItem key={item.id} value={item.id}>
                    {item.displayName} · {item.modelName}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {legacyModelSource && !modelMode && (
              <Alert severity="warning" data-testid="fork-legacy-model-hint">
                {t('checkpoint.legacyModelHint')}
              </Alert>
            )}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
          <Button
            variant="contained"
            data-testid="fork-submit"
            loading={fork.isPending}
            disabled={
              !canFork ||
              source.isLoading ||
              needsByokConnection ||
              (legacyModelSource && !modelMode)
            }
            onClick={() =>
              fork.mutate({
                sourceNodeKey: nodeKey || null,
                promptAddendum: addendum || null,
                modelMode: modelMode || null,
                modelConnectionId: modelMode === 'user' ? modelConnectionId || null : null
              })
            }
          >
            {t('checkpoint.forkSubmit')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
