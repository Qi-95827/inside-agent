import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Menu,
  MenuItem,
  Stack,
  Typography
} from '@mui/material';
import IosShareRounded from '@mui/icons-material/IosShareRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import { useMutation, useQuery } from '@tanstack/react-query';
import { reportUrl } from '../../api/runs';
import { runsApiExtras, traceExportUrl } from '../../api/traceExport';
import { useI18n } from '../../i18n/I18nProvider';
import { useAuth } from '../auth/AuthGate';

export interface RunShareMenuProps {
  runId: string;
  taskId?: string | null;
  onOpenEvalLab?: (datasetId?: string) => void;
  onOpenMonitoring?: (taskId: string | null) => void;
}

/** 沉淀预览的真实返回结构（只声明界面用到的字段）。 */
interface EvalCasePreview {
  titleZh?: string;
  datasetCode?: string;
  sampleKey?: string;
  prompt?: string;
  assertions?: Array<{ type: string; expected: unknown }>;
  limitations?: string[];
}

function ShareItemBody({ title, hint }: { title: string; hint?: string }) {
  return (
    <Stack sx={{ minWidth: 0, py: 0.25 }}>
      <Typography variant="body2">{title}</Typography>
      {hint && (
        <Typography variant="caption" color="text.secondary">
          {hint}
        </Typography>
      )}
    </Stack>
  );
}

/**
 * 运行顶部「导出与分享 ▾」菜单。
 *
 * <p>把三版离线 HTML 报告提到一级入口并明确区分：完整报告（`FULL`，本地留档）、精简摘要
 * （`SUMMARY`）与脱敏分享版（`REDACTED`，对外发送推荐）。工程导出与沉淀评测收在第二组，
 * 「查看任务监控」只在管理员会话出现且缺 `taskId` 时禁用。
 *
 * <p>沉淀评测沿用原 `RunTraceActions` 的写确认边界：必须先看到脱敏预览，点确认后才写库；
 * 写入失败如实报错，绝不假装成功。
 */
export default function RunShareMenu({
  runId,
  taskId,
  onOpenEvalLab,
  onOpenMonitoring
}: RunShareMenuProps) {
  const { t } = useI18n();
  const auth = useAuth() as { user?: { role?: string } | null } | null;
  const isAdmin = auth?.user?.role === 'ADMIN';
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exported, setExported] = useState<{ datasetCode?: string; datasetId?: string } | null>(
    null
  );
  const [error, setError] = useState('');

  const closeMenu = () => setAnchor(null);

  useEffect(() => {
    setPreviewOpen(false);
    setExported(null);
    setError('');
  }, [runId]);

  const previewQuery = useQuery({
    queryKey: ['eval-case-preview', runId],
    queryFn: () => runsApiExtras.evalCasePreview(runId),
    enabled: previewOpen && Boolean(runId)
  });

  // 严格守住「先看当前 runId 的脱敏预览，再确认写库」：加载中、失败或空数据时一律禁止确认。
  const previewReady =
    Boolean(runId) &&
    previewOpen &&
    previewQuery.isSuccess &&
    !previewQuery.isError &&
    !previewQuery.isFetching;
  const rawPreview = previewReady ? ((previewQuery.data ?? null) as EvalCasePreview | null) : null;
  const previewData =
    rawPreview &&
    Boolean(
      rawPreview.titleZh || rawPreview.prompt || rawPreview.datasetCode || rawPreview.sampleKey
    )
      ? rawPreview
      : null;

  const exportCase = useMutation({
    mutationFn: () => runsApiExtras.exportEvalCase(runId),
    onSuccess: result => {
      setExported(result);
      setError('');
    },
    onError: failure => setError(failure.message)
  });

  const canConfirmDistill = Boolean(previewData) && !exportCase.isPending;

  const handleConfirmDistill = () => {
    if (!canConfirmDistill) return;
    exportCase.mutate();
  };

  const openDistillDialog = () => {
    closeMenu();
    setExported(null);
    setError('');
    setPreviewOpen(true);
  };

  return (
    <>
      <Button
        size="small"
        variant="outlined"
        data-testid="run-share-menu"
        startIcon={<IosShareRounded fontSize="small" />}
        endIcon={<ExpandMoreRounded fontSize="small" />}
        onClick={event => setAnchor(event.currentTarget)}
        sx={{ whiteSpace: 'nowrap' }}
      >
        {t('run.share.button')}
      </Button>

      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={closeMenu}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        slotProps={{ paper: { sx: { width: 320 } } }}
      >
        <Typography
          component="div"
          sx={{ px: 2, pt: 1, pb: 0.5, fontSize: 11.5, fontWeight: 600, color: 'text.secondary' }}
        >
          {t('run.share.reports')}
        </Typography>
        <MenuItem
          component="a"
          href={reportUrl(runId)}
          data-testid="report-full"
          onClick={closeMenu}
        >
          <ShareItemBody title={t('run.share.full')} hint={t('run.share.fullHint')} />
        </MenuItem>
        <MenuItem
          component="a"
          href={reportUrl(runId, 'SUMMARY')}
          data-testid="report-summary"
          onClick={closeMenu}
        >
          <ShareItemBody title={t('run.share.summary')} hint={t('run.share.summaryHint')} />
        </MenuItem>
        <MenuItem
          component="a"
          href={reportUrl(runId, 'REDACTED')}
          data-testid="report-redacted"
          onClick={closeMenu}
        >
          <ShareItemBody title={t('run.share.redacted')} hint={t('run.share.redactedHint')} />
        </MenuItem>

        <Divider />
        <Typography
          component="div"
          sx={{ px: 2, pt: 1, pb: 0.5, fontSize: 11.5, fontWeight: 600, color: 'text.secondary' }}
        >
          {t('run.share.engineering')}
        </Typography>
        <MenuItem
          data-testid="export-otel"
          onClick={() => {
            closeMenu();
            window.open(traceExportUrl(runId, 'otel'), '_blank', 'noopener');
          }}
        >
          {t('traceOpen.otel')}
        </MenuItem>
        <MenuItem
          data-testid="export-glassbox"
          onClick={() => {
            closeMenu();
            window.open(traceExportUrl(runId, 'glassbox'), '_blank', 'noopener');
          }}
        >
          {t('traceOpen.glassbox')}
        </MenuItem>
        <MenuItem data-testid="distill-eval-case" onClick={openDistillDialog}>
          {t('traceOpen.distill')}
        </MenuItem>
        {isAdmin && (
          <MenuItem
            data-testid="open-task-monitoring"
            disabled={!taskId}
            title={taskId ? undefined : t('monitoring.taskFilter.noTask')}
            onClick={() => {
              closeMenu();
              onOpenMonitoring?.(taskId ?? null);
            }}
          >
            {t('monitoring.taskFilter.thisTask')}
          </MenuItem>
        )}
      </Menu>

      <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>{t('traceOpen.dialogTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={1.25} sx={{ mt: 0.5 }}>
            <Alert severity="info">{t('traceOpen.dialogHint')}</Alert>
            {previewQuery.isFetching && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <CircularProgress size={16} />
              </Stack>
            )}
            {previewQuery.error && <Alert severity="error">{previewQuery.error.message}</Alert>}
            {previewData && (
              <>
                <Typography variant="subtitle2">{previewData.titleZh}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {previewData.datasetCode} · {previewData.sampleKey}
                </Typography>
                <Divider />
                <Typography variant="caption" color="text.secondary">
                  {t('traceOpen.prompt')}
                </Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                  {previewData.prompt}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {t('traceOpen.assertions')}
                </Typography>
                {(previewData.assertions ?? []).map(item => (
                  <Typography key={`${item.type}:${item.expected}`} variant="body2">
                    · {item.type} = {String(item.expected)}
                  </Typography>
                ))}
                {(previewData.limitations ?? []).map(item => (
                  <Typography key={item} variant="caption" color="text.secondary">
                    · {item}
                  </Typography>
                ))}
              </>
            )}
            {error && <Alert severity="error">{error}</Alert>}
            {exported && (
              <Alert
                severity="success"
                action={
                  <Button size="small" onClick={() => onOpenEvalLab?.(exported.datasetId)}>
                    {t('traceOpen.openEvalLab')}
                  </Button>
                }
              >
                {t('traceOpen.exportedHint', { code: exported.datasetCode })}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewOpen(false)}>{t('common.cancel')}</Button>
          <Button
            variant="contained"
            data-testid="distill-eval-confirm"
            disabled={!canConfirmDistill}
            loading={exportCase.isPending}
            onClick={handleConfirmDistill}
          >
            {t('traceOpen.distillConfirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
