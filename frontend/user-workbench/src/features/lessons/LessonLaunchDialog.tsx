import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import { ArrowRight, KeyRound, ShieldCheck, Terminal, Wifi } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  BUILTIN_DEMO_CONNECTION_ID,
  lessonsApi,
  type LessonLaunchView,
  type LessonPreviewResponse,
  type LessonTemplateView
} from '../../api/lessons';
import { modelConnectionsApi } from '../../api/modelConnections';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import InlineModelConnectPopover from '../tasks/InlineModelConnectPopover';

interface ModelConnectionItem {
  id: string;
  displayName?: string;
  providerType: string;
  providerLabel?: string;
  baseUrl?: string;
  modelName: string;
  enabled: boolean;
  isDefault?: boolean;
}

interface ModelConnectionsListResult {
  connections?: ModelConnectionItem[];
}

interface Props {
  open: boolean;
  initialTemplateId?: string;
  onClose: () => void;
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `lesson-${crypto.randomUUID()}`;
  }
  return `lesson-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * InsideAgent 2.0 真实首课预览与幂等启动对话框（对齐 F01/F02 视觉规范与 02 §1–2 契约）。
 *
 * <p>核心不变量：
 * - 保存模型连接绝不探测；手动测试明确提示可能外呼/计费或本机算力；
 * - 预览请求严格只读，携带 epoch 取消保护，切模板/切连接/关闭均作废旧响应；
 * - 确认启动生成单个随机 Idempotency-Key，在途禁用防双击；绑定 runId 后直达 2.0 因果阅读器。
 */
export default function LessonLaunchDialog({
  open,
  initialTemplateId = 'shipping-v1',
  onClose
}: Props) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [templateId, setTemplateId] = useState(initialTemplateId);
  const [connectionId, setConnectionId] = useState('');
  const [maxRoundsOverride, setMaxRoundsOverride] = useState<number | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);

  const [preview, setPreview] = useState<LessonPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');

  const [testBusy, setTestBusy] = useState(false);
  const [testNotice, setTestNotice] = useState('');

  const [launching, setLaunching] = useState(false);
  const [launchState, setLaunchState] = useState<LessonLaunchView | null>(null);
  const [launchError, setLaunchError] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(makeIdempotencyKey);

  const sessionEpochRef = useRef(0);
  const previewEpochRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    sessionEpochRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    if (!open) {
      setPreview(null);
      setPreviewError('');
      setLaunchState(null);
      setLaunchError('');
      setLaunching(false);
      setTestNotice('');
      return;
    }
    setTemplateId(initialTemplateId || 'shipping-v1');
    setMaxRoundsOverride(null);
    setLaunchState(null);
    setLaunchError('');
    setTestNotice('');
    setIdempotencyKey(makeIdempotencyKey());
  }, [open, initialTemplateId]);

  const templatesQuery = useQuery<LessonTemplateView[]>({
    queryKey: ['lessons', 'templates', locale],
    queryFn: () => lessonsApi.list(locale),
    enabled: open,
    staleTime: 60_000
  });

  const connectionsQuery = useQuery<ModelConnectionsListResult>({
    queryKey: ['model-connections'],
    queryFn: () => modelConnectionsApi.list() as Promise<ModelConnectionsListResult>,
    enabled: open
  });

  const enabledConnections = useMemo(
    () => (connectionsQuery.data?.connections ?? []).filter(c => c.enabled),
    [connectionsQuery.data]
  );

  useEffect(() => {
    if (!open) return;
    if (connectionId === BUILTIN_DEMO_CONNECTION_ID) return;
    if (enabledConnections.length === 0) {
      setConnectionId('');
      return;
    }
    if (!enabledConnections.some(c => c.id === connectionId)) {
      const def = enabledConnections.find(c => c.isDefault) ?? enabledConnections[0];
      setConnectionId(def.id);
    }
  }, [open, enabledConnections, connectionId]);

  const isBuiltinDemo =
    connectionId === BUILTIN_DEMO_CONNECTION_ID ||
    preview?.endpointCategory === 'BUILTIN_DEMO_HARNESS';

  const activeTemplate = useMemo(
    () =>
      (templatesQuery.data ?? []).find(item => item.templateId === templateId) ??
      (templatesQuery.data ?? [])[0] ??
      null,
    [templatesQuery.data, templateId]
  );

  const loadPreview = useCallback(
    async (tplId: string, connId: string, maxRounds: number | null) => {
      if (!open || !tplId || !connId) {
        setPreview(null);
        return;
      }
      previewEpochRef.current += 1;
      const myEpoch = previewEpochRef.current;
      const mySessionEpoch = sessionEpochRef.current;
      previewAbortRef.current?.abort();
      const ctrl = new AbortController();
      previewAbortRef.current = ctrl;

      setPreviewLoading(true);
      setPreviewError('');
      try {
        const res = await lessonsApi.preview(
          {
            templateId: tplId,
            connectionId: connId,
            locale,
            maxRounds: maxRounds ?? undefined
          },
          { signal: ctrl.signal }
        );
        if (myEpoch !== previewEpochRef.current || mySessionEpoch !== sessionEpochRef.current) {
          return;
        }
        setPreview(res);
        setIdempotencyKey(makeIdempotencyKey());
      } catch (err: unknown) {
        if (
          ctrl.signal.aborted ||
          myEpoch !== previewEpochRef.current ||
          mySessionEpoch !== sessionEpochRef.current
        ) {
          return;
        }
        setPreview(null);
        const message = err instanceof Error ? err.message : t('lesson.launchErrorFallback');
        setPreviewError(message);
      } finally {
        if (myEpoch === previewEpochRef.current && mySessionEpoch === sessionEpochRef.current) {
          setPreviewLoading(false);
        }
      }
    },
    [open, locale, t]
  );

  useEffect(() => {
    if (!open || !connectionId || !templateId) {
      setPreview(null);
      return;
    }
    void loadPreview(templateId, connectionId, maxRoundsOverride);
  }, [open, templateId, connectionId, maxRoundsOverride, loadPreview]);

  const handleManualTest = async () => {
    if (!connectionId || testBusy) return;
    const epoch = sessionEpochRef.current;
    setTestBusy(true);
    setTestNotice('');
    try {
      const res = (await modelConnectionsApi.test(connectionId)) as {
        ok?: boolean;
        message?: string;
        latencyMs?: number;
      };
      if (epoch !== sessionEpochRef.current) return;
      setTestNotice(res.message || (res.ok ? 'OK' : 'FAILED'));
    } catch (err: unknown) {
      if (epoch !== sessionEpochRef.current) return;
      setTestNotice(err instanceof Error ? err.message : 'FAILED');
    } finally {
      if (epoch === sessionEpochRef.current) setTestBusy(false);
    }
  };

  useEffect(() => {
    if (!open || !launchState?.launchId) return undefined;
    if (
      (launchState.status === 'RUN_BOUND' || launchState.status === 'SCHEDULED') &&
      launchState.runId
    ) {
      return undefined;
    }
    if (launchState.status === 'INIT_FAILED' || launchState.status === 'NEEDS_ATTENTION') {
      return undefined;
    }
    const myEpoch = sessionEpochRef.current;
    const timer = window.setInterval(async () => {
      try {
        const next = await lessonsApi.getLaunch(launchState.launchId);
        if (myEpoch !== sessionEpochRef.current) return;
        setLaunchState(next);
        if (next.runId && (next.status === 'RUN_BOUND' || next.status === 'SCHEDULED')) {
          setLaunching(false);
          queryClient.invalidateQueries({ queryKey: ['tasks'] });
          onClose();
          navigate(`/runs/${next.runId}`);
        } else if (next.status === 'INIT_FAILED' || next.status === 'NEEDS_ATTENTION') {
          setLaunching(false);
          setLaunchError(next.failureCode || t('lesson.launchErrorFallback'));
        }
      } catch {
        // 轮询瞬时错误保留当前进度，交由用户显式核实
      }
    }, 350);
    return () => window.clearInterval(timer);
  }, [open, launchState, navigate, onClose, queryClient, t]);

  const handleConfirmLaunch = async () => {
    if (!preview || launching) return;
    const myEpoch = sessionEpochRef.current;
    setLaunching(true);
    setLaunchError('');
    try {
      const res = await lessonsApi.launch(preview.previewToken, idempotencyKey);
      if (myEpoch !== sessionEpochRef.current) return;
      setLaunchState(res);
      if (res.runId && (res.status === 'RUN_BOUND' || res.status === 'SCHEDULED')) {
        setLaunching(false);
        queryClient.invalidateQueries({ queryKey: ['tasks'] });
        onClose();
        navigate(`/runs/${res.runId}`);
      }
    } catch (err: unknown) {
      if (myEpoch !== sessionEpochRef.current) return;
      setLaunching(false);
      setLaunchError(err instanceof Error ? err.message : t('lesson.launchErrorFallback'));
    }
  };

  return (
    <>
      <Dialog
        open={open}
        onClose={() => {
          if (!launching) onClose();
        }}
        maxWidth="md"
        fullWidth
        data-testid="lesson-launch-dialog"
      >
        <DialogTitle sx={{ pb: 1 }}>
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}
          >
            <Box>
              <Typography
                variant="caption"
                sx={{ color: 'var(--ia-accent-main)', fontWeight: 600 }}
              >
                {t('lesson.previewHeader')}
              </Typography>
              <Typography sx={{ fontSize: 20, fontWeight: 600 }}>
                {t('lesson.dialogTitle')}
              </Typography>
            </Box>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={templateId}
              onChange={(_, val) => {
                if (val && !launching) {
                  setTemplateId(val);
                  setMaxRoundsOverride(null);
                  setLaunchState(null);
                  setLaunchError('');
                }
              }}
            >
              <ToggleButton value="shipping-v1">{t('lesson.templateTabShipping')}</ToggleButton>
              <ToggleButton value="activities-v1">{t('lesson.templateTabActivities')}</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        </DialogTitle>

        <DialogContent dividers>
          <Stack spacing={2}>
            <Box
              sx={{
                p: 2,
                borderRadius: '14px',
                bgcolor: 'var(--wb-surface)',
                border: '1px solid var(--wb-outline)'
              }}
            >
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.25}
                sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
              >
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                  <KeyRound size={16} color="var(--ia-accent-main)" aria-hidden />
                  <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                    {t('lesson.connectSection')}
                  </Typography>
                </Stack>
                <Button
                  size="small"
                  variant="outlined"
                  data-testid="lesson-manage-connections-btn"
                  onClick={() => setConnectOpen(true)}
                >
                  {t('lesson.addOrEditConnection')}
                </Button>
              </Stack>

              {enabledConnections.length === 0 && connectionId !== BUILTIN_DEMO_CONNECTION_ID ? (
                <Stack spacing={1} sx={{ mt: 1.5 }}>
                  <Alert severity="info" data-testid="lesson-no-connection-alert">
                    {t('lesson.noConnectionHint')}
                  </Alert>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => {
                      setTestNotice('');
                      setConnectionId(BUILTIN_DEMO_CONNECTION_ID);
                    }}
                    data-testid="lesson-dialog-try-builtin-demo"
                    sx={{ alignSelf: 'flex-start', borderRadius: '10px' }}
                  >
                    {t('lesson.builtinDemoBtn')}
                  </Button>
                </Stack>
              ) : (
                <Stack spacing={1} sx={{ mt: 1.5 }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      value={connectionId}
                      onChange={e => {
                        setTestNotice('');
                        setConnectionId(e.target.value);
                      }}
                      disabled={launching}
                      data-testid="lesson-connection-select"
                    >
                      <MenuItem value={BUILTIN_DEMO_CONNECTION_ID}>
                        {t('lesson.builtinDemoOption')}
                      </MenuItem>
                      {enabledConnections.map(c => (
                        <MenuItem key={c.id} value={c.id}>
                          {(c.displayName || c.modelName) +
                            ` · ${c.providerLabel || c.providerType} (${c.modelName})`}
                        </MenuItem>
                      ))}
                    </TextField>
                    {!isBuiltinDemo && (
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={handleManualTest}
                        disabled={!connectionId || testBusy || launching}
                        startIcon={<Wifi size={14} />}
                        sx={{ whiteSpace: 'nowrap' }}
                      >
                        {t('lesson.testConnectionBtn')}
                      </Button>
                    )}
                  </Stack>
                  {isBuiltinDemo ? (
                    <Chip
                      size="small"
                      color="info"
                      variant="outlined"
                      data-testid="lesson-dialog-builtin-demo-badge"
                      label={t('lesson.builtinDemoBadge')}
                      sx={{ alignSelf: 'flex-start', height: 22, fontSize: 11.5 }}
                    />
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      {t('lesson.testBillingNotice')}
                    </Typography>
                  )}
                  {testNotice && (
                    <Alert severity="info" sx={{ py: 0.25 }}>
                      {testNotice}
                    </Alert>
                  )}
                </Stack>
              )}
            </Box>

            {previewLoading && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 2 }}>
                <CircularProgress size={16} />
                <Typography variant="body2" color="text.secondary">
                  {t('common.loading')}
                </Typography>
              </Stack>
            )}

            {previewError && (
              <Alert severity="warning" data-testid="lesson-preview-error">
                {previewError}
              </Alert>
            )}

            {preview && (
              <Stack spacing={1.5} data-testid="lesson-preview-card">
                <Box>
                  <Typography sx={{ fontSize: 17, fontWeight: 600 }}>{preview.goal}</Typography>
                  <Stack
                    direction="row"
                    spacing={0.75}
                    sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.5 }}
                  >
                    {preview.stages.map(stage => (
                      <Chip
                        key={stage.id}
                        size="small"
                        label={`${stage.label} · ${stage.note}`}
                        sx={{
                          bgcolor: 'var(--wb-canvas)',
                          border: '1px solid var(--wb-outline)',
                          fontSize: 11.5
                        }}
                      />
                    ))}
                  </Stack>
                </Box>

                <Box
                  sx={{
                    p: 1.75,
                    borderRadius: '14px',
                    bgcolor: 'var(--wb-surface)',
                    border: '1px solid var(--wb-outline)'
                  }}
                >
                  <Typography variant="caption" color="text.secondary">
                    {t('lesson.usageLabel')}
                  </Typography>
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', mt: 0.5, flexWrap: 'wrap' }}
                  >
                    <Typography
                      sx={{ fontSize: 14, fontWeight: 600, fontFamily: googleTokens.mono }}
                    >
                      {preview.providerLabel} / {preview.modelName}
                    </Typography>
                    <Chip
                      size="small"
                      label={
                        preview.endpointCategory === 'BUILTIN_DEMO_HARNESS'
                          ? t('lesson.builtinDemoBadge')
                          : preview.endpointCategory === 'LOCAL_OLLAMA'
                            ? t('lesson.endpointLocal')
                            : t('lesson.endpointCloud')
                      }
                      sx={{
                        bgcolor: 'var(--ia-accent-soft)',
                        color: 'var(--ia-accent-main)',
                        fontSize: 11.5
                      }}
                    />
                  </Stack>
                  {preview.outboundContentCategories.map((line, i) => (
                    <Typography
                      key={i}
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', mt: 0.5 }}
                    >
                      {line}
                    </Typography>
                  ))}
                </Box>

                <Box
                  sx={{
                    p: 1.75,
                    borderRadius: '14px',
                    bgcolor: 'var(--ia-accent-soft)',
                    border: '1px solid var(--wb-primary-border-soft)'
                  }}
                >
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.5 }}>
                    <ShieldCheck size={15} color="var(--ia-accent-main)" aria-hidden />
                    <Typography
                      variant="caption"
                      sx={{ color: 'var(--ia-accent-main)', fontWeight: 600 }}
                    >
                      {t('lesson.scopeLabel')}
                    </Typography>
                  </Stack>
                  <Typography
                    sx={{ fontSize: 13.5, fontWeight: 600, fontFamily: googleTokens.mono }}
                  >
                    {preview.writeEnabled
                      ? t('lesson.writableBadge', { paths: preview.writePaths.join(', ') })
                      : t('lesson.readonlyBadge', { paths: preview.readPaths.join(', ') })}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', mt: 0.5 }}
                  >
                    {preview.isolationSummary}
                  </Typography>
                </Box>

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <Box
                    sx={{
                      flex: 1,
                      p: 1.5,
                      borderRadius: '12px',
                      bgcolor: 'var(--wb-surface)',
                      border: '1px solid var(--wb-outline)'
                    }}
                  >
                    <Typography variant="caption" color="text.secondary">
                      {t('lesson.costLabel')}
                    </Typography>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 600, mt: 0.25 }}>
                      {preview.costRangeOrUnknown.summary}
                    </Typography>
                  </Box>
                  <Box
                    sx={{
                      minWidth: 180,
                      p: 1.5,
                      borderRadius: '12px',
                      bgcolor: 'var(--wb-surface)',
                      border: '1px solid var(--wb-outline)'
                    }}
                  >
                    <Typography variant="caption" color="text.secondary">
                      {t('lesson.maxRoundsLabel')}
                    </Typography>
                    <TextField
                      type="number"
                      size="small"
                      fullWidth
                      sx={{ mt: 0.5 }}
                      value={maxRoundsOverride ?? preview.limits.maxRounds}
                      slotProps={{
                        htmlInput: {
                          min: 1,
                          max: activeTemplate?.defaultLimits.maxRounds ?? preview.limits.maxRounds
                        }
                      }}
                      onChange={e => {
                        const raw = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(raw) && raw >= 1) {
                          const cap = activeTemplate?.defaultLimits.maxRounds ?? raw;
                          setMaxRoundsOverride(Math.min(cap, raw));
                        }
                      }}
                      disabled={launching}
                    />
                  </Box>
                </Stack>

                <Box
                  sx={{
                    p: 1.5,
                    borderRadius: '12px',
                    bgcolor: 'var(--wb-canvas)',
                    border: '1px solid var(--wb-outline)'
                  }}
                >
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.75 }}>
                    <Terminal size={14} color="var(--wb-text-secondary)" aria-hidden />
                    <Typography variant="caption" color="text.secondary">
                      {t('lesson.starterFileLabel')} · {preview.starterFile.path}
                    </Typography>
                  </Stack>
                  <Box
                    component="pre"
                    sx={{
                      m: 0,
                      p: 1.25,
                      borderRadius: '8px',
                      bgcolor: 'var(--wb-surface)',
                      border: '1px solid var(--wb-outline)',
                      fontFamily: googleTokens.mono,
                      fontSize: 12,
                      overflowX: 'auto'
                    }}
                  >
                    {preview.starterFile.content}
                  </Box>
                </Box>
              </Stack>
            )}

            {launchError && (
              <Alert
                severity="error"
                action={
                  <Button
                    size="small"
                    onClick={() => {
                      setLaunchError('');
                      setLaunchState(null);
                      if (connectionId) {
                        void loadPreview(templateId, connectionId, maxRoundsOverride);
                      }
                    }}
                  >
                    {t('lesson.retryRefresh')}
                  </Button>
                }
              >
                {launchError}
              </Alert>
            )}

            {launching && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <CircularProgress size={16} />
                <Typography variant="body2" color="text.secondary">
                  {t('lesson.launching')}
                </Typography>
              </Stack>
            )}
          </Stack>
        </DialogContent>

        <Divider />
        <Box
          sx={{
            px: 3,
            py: 1.75,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1
          }}
        >
          <Button onClick={onClose} disabled={launching}>
            {t('lesson.close')}
          </Button>
          <Button
            variant="contained"
            data-testid="lesson-confirm-launch-btn"
            disabled={
              !preview ||
              previewLoading ||
              launching ||
              (enabledConnections.length === 0 && connectionId !== BUILTIN_DEMO_CONNECTION_ID)
            }
            endIcon={<ArrowRight size={16} />}
            onClick={handleConfirmLaunch}
            sx={{
              bgcolor: 'var(--ia-cta-bg)',
              color: 'var(--ia-cta-fg)',
              borderRadius: '9999px',
              px: 2.5,
              '&:hover': { bgcolor: 'var(--ia-cta-bg)' }
            }}
          >
            {t('lesson.confirmLaunch')}
          </Button>
        </Box>
      </Dialog>

      <InlineModelConnectPopover
        open={connectOpen}
        intent="configure"
        onClose={() => setConnectOpen(false)}
        onSaved={created => {
          setConnectOpen(false);
          queryClient.invalidateQueries({ queryKey: ['model-connections'] });
          if (created?.id) setConnectionId(created.id);
        }}
      />
    </>
  );
}
