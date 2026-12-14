import { useState } from 'react';
import { Alert, Box, Button, Chip, Collapse, Stack, TextField, Typography } from '@mui/material';
import { Check, Pause, Play, ShieldAlert, Square, X } from 'lucide-react';
import { readerApi, type CommandResult, type PendingDecisionItem } from '../../api/reader';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';

interface Props {
  runId: string;
  phase: string;
  lastRunSeq: string;
  pending: PendingDecisionItem[];
  onRefreshOverview: () => void;
}

/**
 * 真实运行控制与多分支待办审批栏（5.8 · 对齐 Figma F07/F07a/F07b）：
 *
 * <p>严格区分「只读教学阅读」与「真实运行控制」；
 * 工具/计划审批携带 expectedRevision 与 decisionToken，遇到 409 DECISION_STALE 自动提示并刷新；
 * PAUSE / RESUME / CANCEL 先发 previewOnly: true 展示影响范围，用户确认后再正式执行。
 */
export default function PendingCommandBar({
  runId,
  phase,
  lastRunSeq,
  pending,
  onRefreshOverview
}: Props) {
  const { t } = useI18n();
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [editArgsOpen, setEditArgsOpen] = useState(false);
  const [editedArgsJson, setEditedArgsJson] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [controlPreview, setControlPreview] = useState<{
    action: 'PAUSE' | 'RESUME' | 'CANCEL';
    result: CommandResult;
  } | null>(null);

  const activeItem = pending[selectedIdx] ?? pending[0] ?? null;
  const isTerminal = ['COMPLETED', 'FAILED', 'LIMITED', 'CANCELLED'].includes(phase);

  const handleDecision = async (decision: 'APPROVE' | 'EDIT_AND_APPROVE' | 'REJECT') => {
    if (!activeItem || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (activeItem.kind === 'PLAN_CONFIRMATION') {
        await readerApi.planConfirmationCommand(runId, {
          planVersionId: String(activeItem.planVersionId || activeItem.id),
          expectedRevision: activeItem.expectedRevision,
          decisionToken: activeItem.decisionToken,
          decision: decision === 'REJECT' ? 'REJECT' : 'APPROVE'
        });
      } else {
        await readerApi.toolApprovalCommand(runId, activeItem.id, {
          expectedRevision: activeItem.expectedRevision,
          decisionToken: activeItem.decisionToken,
          decision,
          editedArgsJson: decision === 'EDIT_AND_APPROVE' ? editedArgsJson : undefined,
          reason: decision === 'REJECT' ? rejectReason || undefined : undefined
        });
      }
      setEditArgsOpen(false);
      setNotice(t('reader.commandAcceptedNotice'));
      onRefreshOverview();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('DECISION_STALE') || msg.includes('409')) {
        setError(t('reader.decisionStaleError'));
        onRefreshOverview();
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleControlPreview = async (action: 'PAUSE' | 'RESUME' | 'CANCEL') => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await readerApi.runControlCommand(runId, {
        action,
        expectedRunSeq: lastRunSeq,
        expectedStatus: phase,
        previewOnly: true
      });
      setControlPreview({ action, result: res });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      onRefreshOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleControlConfirm = async () => {
    if (!controlPreview || busy) return;
    setBusy(true);
    setError('');
    try {
      await readerApi.runControlCommand(runId, {
        action: controlPreview.action,
        expectedRunSeq: lastRunSeq,
        expectedStatus: phase,
        previewOnly: false
      });
      setControlPreview(null);
      setNotice(t('reader.commandAcceptedNotice'));
      onRefreshOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      onRefreshOverview();
    } finally {
      setBusy(false);
    }
  };

  if (pending.length === 0 && isTerminal) {
    return null;
  }

  return (
    <Box
      data-testid="reader-pending-command-bar"
      sx={{
        p: 2,
        borderRadius: '14px',
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5
      }}
    >
      {/* 边界声明 + 运行控制条 */}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        sx={{
          alignItems: { xs: 'flex-start', sm: 'center' },
          justifyContent: 'space-between',
          gap: 1
        }}
      >
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
          <ShieldAlert size={15} />
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500 }}>
            {t('reader.realControlBoundary')}
          </Typography>
        </Stack>

        {!isTerminal && (
          <Stack direction="row" spacing={0.75}>
            {phase === 'PAUSED' ? (
              <Button
                size="small"
                variant="outlined"
                startIcon={<Play size={13} />}
                disabled={busy}
                onClick={() => void handleControlPreview('RESUME')}
                data-testid="control-preview-resume"
              >
                {t('reader.controlResume')}
              </Button>
            ) : (
              <Button
                size="small"
                variant="outlined"
                startIcon={<Pause size={13} />}
                disabled={busy}
                onClick={() => void handleControlPreview('PAUSE')}
                data-testid="control-preview-pause"
              >
                {t('reader.controlPause')}
              </Button>
            )}
            <Button
              size="small"
              variant="outlined"
              color="error"
              startIcon={<Square size={13} />}
              disabled={busy}
              onClick={() => void handleControlPreview('CANCEL')}
              data-testid="control-preview-cancel"
            >
              {t('reader.controlCancel')}
            </Button>
          </Stack>
        )}
      </Stack>

      {error && <Alert severity="error">{error}</Alert>}
      {notice && <Alert severity="success">{notice}</Alert>}

      {/* 控制影响预览确认卡 */}
      {controlPreview && (
        <Alert
          severity="warning"
          data-testid="control-preview-confirm-box"
          action={
            <Stack direction="row" spacing={0.75}>
              <Button size="small" color="inherit" onClick={() => setControlPreview(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                size="small"
                variant="contained"
                color="warning"
                disabled={busy}
                onClick={() => void handleControlConfirm()}
                data-testid="control-confirm-execute"
              >
                {t('reader.confirmExecuteControl')}
              </Button>
            </Stack>
          }
        >
          <Typography variant="caption" sx={{ fontWeight: 600, display: 'block' }}>
            {t('reader.controlPreviewTitle', { action: controlPreview.action })}
          </Typography>
          <Typography variant="caption" sx={{ display: 'block' }}>
            {t('reader.controlPreviewScope', {
              scope: controlPreview.result.affectedScope.join(', ') || '-',
              outbound: controlPreview.result.possibleOutboundCalls.join(', ') || '-'
            })}
          </Typography>
        </Alert>
      )}

      {/* 多分支待办列表与审批卡片 */}
      {pending.length > 0 && activeItem && (
        <Box
          sx={{
            p: 1.5,
            borderRadius: '12px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 1.25
          }}
        >
          {pending.length > 1 && (
            <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
              {pending.map((item, idx) => (
                <Chip
                  key={item.id}
                  size="small"
                  clickable
                  color={idx === selectedIdx ? 'warning' : 'default'}
                  label={`${item.branchId || 'main'} · ${item.toolName || item.kind}`}
                  onClick={() => {
                    setSelectedIdx(idx);
                    setEditArgsOpen(false);
                  }}
                />
              ))}
            </Stack>
          )}

          <Box>
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
              {activeItem.kind === 'PLAN_CONFIRMATION'
                ? t('reader.pendingPlanTitle')
                : t('reader.pendingToolTitle', { tool: activeItem.toolName || activeItem.id })}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.25 }}
            >
              {activeItem.argsSummary || activeItem.scope || activeItem.id} · rev{' '}
              {activeItem.expectedRevision}
            </Typography>
          </Box>

          <Collapse in={editArgsOpen}>
            <Stack spacing={1}>
              <TextField
                size="small"
                multiline
                minRows={3}
                label={t('reader.editedArgsLabel')}
                value={editedArgsJson}
                onChange={e => setEditedArgsJson(e.target.value)}
                fullWidth
              />
              <Button
                size="small"
                variant="contained"
                disabled={busy}
                onClick={() => void handleDecision('EDIT_AND_APPROVE')}
              >
                {t('reader.submitEditedApprove')}
              </Button>
            </Stack>
          </Collapse>

          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
            <Button
              size="small"
              variant="contained"
              startIcon={<Check size={14} />}
              disabled={busy}
              onClick={() => void handleDecision('APPROVE')}
              data-testid="pending-approve-btn"
            >
              {t('reader.approveBtn')}
            </Button>

            {activeItem.allowedDecisions?.includes('EDIT_AND_APPROVE') && (
              <Button
                size="small"
                variant="outlined"
                disabled={busy}
                onClick={() => {
                  setEditedArgsJson(activeItem.argsSummary || '{}');
                  setEditArgsOpen(v => !v);
                }}
              >
                {t('reader.editApproveBtn')}
              </Button>
            )}

            <TextField
              size="small"
              placeholder={t('reader.rejectReasonPlaceholder')}
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              sx={{ minWidth: 160 }}
            />
            <Button
              size="small"
              variant="outlined"
              color="error"
              startIcon={<X size={14} />}
              disabled={busy}
              onClick={() => void handleDecision('REJECT')}
              data-testid="pending-reject-btn"
            >
              {t('reader.rejectBtn')}
            </Button>
          </Stack>
        </Box>
      )}
    </Box>
  );
}
