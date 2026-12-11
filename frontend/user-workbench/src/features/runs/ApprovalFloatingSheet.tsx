import { useEffect, useRef, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import { useI18n } from '../../i18n/I18nProvider';
import { pop, push } from '../../components/overlayStack';

export type ApprovalPhase = 'editing' | 'accepted' | 'revalidated' | 'revalidation_denied';

export type ApprovalView = {
  id: string;
  toolName: string;
  riskLevel: string;
  riskReason?: string;
  expiresAt?: string;
  originalArgsJson: string;
};

type Props = {
  approval: ApprovalView;
  phase?: ApprovalPhase;
  error?: { message: string; field?: string } | null;
  busy?: boolean;
  onDecide: (
    action: 'APPROVE' | 'APPROVE_WITH_EDITED_ARGS' | 'REJECT',
    editedArgsJson: string | null,
    reason: string | null
  ) => Promise<{ accepted?: boolean }>;
  onDismiss?: () => void;
  diff?: React.ReactNode;
  supplement?: React.ReactNode;
  handover?: React.ReactNode;
};

function isDirty(original: string, draft: string) {
  // 逐字符比较，保留 CRLF/LF 与空串差异。
  return original !== draft;
}

export default function ApprovalFloatingSheet({
  approval,
  phase = 'editing',
  error = null,
  busy = false,
  onDecide,
  onDismiss,
  diff = null,
  supplement = null,
  handover = null
}: Props) {
  const { t } = useI18n();
  const copy = {
    title: t('approvalSheet.title'),
    dirty: t('approvalSheet.dirty'),
    approve: t('approvalSheet.approve'),
    discard: t('approvalSheet.discard'),
    revalidate: t('approvalSheet.revalidate'),
    reject: t('approvalSheet.reject'),
    accepted: t('approvalSheet.accepted'),
    revalidated: t('approvalSheet.revalidated'),
    denied: t('approvalSheet.denied'),
    args: t('approvalSheet.args'),
    reason: t('approvalSheet.reason'),
    diff: t('approvalSheet.diff'),
    supplement: t('approvalSheet.supplement'),
    handover: t('approvalSheet.handover'),
    expires: t('approvalSheet.expires', { time: '{time}' }),
    close: t('approvalSheet.close')
  };
  const [draft, setDraft] = useState(approval.originalArgsJson);
  const [reason, setReason] = useState('');
  const [localPhase, setLocalPhase] = useState<ApprovalPhase>(phase);
  const [localError, setLocalError] = useState(error);
  const [submitting, setSubmitting] = useState(false);
  const approvalEpochRef = useRef(0);
  const argsInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const reasonInputRef = useRef<HTMLInputElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const errorField = localError?.field || null;
  const argsError = Boolean(localError) && errorField !== 'reason';

  // 审批片也入栈：其上方打开 ⌘K 时，命令面板关闭后焦点仍回到本浮层原触发控件。
  useEffect(() => {
    push('approval-floating-sheet', document.activeElement as HTMLElement | null, sheetRef);
    return () => pop('approval-floating-sheet');
  }, []);

  useEffect(() => {
    if (!localError) return;
    const target = errorField === 'reason' ? reasonInputRef.current : argsInputRef.current;
    if (target && typeof target.focus === 'function') {
      window.setTimeout(() => target.focus(), 0);
    }
  }, [localError, errorField]);

  useEffect(() => {
    approvalEpochRef.current += 1;
    setDraft(approval.originalArgsJson);
    setReason('');
    setLocalPhase(phase);
    setLocalError(error);
    setSubmitting(false);
    // 切换审批单必须作废迟到回调，并复位为原参。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approval.id]);

  useEffect(() => {
    setLocalPhase(phase);
  }, [phase]);

  useEffect(() => {
    setLocalError(error);
  }, [error]);

  useEffect(
    () => () => {
      approvalEpochRef.current += 1;
    },
    []
  );

  const dirty = isDirty(approval.originalArgsJson, draft);
  const terminal = localPhase === 'revalidated' || localPhase === 'revalidation_denied';

  const submit = async (action: 'APPROVE' | 'APPROVE_WITH_EDITED_ARGS' | 'REJECT') => {
    const epoch = approvalEpochRef.current;
    setSubmitting(true);
    setLocalError(null);
    try {
      const result = await onDecide(
        action,
        action === 'APPROVE_WITH_EDITED_ARGS' ? draft : null,
        reason || null
      );
      if (approvalEpochRef.current !== epoch) return;
      if (result?.accepted) setLocalPhase('accepted');
    } catch (failure) {
      if (approvalEpochRef.current !== epoch) return;
      const problem = failure as {
        message?: string;
        field?: string;
        body?: { field?: string };
        response?: { data?: { field?: string } };
      };
      setLocalError({
        message: problem?.message || t('approvalSheet.precheckFailed'),
        field: problem?.field || problem?.body?.field || problem?.response?.data?.field
      });
    } finally {
      if (approvalEpochRef.current === epoch) setSubmitting(false);
    }
  };

  return (
    <Box
      ref={sheetRef}
      className="ia-glass"
      data-testid="approval-floating-sheet"
      data-approval-id={approval.id}
      data-phase={localPhase}
      sx={{ p: 1.75, borderRadius: 3, bgcolor: 'var(--wb-surface)' }}
    >
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.5 }}>
        <Typography sx={{ flex: 1, fontSize: 14, fontWeight: 700 }}>{copy.title}</Typography>
        <Chip size="small" label={approval.riskLevel} />
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {approval.toolName} ·{' '}
        {approval.expiresAt ? copy.expires.replace('{time}', approval.expiresAt) : ''}
      </Typography>
      {approval.riskReason && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.4 }}>
          {approval.riskReason}
        </Typography>
      )}

      {localPhase === 'accepted' && (
        <Alert severity="info" sx={{ mt: 1 }} data-testid="approval-accepted">
          {copy.accepted}
        </Alert>
      )}
      {localPhase === 'revalidated' && (
        <Alert severity="success" sx={{ mt: 1 }} data-testid="approval-revalidated">
          {copy.revalidated}
        </Alert>
      )}
      {localPhase === 'revalidation_denied' && (
        <Alert severity="error" sx={{ mt: 1 }} data-testid="approval-revalidation-denied">
          {copy.denied}
        </Alert>
      )}
      {localError && (
        <Alert severity="error" sx={{ mt: 1 }} data-testid="approval-error">
          {localError.message}
          {localError.field ? ` (${localError.field})` : ''}
        </Alert>
      )}
      {dirty && localPhase === 'editing' && (
        <Typography variant="caption" color="warning.main" sx={{ display: 'block', mt: 0.75 }}>
          {copy.dirty}
        </Typography>
      )}

      {!terminal && (
        <TextField
          fullWidth
          multiline
          minRows={4}
          maxRows={10}
          size="small"
          label={copy.args}
          value={draft}
          inputRef={argsInputRef}
          error={argsError}
          helperText={argsError ? localError?.message : undefined}
          sx={{ mt: 1 }}
          onChange={event => setDraft(event.target.value)}
          slotProps={{ input: { sx: { fontFamily: 'monospace', fontSize: 12 } } }}
        />
      )}
      {localPhase === 'editing' && (
        <TextField
          fullWidth
          size="small"
          sx={{ mt: 1 }}
          label={copy.reason}
          value={reason}
          inputRef={reasonInputRef}
          error={errorField === 'reason'}
          helperText={errorField === 'reason' ? localError?.message : undefined}
          onChange={event => setReason(event.target.value)}
        />
      )}

      {terminal && onDismiss && (
        <Button
          size="small"
          variant="outlined"
          sx={{ mt: 1, alignSelf: 'flex-start' }}
          onClick={onDismiss}
          data-testid="approval-dismiss"
        >
          {copy.close}
        </Button>
      )}

      {localPhase === 'editing' && (
        <Stack direction="row" spacing={0.75} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.75 }}>
          {!dirty && (
            <Button
              size="small"
              variant="contained"
              disabled={busy || submitting}
              onClick={() => submit('APPROVE')}
              data-testid="approval-approve-original"
            >
              {copy.approve}
            </Button>
          )}
          {dirty && (
            <>
              <Button
                size="small"
                variant="text"
                disabled={busy || submitting}
                onClick={() => {
                  setDraft(approval.originalArgsJson);
                  setLocalError(null);
                }}
                data-testid="approval-discard-edits"
              >
                {copy.discard}
              </Button>
              <Button
                size="small"
                variant="contained"
                disabled={busy || submitting}
                onClick={() => submit('APPROVE_WITH_EDITED_ARGS')}
                data-testid="approval-revalidate"
              >
                {copy.revalidate}
              </Button>
            </>
          )}
          <Button
            size="small"
            color="error"
            disabled={busy || submitting || !reason.trim()}
            onClick={() => submit('REJECT')}
            data-testid="approval-reject"
          >
            {copy.reject}
          </Button>
        </Stack>
      )}

      <Stack spacing={0.5} sx={{ mt: 1 }}>
        {[
          { title: copy.diff, content: diff },
          { title: copy.supplement, content: supplement },
          { title: copy.handover, content: handover }
        ].map(item => (
          <Accordion key={item.title} disableGutters sx={{ '&:before': { display: 'none' } }}>
            <AccordionSummary expandIcon={<ExpandMoreRounded fontSize="small" />}>
              <Typography sx={{ fontSize: 12 }}>{item.title}</Typography>
            </AccordionSummary>
            <AccordionDetails>
              {item.content ?? (
                <Typography variant="caption" color="text.secondary">
                  —
                </Typography>
              )}
            </AccordionDetails>
          </Accordion>
        ))}
      </Stack>
    </Box>
  );
}
