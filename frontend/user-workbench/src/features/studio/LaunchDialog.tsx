import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { WorkbenchDialog } from '../../components/typedWorkbenchDialog';
import { useToastMessage } from '../../components/useToastMessage';
import { useI18n } from '../../i18n/I18nProvider';
import { useModelConnections } from '../../hooks/useModelConnections';
import { useWorkspaces } from '../../hooks/useWorkspaces';
import { parseModelValue } from '../../api/modelConnections';
import { studioApi } from '../../api/studio';
import type { StudioModelConnection } from '../../types/studio';
import { describeServerError } from './validationErrors';
import { linesToValues, scopeLabel } from './studioDraft';
import { googleTokens } from '../../theme/googleTheme';

/**
 * 生成幂等键。
 *
 * <p>默认预填一个随机键：网络重试或重复点击会命中同一运行，而不是再起一次。用户可以清空它来强制新建。
 * 浏览器不支持 `randomUUID` 时退回时间戳 + 随机串，仍满足唯一性要求。
 */
export function newClientRequestId(prefix = 'studio'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`;
}

/** 启动对话框的输入。 */
export interface LaunchDialogProps {
  open: boolean;
  blueprintId: string | null;
  blueprintName: string;
  version: number | null;
  requiredScope: string;
  defaultGoal: string;
  onClose: () => void;
  onLaunched: (runId: string, replayed: boolean) => void;
}

/** 工作区行的最小读取：只声明下拉需要的列。 */
interface WorkspaceOption {
  id: string;
  repository?: string | null;
  branch?: string | null;
  name?: string | null;
}

/**
 * 启动对话框：选工作区、目标、模型，并携带可选幂等键。
 *
 * <p>幂等键始终随请求提交（预填随机值）：同一键 + 同参返回原运行（`replayed=true`），异参返回 409。
 * 写入范围的蓝图必须先选工作区——服务端会直接拒绝无工作区的写蓝图，这里提前拦下。
 */
export default function LaunchDialog({
  open,
  blueprintId,
  blueprintName,
  version,
  requiredScope,
  defaultGoal,
  onClose,
  onLaunched
}: LaunchDialogProps) {
  const { t } = useI18n();
  const toast = useToastMessage();
  const workspaces = useWorkspaces();
  const connectionsQuery = useModelConnections(open);
  const [workspaceId, setWorkspaceId] = useState('');
  const [goal, setGoal] = useState('');
  const [modelValue, setModelValue] = useState('');
  const [maxCost, setMaxCost] = useState('');
  const [requestId, setRequestId] = useState('');
  const [constraints, setConstraints] = useState('');
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setWorkspaceId('');
    setGoal(defaultGoal ?? '');
    setModelValue('');
    setMaxCost('');
    setRequestId(newClientRequestId(blueprintId ? `studio-${blueprintId}` : 'studio'));
    setConstraints('');
    setAcceptanceCriteria('');
    setError('');
  }, [open, blueprintId, defaultGoal]);

  const workspaceList = useMemo<WorkspaceOption[]>(
    () => ((workspaces.data ?? []) as unknown as WorkspaceOption[]).filter(item => item?.id),
    [workspaces.data]
  );
  const connections: StudioModelConnection[] = useMemo(
    () =>
      (
        (connectionsQuery.data as { connections?: StudioModelConnection[] } | undefined)
          ?.connections ?? []
      ).map(connection => ({
        id: connection.id,
        displayName: connection.displayName,
        modelName: connection.modelName
      })),
    [connectionsQuery.data]
  );

  const writeScope = requiredScope === 'WORKSPACE_WRITE_AUTHORIZED';
  const needsWorkspace = writeScope && !workspaceId;
  const ready = Boolean(blueprintId) && version != null;

  const submit = async () => {
    if (!ready) return;
    if (needsWorkspace) {
      setError(t('studio.launch.workspaceRequired'));
      return;
    }
    if (!modelValue) {
      setError(t('studio.launch.modelRequired'));
      return;
    }
    // 留空 = 不启用费用硬预算；填写时必须是 1..1000000000 的整数微单位。
    const maxCostMicros = maxCost.trim() === '' ? null : Number(maxCost.trim());
    if (
      maxCostMicros != null &&
      (!/^\d+$/.test(maxCost.trim()) ||
        !Number.isSafeInteger(maxCostMicros) ||
        maxCostMicros < 1 ||
        maxCostMicros > 1_000_000_000)
    ) {
      setError(t('studio.launch.maxCostInvalid'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const selection = parseModelValue(modelValue);
      const view = await studioApi.launch(blueprintId as string, version as number, {
        workspaceId: workspaceId || null,
        goal: goal.trim() || null,
        modelMode: selection.modelMode,
        modelConnectionId: selection.modelConnectionId,
        clientRequestId: requestId.trim() || null,
        constraints: linesToValues(constraints),
        acceptanceCriteria: linesToValues(acceptanceCriteria),
        maxCostMicros
      });
      toast.success(
        view.replayed
          ? t('studio.launch.replayed', { runId: view.runId })
          : t('studio.launch.started', { runId: view.runId })
      );
      onLaunched(view.runId, Boolean(view.replayed));
      onClose();
    } catch (failure) {
      setError(describeServerError((failure as Error).message, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkbenchDialog
      open={open}
      onCancel={onClose}
      onOk={submit}
      okText={t('studio.launch.submit')}
      confirmLoading={busy}
      width={720}
      title={t('studio.launch.title', { name: blueprintName || t('studio.untitled') })}
      subtitle={t('studio.launch.subtitle', { version: version ?? '—' })}
    >
      <Stack spacing={1.6} sx={{ pt: 0.5 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {!ready && <Alert severity="warning">{t('studio.launch.notPublished')}</Alert>}

        <TextField
          select
          size="small"
          label={t('studio.launch.workspace')}
          value={workspaceId}
          onChange={event => setWorkspaceId(event.target.value)}
          helperText={
            writeScope ? t('studio.launch.workspaceWriteHint') : t('studio.launch.workspaceHint')
          }
        >
          <MenuItem value="">{t('studio.launch.noWorkspace')}</MenuItem>
          {workspaceList.map(workspace => (
            <MenuItem key={workspace.id} value={workspace.id}>
              {workspace.repository || workspace.name || workspace.id}
              {workspace.branch ? ` · ${workspace.branch}` : ''}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          label={t('studio.launch.goal')}
          size="small"
          multiline
          minRows={2}
          value={goal}
          onChange={event => setGoal(event.target.value)}
          helperText={t('studio.launch.goalHint')}
        />

        <TextField
          select
          size="small"
          label={t('studio.launch.model')}
          value={modelValue}
          onChange={event => setModelValue(event.target.value)}
          helperText={t('studio.launch.modelHint')}
        >
          <MenuItem value="" disabled>
            {t('composer.noConnection')}
          </MenuItem>
          {connections.map(connection => (
            <MenuItem key={connection.id} value={`user:${connection.id}`}>
              {connection.displayName || connection.modelName || connection.id}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          size="small"
          type="number"
          label={t('studio.launch.maxCost')}
          value={maxCost}
          onChange={event => setMaxCost(event.target.value)}
          helperText={t('studio.launch.maxCostHint')}
          slotProps={{ htmlInput: { min: 1, max: 1000000000, step: 1 } }}
          data-testid="studio-launch-max-cost"
        />

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
          <TextField
            label={t('studio.launch.constraints')}
            size="small"
            multiline
            minRows={2}
            value={constraints}
            onChange={event => setConstraints(event.target.value)}
            helperText={t('studio.launch.linesHint')}
            sx={{ flex: 1 }}
          />
          <TextField
            label={t('studio.launch.acceptance')}
            size="small"
            multiline
            minRows={2}
            value={acceptanceCriteria}
            onChange={event => setAcceptanceCriteria(event.target.value)}
            helperText={t('studio.launch.linesHint')}
            sx={{ flex: 1 }}
          />
        </Stack>

        <Box>
          <TextField
            fullWidth
            label={t('studio.launch.requestId')}
            size="small"
            value={requestId}
            onChange={event => setRequestId(event.target.value)}
            helperText={t('studio.launch.requestIdHint')}
            slotProps={{ input: { sx: { fontFamily: googleTokens.mono, fontSize: 12.5 } } }}
          />
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.75, flexWrap: 'wrap' }}>
            <Chip
              size="small"
              label={
                requestId.trim() ? t('studio.launch.idempotent') : t('studio.launch.idempotentOff')
              }
              sx={{
                bgcolor: requestId.trim() ? googleTokens.successBg : googleTokens.warningBg,
                color: requestId.trim() ? googleTokens.successFg : googleTokens.warningFg
              }}
            />
            <Chip size="small" label={scopeLabel(requiredScope, t)} />
          </Stack>
          <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary, mt: 0.5 }}>
            {t('studio.launch.scopeHint')}
          </Typography>
        </Box>
      </Stack>
    </WorkbenchDialog>
  );
}
