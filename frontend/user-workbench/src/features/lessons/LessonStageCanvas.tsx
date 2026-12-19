import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Cpu,
  History,
  KeyRound,
  Layers,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Wifi
} from 'lucide-react';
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

interface ProviderPreset {
  providerType: string;
  label?: string;
  defaultBaseUrl?: string;
  models?: string[];
}

interface RecentRunItem {
  id: string;
  runId: string;
  goal?: string;
  status?: string;
  taskStatus?: string;
  createdAt?: string;
}

interface Props {
  recentRuns?: RecentRunItem[];
  onOpenAdvancedWorkbench?: () => void;
  advancedWorkbenchOpen?: boolean;
}

const FALLBACK_CLOUD_PRESETS: ProviderPreset[] = [
  {
    providerType: 'DEEPSEEK',
    label: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat']
  },
  {
    providerType: 'OPENAI',
    label: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini']
  },
  { providerType: 'CUSTOM_OPENAI', label: 'OpenAI Compatible', defaultBaseUrl: '', models: [] }
];

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `lesson-${crypto.randomUUID()}`;
  }
  return `lesson-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * InsideAgent 2.0 居中学习画布舞台（对齐 Figma F01 连接模型 / F02 首课预览与启动）。
 *
 * <p>核心不变量：
 * - 无可用连接或用户主动切换连接时，呈现 F01（云端 API Key / 本机 Ollama）；保存绝不自动探测；
 * - 已有连接时，呈现 F02（shipping-v1 首课 / activities-v1 迁移练习），只读预览带 epoch 防竞态取消；
 * - 确认启动使用单个 Idempotency-Key，在途禁用防双击；绑定 runId 后直达 2.0 因果阅读器；
 * - 历史运行与进阶工作台保留在次级入口，不提供 0-Key 离线标本教学入口。
 */
export default function LessonStageCanvas({
  recentRuns = [],
  onOpenAdvancedWorkbench,
  advancedWorkbenchOpen = false
}: Props) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [templateId, setTemplateId] = useState<'shipping-v1' | 'activities-v1'>('shipping-v1');
  const [connectionId, setConnectionId] = useState('');
  const [stageMode, setStageMode] = useState<'connect' | 'preview'>('preview');
  const [connectKind, setConnectKind] = useState<'cloud' | 'ollama'>('cloud');

  // F01 表单状态
  const [providerType, setProviderType] = useState('DEEPSEEK');
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1');
  const [modelName, setModelName] = useState('deepseek-chat');
  const [apiKey, setApiKey] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState('');

  // F02 预览与启动状态
  const [maxRoundsOverride, setMaxRoundsOverride] = useState<number | null>(null);
  const [starterExpanded, setStarterExpanded] = useState(false);
  const [preview, setPreview] = useState<LessonPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testNotice, setTestNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [launching, setLaunching] = useState(false);
  const [launchState, setLaunchState] = useState<LessonLaunchView | null>(null);
  const [launchError, setLaunchError] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(makeIdempotencyKey);

  const sessionEpochRef = useRef(0);
  const previewEpochRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);

  const connectionsQuery = useQuery<ModelConnectionsListResult>({
    queryKey: ['model-connections'],
    queryFn: modelConnectionsApi.list,
    staleTime: 30_000
  });

  const presetsQuery = useQuery<ProviderPreset[]>({
    queryKey: ['model-connections', 'presets'],
    queryFn: modelConnectionsApi.presets,
    staleTime: 300_000
  });

  const templatesQuery = useQuery<LessonTemplateView[]>({
    queryKey: ['lessons', 'templates', locale],
    queryFn: () => lessonsApi.list(locale),
    staleTime: 60_000
  });

  const connections = useMemo(
    () => (connectionsQuery.data?.connections ?? []).filter(c => c.enabled),
    [connectionsQuery.data]
  );

  const cloudPresets = useMemo(() => {
    const raw = (presetsQuery.data ?? []).filter(p => p.providerType !== 'OLLAMA');
    return raw.length > 0 ? raw : FALLBACK_CLOUD_PRESETS;
  }, [presetsQuery.data]);

  const ollamaPreset = useMemo(
    () =>
      (presetsQuery.data ?? []).find(p => p.providerType === 'OLLAMA') ?? {
        providerType: 'OLLAMA',
        label: 'Ollama',
        defaultBaseUrl: 'http://127.0.0.1:11434/v1',
        models: ['qwen2.5-coder:7b']
      },
    [presetsQuery.data]
  );

  // 卸载时作废所有会话与预览异步回调
  useEffect(() => {
    return () => {
      sessionEpochRef.current += 1;
      previewEpochRef.current += 1;
      previewAbortRef.current?.abort();
    };
  }, []);

  // 初始化默认连接与阶段（绝不覆盖用户主动选择的免 Key 演示内核）
  useEffect(() => {
    if (connectionsQuery.isLoading) return;
    if (connectionId === BUILTIN_DEMO_CONNECTION_ID) return;
    if (connections.length === 0) {
      setStageMode('connect');
      setConnectionId('');
      return;
    }
    if (!connectionId || !connections.some(c => c.id === connectionId)) {
      const def = connections.find(c => c.isDefault) ?? connections[0];
      setConnectionId(def.id);
    }
  }, [connections, connectionId, connectionsQuery.isLoading]);

  const handleTryBuiltinDemo = () => {
    setSaveError('');
    setTestNotice(null);
    setLaunchError('');
    setConnectionId(BUILTIN_DEMO_CONNECTION_ID);
    setStageMode('preview');
  };

  // 切换云端 / Ollama 时同步默认表单
  const handleConnectKindChange = (nextKind: 'cloud' | 'ollama') => {
    setConnectKind(nextKind);
    setSaveError('');
    if (nextKind === 'ollama') {
      setProviderType('OLLAMA');
      setBaseUrl(ollamaPreset.defaultBaseUrl || 'http://127.0.0.1:11434/v1');
      setModelName(ollamaPreset.models?.[0] || 'qwen2.5-coder:7b');
      setApiKey('');
    } else {
      const first = cloudPresets[0] ?? FALLBACK_CLOUD_PRESETS[0];
      setProviderType(first.providerType);
      setBaseUrl(first.defaultBaseUrl ?? '');
      setModelName(first.models?.[0] ?? '');
    }
  };

  const handleProviderChange = (nextType: string) => {
    setProviderType(nextType);
    setSaveError('');
    const preset = cloudPresets.find(p => p.providerType === nextType);
    if (preset) {
      setBaseUrl(preset.defaultBaseUrl ?? '');
      if (preset.models?.length) {
        setModelName(preset.models[0]);
      }
    }
  };

  // 保存模型连接（绝不自动探测）
  const handleSaveConnection = async () => {
    if (!modelName.trim()) {
      setSaveError(t('lesson.connectModelRequired'));
      return;
    }
    if (connectKind === 'cloud' && !apiKey.trim()) {
      setSaveError(t('lesson.connectKeyRequired'));
      return;
    }
    setSaveBusy(true);
    setSaveError('');
    const epochAtStart = sessionEpochRef.current;
    try {
      const created = (await modelConnectionsApi.create({
        providerType,
        baseUrl: baseUrl.trim() || undefined,
        modelName: modelName.trim(),
        displayName: displayName.trim() || `${providerType} / ${modelName.trim()}`,
        apiKey: connectKind === 'cloud' ? apiKey.trim() : undefined,
        setAsDefault: true
      })) as ModelConnectionItem;
      if (epochAtStart !== sessionEpochRef.current) return;
      setApiKey('');
      await queryClient.invalidateQueries({ queryKey: ['model-connections'] });
      if (created?.id) {
        setConnectionId(created.id);
      }
      setStageMode('preview');
    } catch (err) {
      if (epochAtStart !== sessionEpochRef.current) return;
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      if (epochAtStart === sessionEpochRef.current) {
        setSaveBusy(false);
      }
    }
  };

  // 只读预览请求
  const fetchPreview = useCallback(
    async (tplId: string, connId: string, rounds: number | null) => {
      if (!connId) return;
      previewAbortRef.current?.abort();
      const ctrl = new AbortController();
      previewAbortRef.current = ctrl;
      const epoch = ++previewEpochRef.current;

      setPreviewLoading(true);
      setPreviewError('');
      try {
        const res = await lessonsApi.preview(
          {
            templateId: tplId,
            connectionId: connId,
            locale,
            maxRounds: rounds
          },
          { signal: ctrl.signal }
        );
        if (epoch !== previewEpochRef.current) return;
        setPreview(res);
      } catch (err) {
        if (ctrl.signal.aborted || epoch !== previewEpochRef.current) return;
        setPreview(null);
        setPreviewError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === previewEpochRef.current) {
          setPreviewLoading(false);
        }
      }
    },
    [locale]
  );

  useEffect(() => {
    if (stageMode !== 'preview' || !connectionId) return;
    void fetchPreview(templateId, connectionId, maxRoundsOverride);
    return () => {
      previewAbortRef.current?.abort();
    };
  }, [stageMode, templateId, connectionId, maxRoundsOverride, fetchPreview]);

  // 显式手动测试连接
  const handleTestConnection = async () => {
    if (!connectionId) return;
    setTestBusy(true);
    setTestNotice(null);
    const epochAtStart = sessionEpochRef.current;
    try {
      const result = (await modelConnectionsApi.test(connectionId)) as {
        status?: string;
        message?: string;
        latencyMs?: number;
      };
      if (epochAtStart !== sessionEpochRef.current) return;
      const ok = String(result?.status ?? '').toUpperCase() === 'OK';
      const detail = result?.message || result?.status || '';
      const latency = result?.latencyMs !== undefined ? ` (${result.latencyMs}ms)` : '';
      setTestNotice({
        kind: ok ? 'success' : 'error',
        text: `${detail}${latency}`
      });
    } catch (err) {
      if (epochAtStart !== sessionEpochRef.current) return;
      setTestNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err)
      });
    } finally {
      if (epochAtStart === sessionEpochRef.current) {
        setTestBusy(false);
      }
    }
  };

  // 幂等启动首课，并轮询 launch 直至绑定 runId
  const handleLaunch = async () => {
    if (!preview || launching) return;
    setLaunching(true);
    setLaunchError('');
    const epochAtStart = sessionEpochRef.current;
    try {
      let current = await lessonsApi.launch(preview.previewToken, idempotencyKey);
      if (epochAtStart !== sessionEpochRef.current) return;
      setLaunchState(current);

      let tries = 0;
      while (!current.runId && !current.failureCode && tries < 25) {
        await new Promise(resolve => setTimeout(resolve, 400));
        if (epochAtStart !== sessionEpochRef.current) return;
        current = await lessonsApi.getLaunch(current.launchId);
        if (epochAtStart !== sessionEpochRef.current) return;
        setLaunchState(current);
        tries += 1;
      }

      if (current.runId) {
        await queryClient.invalidateQueries({ queryKey: ['tasks'] });
        navigate(`/runs/${current.runId}`);
        return;
      }
      setLaunchError(current.failureCode || t('lesson.launchErrorFallback'));
      setIdempotencyKey(makeIdempotencyKey());
    } catch (err) {
      if (epochAtStart !== sessionEpochRef.current) return;
      setLaunchError(err instanceof Error ? err.message : String(err));
      setIdempotencyKey(makeIdempotencyKey());
    } finally {
      if (epochAtStart === sessionEpochRef.current) {
        setLaunching(false);
      }
    }
  };

  const selectedTemplate = useMemo(
    () => (templatesQuery.data ?? []).find(item => item.templateId === templateId),
    [templatesQuery.data, templateId]
  );

  const selectedConnection = useMemo(
    () => connections.find(c => c.id === connectionId) ?? null,
    [connections, connectionId]
  );

  const isBuiltinDemo =
    connectionId === BUILTIN_DEMO_CONNECTION_ID ||
    preview?.endpointCategory === 'BUILTIN_DEMO_HARNESS';
  const isLocalEndpoint = preview?.endpointCategory === 'LOCAL_OLLAMA';

  return (
    <Box
      data-testid="lesson-stage-canvas"
      sx={{
        maxWidth: 820,
        mx: 'auto',
        px: { xs: 2, sm: 3 },
        py: { xs: 2.5, md: 3.5 }
      }}
    >
      {/* 居中学习主卡（对齐 Figma F01 / F02：圆角 16px、1px 边框、克制层次） */}
      <Box
        sx={{
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          borderRadius: '16px',
          p: { xs: 2.5, sm: 3.5 },
          boxShadow: 'var(--wb-shadow-sm)'
        }}
      >
        {/* 顶部课程路径与模式标识 */}
        <Stack
          direction="row"
          sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}
        >
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
            <Typography variant="caption" sx={{ color: 'var(--ia-accent-main)', fontWeight: 600 }}>
              {templateId === 'shipping-v1'
                ? t('lesson.breadcrumbShipping')
                : t('lesson.breadcrumbActivities')}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Chip
              size="small"
              label={stageMode === 'connect' ? t('lesson.badgeConnect') : t('lesson.badgeReady')}
              sx={{
                height: 22,
                fontSize: 11,
                bgcolor: 'var(--wb-surface-subtle)',
                color: 'var(--ia-text-secondary)'
              }}
            />
          </Stack>
        </Stack>

        {stageMode === 'connect' ? (
          /* ===================== F01：连接你的模型 ===================== */
          <Stack spacing={2.5} data-testid="lesson-f01-connect">
            <Box>
              <Typography
                component="h1"
                sx={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.01em' }}
              >
                {t('lesson.f01Title')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {t('lesson.f01Subtitle')}
              </Typography>
            </Box>

            <ToggleButtonGroup
              exclusive
              fullWidth
              size="small"
              value={connectKind}
              onChange={(_, val) => val && handleConnectKindChange(val)}
              aria-label={t('lesson.connectKindAria')}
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
              <ToggleButton value="cloud" data-testid="connect-tab-cloud">
                <KeyRound size={15} style={{ marginRight: 6 }} />
                {t('lesson.tabCloudKey')}
              </ToggleButton>
              <ToggleButton value="ollama" data-testid="connect-tab-ollama">
                <Cpu size={15} style={{ marginRight: 6 }} />
                {t('lesson.tabLocalOllama')}
              </ToggleButton>
            </ToggleButtonGroup>

            {saveError && <Alert severity="error">{saveError}</Alert>}

            <Stack spacing={1.5}>
              {connectKind === 'cloud' ? (
                <>
                  <Box
                    sx={{
                      p: 2,
                      borderRadius: '12px',
                      border: `1px solid ${googleTokens.outline}`,
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
                      gap: 1.5,
                      alignItems: 'center'
                    }}
                  >
                    <Typography variant="body2" color="text.secondary">
                      {t('lesson.fieldProvider')}
                    </Typography>
                    <TextField
                      select
                      size="small"
                      value={providerType}
                      onChange={e => handleProviderChange(e.target.value)}
                      fullWidth
                      slotProps={{ htmlInput: { 'data-testid': 'connect-provider-select' } }}
                    >
                      {cloudPresets.map(p => (
                        <MenuItem key={p.providerType} value={p.providerType}>
                          {p.label || p.providerType}
                        </MenuItem>
                      ))}
                    </TextField>
                  </Box>

                  <Box
                    sx={{
                      p: 2,
                      borderRadius: '12px',
                      bgcolor: 'var(--wb-surface-subtle)',
                      border: `1px solid ${googleTokens.outline}`,
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
                      gap: 1.5,
                      alignItems: 'center'
                    }}
                  >
                    <Typography
                      variant="body2"
                      sx={{ color: 'var(--ia-accent-main)', fontWeight: 500 }}
                    >
                      API Key
                    </Typography>
                    <TextField
                      size="small"
                      type="password"
                      value={apiKey}
                      onChange={e => setApiKey(e.target.value)}
                      placeholder="sk-..."
                      autoComplete="off"
                      fullWidth
                      helperText={t('lesson.apiKeyHelper')}
                      slotProps={{ htmlInput: { 'data-testid': 'connect-api-key' } }}
                    />
                  </Box>
                </>
              ) : (
                <Box
                  sx={{
                    p: 2,
                    borderRadius: '12px',
                    bgcolor: 'var(--wb-surface-subtle)',
                    border: `1px solid ${googleTokens.outline}`,
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
                    gap: 1.5,
                    alignItems: 'center'
                  }}
                >
                  <Typography
                    variant="body2"
                    sx={{ color: 'var(--ia-accent-main)', fontWeight: 500 }}
                  >
                    {t('lesson.ollamaEndpoint')}
                  </Typography>
                  <TextField
                    size="small"
                    value={baseUrl}
                    onChange={e => setBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434/v1"
                    fullWidth
                    helperText={t('lesson.ollamaHelper')}
                    slotProps={{ htmlInput: { 'data-testid': 'connect-ollama-url' } }}
                  />
                </Box>
              )}

              <Box
                sx={{
                  p: 2,
                  borderRadius: '12px',
                  border: `1px solid ${googleTokens.outline}`,
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
                  gap: 1.5,
                  alignItems: 'center'
                }}
              >
                <Typography variant="body2" color="text.secondary">
                  {t('lesson.fieldModel')}
                </Typography>
                <TextField
                  size="small"
                  value={modelName}
                  onChange={e => setModelName(e.target.value)}
                  placeholder={connectKind === 'ollama' ? 'qwen2.5-coder:14b' : 'deepseek-chat'}
                  fullWidth
                  helperText={
                    connectKind === 'ollama'
                      ? t('lesson.ollamaModelHelper')
                      : t('lesson.saveNoProbeHelper')
                  }
                  slotProps={{ htmlInput: { 'data-testid': 'connect-model-name' } }}
                />
              </Box>

              <Box
                sx={{
                  p: 2,
                  borderRadius: '12px',
                  border: `1px solid ${googleTokens.outline}`,
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '110px 1fr' },
                  gap: 1.5,
                  alignItems: 'center'
                }}
              >
                <Typography variant="body2" color="text.secondary">
                  {t('lesson.fieldDisplayName')}
                </Typography>
                <TextField
                  size="small"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder={
                    connectKind === 'ollama'
                      ? t('lesson.ollamaDisplayNamePlaceholder')
                      : t('lesson.displayNamePlaceholder')
                  }
                  fullWidth
                  slotProps={{ htmlInput: { 'data-testid': 'connect-display-name' } }}
                />
              </Box>
            </Stack>

            <Divider />

            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1.5}
              sx={{ alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}
            >
              <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                {connections.length > 0 && (
                  <Button
                    size="small"
                    variant="text"
                    startIcon={<ArrowLeft size={15} />}
                    onClick={() => setStageMode('preview')}
                  >
                    {t('lesson.backToPreview')}
                  </Button>
                )}
                <Button
                  size="small"
                  variant="text"
                  onClick={() => navigate('/docs')}
                  sx={{ color: 'var(--ia-text-secondary)' }}
                >
                  {t('lesson.learnPrinciplesFirst')}
                </Button>
              </Stack>

              <Button
                variant="contained"
                disabled={saveBusy}
                onClick={handleSaveConnection}
                endIcon={
                  saveBusy ? (
                    <CircularProgress size={14} color="inherit" />
                  ) : (
                    <ArrowRight size={16} />
                  )
                }
                data-testid="connect-save-and-preview"
                sx={{ borderRadius: '10px', px: 2.5, py: 1 }}
              >
                {t('lesson.saveAndPreview')}
              </Button>
            </Stack>

            {/* 次级一键免 Key 体验入口：仍走真实隔离小仓、CAS 与 2.2 教学对照 */}
            <Box
              sx={{
                p: 2,
                borderRadius: '12px',
                bgcolor: 'var(--wb-surface-subtle)',
                border: `1px solid ${googleTokens.outline}`,
                display: 'flex',
                flexDirection: { xs: 'column', sm: 'row' },
                alignItems: { xs: 'stretch', sm: 'center' },
                justifyContent: 'space-between',
                gap: 1.5
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                  {t('lesson.builtinDemoTitle')}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mt: 0.35 }}
                >
                  {t('lesson.builtinDemoDesc')}
                </Typography>
              </Box>
              <Button
                variant="outlined"
                onClick={handleTryBuiltinDemo}
                startIcon={<Sparkles size={15} />}
                data-testid="lesson-try-builtin-demo"
                sx={{ borderRadius: '10px', flexShrink: 0, whiteSpace: 'nowrap' }}
              >
                {t('lesson.builtinDemoBtn')}
              </Button>
            </Box>
          </Stack>
        ) : (
          /* ===================== F02：首课预览与一键启动 ===================== */
          <Stack spacing={2.5} data-testid="lesson-f02-preview">
            <Box>
              <Typography
                component="h1"
                sx={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.01em' }}
              >
                {templateId === 'shipping-v1'
                  ? t('lesson.f02ShippingTitle')
                  : t('lesson.f02ActivitiesTitle')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {selectedTemplate?.goal || t('lesson.f02SubtitleFallback')}
              </Typography>
            </Box>

            {/* 课程切换：第一课 shipping-v1 vs 独立迁移练习 activities-v1 */}
            <ToggleButtonGroup
              exclusive
              fullWidth
              size="small"
              value={templateId}
              onChange={(_, val) => {
                if (!val) return;
                setTemplateId(val);
                setMaxRoundsOverride(null);
                setLaunchError('');
              }}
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
                  <Button
                    size="small"
                    color="inherit"
                    onClick={() => fetchPreview(templateId, connectionId, maxRoundsOverride)}
                  >
                    {t('lesson.retryRefresh')}
                  </Button>
                }
              >
                {previewError}
              </Alert>
            )}

            {preview && (
              <Stack spacing={1.5}>
                {/* 1. 本次使用模型 */}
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
                      onChange={e => {
                        setTestNotice(null);
                        setConnectionId(e.target.value);
                      }}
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
                      onClick={handleTestConnection}
                      startIcon={testBusy ? <CircularProgress size={13} /> : <Wifi size={14} />}
                      data-testid="lesson-test-connection"
                      sx={{ borderRadius: '10px', flexShrink: 0 }}
                    >
                      {t('lesson.testConnectionBtn')}
                    </Button>
                  )}
                </Box>

                {testNotice && (
                  <Alert severity={testNotice.kind} onClose={() => setTestNotice(null)}>
                    {testNotice.text}
                  </Alert>
                )}

                {/* 2. 工作范围与隔离 */}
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
                  <Typography
                    variant="body2"
                    sx={{ color: 'var(--ia-accent-main)', fontWeight: 500 }}
                  >
                    {t('lesson.scopeLabel')}
                  </Typography>
                  <Stack spacing={0.5}>
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                    >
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

                {/* 3. 预计外呼与费用边界 */}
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
                        onChange={e => setMaxRoundsOverride(Number(e.target.value))}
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

                {/* 4. 阶段规划与初始受控文件折叠 */}
                <Box
                  sx={{
                    px: 2,
                    py: 1.25,
                    borderRadius: '12px',
                    border: `1px solid ${googleTokens.outline}`
                  }}
                >
                  <ButtonBase
                    onClick={() => setStarterExpanded(v => !v)}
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
                      <Stack
                        direction="row"
                        spacing={0.75}
                        sx={{ mt: 1, flexWrap: 'wrap', rowGap: 0.5 }}
                      >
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
                  onClick={() => setStageMode('connect')}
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
                onClick={handleLaunch}
                endIcon={
                  launching ? (
                    <CircularProgress size={14} color="inherit" />
                  ) : (
                    <ArrowRight size={16} />
                  )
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
        )}
      </Box>

      {/* 次级区域：最近真实运行返回 + 进阶工程工作台入口（绝不抢占教学主心流） */}
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={2}
        sx={{ mt: 2.5, alignItems: 'stretch' }}
      >
        <Box
          sx={{
            flex: 1,
            p: 2,
            borderRadius: '14px',
            bgcolor: 'var(--wb-surface)',
            border: `1px solid ${googleTokens.outline}`
          }}
        >
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
          >
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
              <History size={15} />
              <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                {t('lesson.recentRealRuns')}
              </Typography>
            </Stack>
            <Button size="small" onClick={() => navigate('/runs')} sx={{ fontSize: 12 }}>
              {t('common.viewAll')}
            </Button>
          </Stack>

          {recentRuns.length === 0 ? (
            <Typography variant="caption" color="text.secondary">
              {t('lesson.noRecentRuns')}
            </Typography>
          ) : (
            <Stack spacing={0.5}>
              {recentRuns.map(item => (
                <ButtonBase
                  key={item.id || item.runId}
                  onClick={() => navigate(`/runs/${item.runId}`)}
                  sx={{
                    width: '100%',
                    textAlign: 'left',
                    px: 1.25,
                    py: 0.9,
                    borderRadius: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    '&:hover': { bgcolor: 'var(--wb-hover)' }
                  }}
                >
                  <Typography variant="body2" noWrap sx={{ flex: 1, fontSize: 13 }}>
                    {item.goal || t('common.unnamedTask')}
                  </Typography>
                  <Chip
                    size="small"
                    label={item.taskStatus || item.status || 'RUN'}
                    sx={{ height: 20, fontSize: 11 }}
                  />
                </ButtonBase>
              ))}
            </Stack>
          )}
        </Box>

        <Box
          sx={{
            width: { xs: '100%', md: 280 },
            p: 2,
            borderRadius: '14px',
            bgcolor: 'var(--wb-surface)',
            border: `1px solid ${googleTokens.outline}`,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 1.25
          }}
        >
          <Stack spacing={0.5}>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
              <SlidersHorizontal size={15} />
              <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                {t('lesson.advancedEntryTitle')}
              </Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {t('lesson.advancedEntryDesc')}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1}>
            {onOpenAdvancedWorkbench && (
              <Button
                size="small"
                variant={advancedWorkbenchOpen ? 'contained' : 'outlined'}
                onClick={onOpenAdvancedWorkbench}
                startIcon={<Sparkles size={14} />}
                data-testid="toggle-advanced-workbench"
                sx={{ borderRadius: '10px', flex: 1, whiteSpace: 'nowrap' }}
              >
                {advancedWorkbenchOpen ? t('lesson.hideComposer') : t('lesson.openComposer')}
              </Button>
            )}
            <Button
              size="small"
              variant="text"
              onClick={() => navigate('/studio')}
              startIcon={<Layers size={14} />}
              sx={{ borderRadius: '10px', whiteSpace: 'nowrap' }}
            >
              {t('nav.studio')}
            </Button>
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
}
