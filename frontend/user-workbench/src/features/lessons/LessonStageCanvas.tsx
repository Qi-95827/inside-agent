import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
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
import { ConnectModelStage } from './stage/ConnectModelStage';
import { LessonPreviewStage } from './stage/LessonPreviewStage';
import { StageSecondaryCards } from './stage/StageSecondaryCards';
import {
  FALLBACK_CLOUD_PRESETS,
  makeIdempotencyKey,
  type ModelConnectionItem,
  type ModelConnectionsListResult,
  type ProviderPreset,
  type RecentRunItem
} from './stage/types';

interface Props {
  recentRuns?: RecentRunItem[];
  onOpenAdvancedWorkbench?: () => void;
  advancedWorkbenchOpen?: boolean;
}

/**
 * InsideAgent 2.0/2.2 居中学习画布舞台（F01 连接引导 / F02 首课预览与启动 / 免 Key 确定性内核体验）。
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

  const [providerType, setProviderType] = useState('DEEPSEEK');
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1');
  const [modelName, setModelName] = useState('deepseek-chat');
  const [apiKey, setApiKey] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState('');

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
      if (preset.models?.length) setModelName(preset.models[0]);
    }
  };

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
      if (created?.id) setConnectionId(created.id);
      setStageMode('preview');
    } catch (err) {
      if (epochAtStart !== sessionEpochRef.current) return;
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      if (epochAtStart === sessionEpochRef.current) setSaveBusy(false);
    }
  };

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
          { templateId: tplId, connectionId: connId, locale, maxRounds: rounds },
          { signal: ctrl.signal }
        );
        if (epoch !== previewEpochRef.current) return;
        setPreview(res);
      } catch (err) {
        if (ctrl.signal.aborted || epoch !== previewEpochRef.current) return;
        setPreview(null);
        setPreviewError(err instanceof Error ? err.message : String(err));
      } finally {
        if (epoch === previewEpochRef.current) setPreviewLoading(false);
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
      setTestNotice({ kind: ok ? 'success' : 'error', text: `${detail}${latency}` });
    } catch (err) {
      if (epochAtStart !== sessionEpochRef.current) return;
      setTestNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      if (epochAtStart === sessionEpochRef.current) setTestBusy(false);
    }
  };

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
      if (epochAtStart === sessionEpochRef.current) setLaunching(false);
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
      sx={{ maxWidth: 820, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 2.5, md: 3.5 } }}
    >
      <Box
        sx={{
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          borderRadius: '16px',
          p: { xs: 2.5, sm: 3.5 },
          boxShadow: 'var(--wb-shadow-sm)'
        }}
      >
        <Stack
          direction="row"
          sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}
        >
          <Typography variant="caption" sx={{ color: 'var(--ia-accent-main)', fontWeight: 600 }}>
            {templateId === 'shipping-v1'
              ? t('lesson.breadcrumbShipping')
              : t('lesson.breadcrumbActivities')}
          </Typography>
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

        {stageMode === 'connect' ? (
          <ConnectModelStage
            connectKind={connectKind}
            providerType={providerType}
            baseUrl={baseUrl}
            modelName={modelName}
            apiKey={apiKey}
            displayName={displayName}
            cloudPresets={cloudPresets}
            hasConnections={connections.length > 0}
            saveBusy={saveBusy}
            saveError={saveError}
            onChangeKind={handleConnectKindChange}
            onChangeProvider={handleProviderChange}
            onChangeBaseUrl={setBaseUrl}
            onChangeModelName={setModelName}
            onChangeApiKey={setApiKey}
            onChangeDisplayName={setDisplayName}
            onBackToPreview={() => setStageMode('preview')}
            onNavigateDocs={() => navigate('/docs')}
            onSaveConnection={() => void handleSaveConnection()}
            onTryBuiltinDemo={handleTryBuiltinDemo}
          />
        ) : (
          <LessonPreviewStage
            templateId={templateId}
            selectedTemplate={selectedTemplate}
            connections={connections}
            connectionId={connectionId}
            selectedConnection={selectedConnection}
            preview={preview}
            previewLoading={previewLoading}
            previewError={previewError}
            isBuiltinDemo={isBuiltinDemo}
            isLocalEndpoint={isLocalEndpoint}
            testBusy={testBusy}
            testNotice={testNotice}
            maxRoundsOverride={maxRoundsOverride}
            starterExpanded={starterExpanded}
            launching={launching}
            launchState={launchState}
            launchError={launchError}
            onChangeTemplate={next => {
              setTemplateId(next);
              setMaxRoundsOverride(null);
              setLaunchError('');
            }}
            onChangeConnection={nextId => {
              setTestNotice(null);
              setConnectionId(nextId);
            }}
            onTestConnection={() => void handleTestConnection()}
            onCloseTestNotice={() => setTestNotice(null)}
            onRetryPreview={() => void fetchPreview(templateId, connectionId, maxRoundsOverride)}
            onChangeMaxRounds={setMaxRoundsOverride}
            onToggleStarter={() => setStarterExpanded(v => !v)}
            onBackToConnect={() => setStageMode('connect')}
            onLaunch={() => void handleLaunch()}
          />
        )}
      </Box>

      <StageSecondaryCards
        recentRuns={recentRuns}
        advancedWorkbenchOpen={advancedWorkbenchOpen}
        onOpenAdvancedWorkbench={onOpenAdvancedWorkbench}
        onNavigate={navigate}
      />
    </Box>
  );
}
