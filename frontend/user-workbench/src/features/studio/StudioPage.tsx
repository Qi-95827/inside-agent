import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import SaveOutlined from '@mui/icons-material/SaveOutlined';
import PublishOutlined from '@mui/icons-material/PublishOutlined';
import ArchiveOutlined from '@mui/icons-material/ArchiveOutlined';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import PlayArrowRounded from '@mui/icons-material/PlayArrowRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import UndoRounded from '@mui/icons-material/UndoRounded';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import { usePageChrome } from '../../layout/pageChrome';
import { useToastMessage } from '../../components/useToastMessage';
import { useModelConnections } from '../../hooks/useModelConnections';
import { privateStudioApi, studioApi } from '../../api/studio';
import type { StudioModelConnection } from '../../types/studio';
import type { BlueprintView, StudioDraft, StudioEdge, StudioNode } from '../../types/studio';
import StudioAssetLibrary from './StudioAssetLibrary';
import StudioCanvas, { type StudioDropResult } from './StudioCanvas';
import StudioInspector from './StudioInspector';
import LaunchDialog from './LaunchDialog';
import VersionListDialog from './VersionListDialog';
import {
  addHandoffEdge,
  addNode,
  edgeId,
  emptyDraft,
  findEdge,
  findNode,
  nodeFromAsset,
  normalizeDraft,
  patchEdge,
  patchNode,
  removeEdge,
  removeNode,
  removeRevisionEdge,
  scopeLabel,
  STUDIO_MAX_NODES,
  STUDIO_SCOPES,
  upsertRevisionEdge
} from './studioDraft';
import {
  collectValidationTargets,
  describeServerError,
  parseValidationIssue
} from './validationErrors';
import type { BlueprintValidationResult } from '../../types/studio';

/** 校验防抖窗口：连续编辑时只在停手后请求一次。 */
const VALIDATE_DEBOUNCE_MS = 600;

function shortDigest(value: string | null): string {
  if (!value) return '—';
  return `${value.slice(0, 12)}…`;
}

/**
 * `/studio`：左侧资产库 / 中间 React Flow 画布 / 右侧节点与连线双态检查器。
 *
 * <p>草稿唯一真相在本页：画布与检查器都只发出「意图」，由这里改写草稿并触发防抖校验。
 * 保存与发布都带服务端当前草稿摘要做条件更新；摘要过期（409）时提示刷新，绝不静默覆盖他人的编辑。
 */
export default function StudioPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const toast = useToastMessage();
  const queryClient = useQueryClient();

  const blueprintsQuery = useQuery({
    queryKey: ['studio-blueprints'],
    queryFn: () => studioApi.blueprints()
  });
  const agentsQuery = useQuery({
    queryKey: ['my-agents'],
    queryFn: () => privateStudioApi.agents()
  });
  const toolsQuery = useQuery({
    queryKey: ['my-tools'],
    queryFn: () => privateStudioApi.tools()
  });
  const connectionsQuery = useModelConnections(true);
  const connections = useMemo<StudioModelConnection[]>(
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

  const [blueprintId, setBlueprintId] = useState<string | null>(null);
  const [savedSha, setSavedSha] = useState<string | null>(null);
  const [status, setStatus] = useState('DRAFT');
  const [currentVersion, setCurrentVersion] = useState(0);
  const [draft, setDraft] = useState<StudioDraft>(() => emptyDraft());
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [validation, setValidation] = useState<BlueprintValidationResult | null>(null);
  const [validating, setValidating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const canvasShellRef = useRef<HTMLDivElement | null>(null);
  const [published, setPublished] = useState<{ version: number; graphSha256: string } | null>(null);
  const [launchOpen, setLaunchOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [keyboardLinkFrom, setKeyboardLinkFrom] = useState<string | null>(null);

  usePageChrome({
    trail: [{ label: t('nav.workspace') }, { label: t('nav.studio') }],
    status: status,
    model: null
  });

  // 防抖校验：每次草稿变化都重新计时；序号保证只接受最新一次响应。
  const requestSeq = useRef(0);
  useEffect(() => {
    // 空白草稿不请求：刚打开页面时没必要先展示一串「名称必填」。
    if (!draft.name.trim() && draft.nodes.length === 0) {
      requestSeq.current += 1;
      setValidation(null);
      setValidating(false);
      return undefined;
    }
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setValidating(true);
      studioApi
        .validate(draft, { signal: controller.signal })
        .then(result => {
          if (requestSeq.current !== seq) return;
          setValidation(result);
          setValidating(false);
        })
        .catch(error => {
          if (requestSeq.current !== seq) return;
          if ((error as { name?: string })?.name === 'AbortError') return;
          setValidation(null);
          setValidating(false);
        });
    }, VALIDATE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft]);

  const issues = useMemo(() => (validation?.errors ?? []).map(parseValidationIssue), [validation]);
  const warnings = useMemo(
    () => (validation?.warnings ?? []).map(parseValidationIssue),
    [validation]
  );
  const targets = useMemo(() => collectValidationTargets(validation?.errors ?? []), [validation]);

  // 「有未保存修改」= 本地草稿摘要与服务端已保存摘要不同；新建蓝图在填写内容后即为脏。
  const dirty = useMemo(() => {
    if (!validation?.valid) {
      return Boolean(blueprintId) || draft.nodes.length > 0 || draft.name.trim().length > 0;
    }
    return validation.draftSha256 !== savedSha;
  }, [blueprintId, draft.name, draft.nodes.length, savedSha, validation]);

  const node = useMemo(() => findNode(draft, selectedNodeKey), [draft, selectedNodeKey]);
  const edge = useMemo(() => findEdge(draft, selectedEdgeId), [draft, selectedEdgeId]);
  const agents = useMemo(() => agentsQuery.data ?? [], [agentsQuery.data]);
  const tools = useMemo(() => toolsQuery.data ?? [], [toolsQuery.data]);
  const blueprints = useMemo(() => blueprintsQuery.data ?? [], [blueprintsQuery.data]);

  const syncMeta = useCallback((view: BlueprintView) => {
    setSavedSha(view.draftSha256);
    setStatus(view.status);
    setCurrentVersion(view.currentVersion);
  }, []);

  const loadBlueprint = useCallback((view: BlueprintView) => {
    setBlueprintId(view.id);
    setSavedSha(view.draftSha256);
    setStatus(view.status);
    setCurrentVersion(view.currentVersion);
    setDraft(normalizeDraft(view.draft));
    setSelectedNodeKey(null);
    setSelectedEdgeId(null);
    setPublished(null);
    setConflict(false);
  }, []);

  const handleError = useCallback(
    (failure: unknown) => {
      const error = failure as { status?: number; message?: string } | null;
      if (error?.status === 409) {
        setConflict(true);
        toast.error(t('studio.toast.conflict'));
        return;
      }
      toast.error(describeServerError(error?.message ?? String(failure), t));
    },
    [t, toast]
  );

  const patchDraft = (patch: Partial<StudioDraft>) =>
    setDraft(previous => ({ ...previous, ...patch }));

  const selectNode = (key: string | null) => {
    setSelectedNodeKey(key);
    setSelectedEdgeId(null);
    // 选中节点后把焦点留在画布容器内，键盘用户可立即按 C 进入连线，而不会落到整页。
    if (key) canvasShellRef.current?.focus({ preventScroll: true });
  };

  /** 画布内键盘辅助：C 连线、连线态 Tab 轮换目标、方向键微调；画布外与系统组合键完全放行。 */
  const handleCanvasKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
      return;
    }
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    // Ctrl/Cmd+C 等系统组合键绝不进入连线/改图分支；Shift 仅作为方向键步长修饰。
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.toLowerCase() === 'c') {
      if (!selectedNodeKey) return;
      event.preventDefault();
      if (!keyboardLinkFrom) {
        setKeyboardLinkFrom(selectedNodeKey);
        toast.info(t('studio.keyboard.source', { node: selectedNodeKey }));
        return;
      }
      if (keyboardLinkFrom !== selectedNodeKey) handleConnect(keyboardLinkFrom, selectedNodeKey);
      setKeyboardLinkFrom(null);
      return;
    }
    if (event.key === 'Tab' && keyboardLinkFrom && draft.nodes.length > 0) {
      event.preventDefault();
      const index = draft.nodes.findIndex(item => item.key === selectedNodeKey);
      const delta = event.shiftKey ? -1 : 1;
      const next =
        draft.nodes[((index < 0 ? 0 : index) + delta + draft.nodes.length) % draft.nodes.length];
      selectNode(next.key);
      return;
    }
    if (event.key.startsWith('Arrow') && selectedNodeKey) {
      event.preventDefault();
      const node = draft.nodes.find(item => item.key === selectedNodeKey);
      if (!node) return;
      const delta = event.shiftKey ? 24 : 8;
      const dx = event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0;
      const dy = event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0;
      handleChangeNode(selectedNodeKey, {
        posX: Math.max(0, Number(node.posX ?? 0) + dx),
        posY: Math.max(0, Number(node.posY ?? 0) + dy)
      });
      return;
    }
    if (event.key === 'Escape') setKeyboardLinkFrom(null);
  };
  const selectEdge = (id: string | null) => {
    setSelectedEdgeId(id);
    setSelectedNodeKey(null);
  };

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    setConflict(false);
    try {
      // 保存前先拿一次最新摘要：既确认可保存，也让「是否有未保存修改」的判断立刻更新。
      const fresh = await studioApi.validate(draft);
      setValidation(fresh);
      if (!fresh.valid) {
        toast.error(t('studio.toast.invalid'));
        return;
      }
      if (blueprintId) {
        if (!savedSha) {
          toast.error(t('studio.toast.refreshRequired'));
          return;
        }
        const view = await studioApi.update(blueprintId, savedSha, draft);
        syncMeta(view);
        toast.success(t('studio.toast.saved'));
      } else {
        const created = await studioApi.create(draft);
        loadBlueprint(created);
        toast.success(t('studio.toast.created'));
      }
      queryClient.invalidateQueries({ queryKey: ['studio-blueprints'] });
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async () => {
    if (!blueprintId || !savedSha || busy) return;
    if (dirty) {
      toast.warning(t('studio.toast.saveFirst'));
      return;
    }
    setBusy(true);
    try {
      const version = await studioApi.publish(blueprintId, savedSha);
      setCurrentVersion(version.version);
      setPublished({ version: version.version, graphSha256: version.graphSha256 });
      toast.success(t('studio.toast.published', { version: version.version }));
      const view = await studioApi.blueprint(blueprintId);
      syncMeta(view);
      queryClient.invalidateQueries({ queryKey: ['studio-blueprints'] });
      queryClient.invalidateQueries({ queryKey: ['studio-versions', blueprintId] });
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async () => {
    if (!blueprintId || busy) return;
    setBusy(true);
    try {
      const view = await studioApi.archive(blueprintId);
      syncMeta(view);
      toast.success(t('studio.toast.archived'));
      queryClient.invalidateQueries({ queryKey: ['studio-blueprints'] });
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    if (!blueprintId || busy) return;
    setBusy(true);
    try {
      const view = await studioApi.blueprint(blueprintId);
      loadBlueprint(view);
      toast.info(t('studio.toast.refreshed'));
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    if (blueprintId) {
      await handleRefresh();
      return;
    }
    setDraft(emptyDraft());
    setSelectedNodeKey(null);
    setSelectedEdgeId(null);
    setValidation(null);
    setSavedSha(null);
    setPublished(null);
    setConflict(false);
  };

  const handleOpenBlueprint = async (id: string) => {
    if (id === blueprintId) return;
    if (dirty) {
      toast.warning(t('studio.toast.unsavedSwitch'));
      return;
    }
    setBusy(true);
    try {
      const view = await studioApi.blueprint(id);
      loadBlueprint(view);
    } catch (failure) {
      handleError(failure);
    } finally {
      setBusy(false);
    }
  };

  const handleNewBlueprint = () => {
    if (dirty) {
      toast.warning(t('studio.toast.unsavedSwitch'));
      return;
    }
    setBlueprintId(null);
    setSavedSha(null);
    setStatus('DRAFT');
    setCurrentVersion(0);
    setDraft(emptyDraft());
    setSelectedNodeKey(null);
    setSelectedEdgeId(null);
    setValidation(null);
    setPublished(null);
    setConflict(false);
  };

  const handleDropAsset = (drop: StudioDropResult) => {
    if (drop.kind === 'tool') {
      // 后端草稿节点没有工具字段：工具通过 Agent 定义绑定，不能单独成为节点。
      toast.info(t('studio.toast.toolNotNode', { name: drop.name }));
      return;
    }
    if (draft.nodes.length >= STUDIO_MAX_NODES) {
      toast.warning(t('studio.toast.nodeLimit', { max: STUDIO_MAX_NODES }));
      return;
    }
    const next = nodeFromAsset(
      {
        kind: drop.kind,
        id: drop.id,
        name: drop.name,
        version: drop.version,
        permissionRole: drop.permissionRole
      },
      drop.position,
      draft.nodes.map(item => item.key)
    );
    setDraft(previous => addNode(previous, next));
    setSelectedNodeKey(next.key);
    setSelectedEdgeId(null);
  };

  const handleConnect = (from: string, to: string) => {
    const result = addHandoffEdge(draft, from, to);
    if (!result.added) {
      toast.info(t('studio.toast.edgeSkipped'));
      return;
    }
    setDraft(result.draft);
    setSelectedEdgeId(edgeId(from, to));
    setSelectedNodeKey(null);
  };

  const handleChangeNode = (key: string, patch: Partial<StudioNode>) =>
    setDraft(previous => patchNode(previous, key, patch));
  const handleRemoveNode = (key: string) => {
    const related = draft.edges.filter(item => item.from === key || item.to === key).length;
    setDraft(previous => removeNode(previous, key));
    setSelectedNodeKey(null);
    setSelectedEdgeId(null);
    if (related > 0) toast.info(t('studio.toast.nodeRemovedWithEdges', { count: related }));
  };
  const handleChangeEdge = (id: string, patch: Partial<StudioEdge>) =>
    setDraft(previous => patchEdge(previous, id, patch));
  const handleRemoveEdge = (id: string) => {
    setDraft(previous => removeEdge(previous, id));
    setSelectedEdgeId(null);
  };

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Box
        sx={{
          px: { xs: 1.5, md: 2.25 },
          py: 1.25,
          borderBottom: `1px solid ${googleTokens.outline}`,
          bgcolor: 'var(--wb-surface)'
        }}
      >
        <Stack
          direction={{ xs: 'column', lg: 'row' }}
          spacing={1.25}
          sx={{ alignItems: { lg: 'flex-start' } }}
        >
          <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <TextField
                label={t('studio.field.name')}
                size="small"
                value={draft.name}
                onChange={event => patchDraft({ name: event.target.value })}
                sx={{ maxWidth: 320, flex: 1 }}
                slotProps={{ htmlInput: { maxLength: 120 } }}
              />
              <TextField
                select
                size="small"
                label={t('studio.field.scope')}
                value={draft.requiredScope}
                onChange={event => patchDraft({ requiredScope: event.target.value })}
                sx={{ width: 210 }}
              >
                {STUDIO_SCOPES.map(scope => (
                  <MenuItem key={scope} value={scope}>
                    {scopeLabel(scope, t)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label={t('studio.field.maxAttempts')}
                value={String(draft.maxAttempts ?? 1)}
                onChange={event => patchDraft({ maxAttempts: Number(event.target.value) })}
                sx={{ width: 132 }}
              >
                <MenuItem value="1">1</MenuItem>
                <MenuItem value="2">2</MenuItem>
              </TextField>
            </Stack>
            <TextField
              label={t('studio.field.description')}
              size="small"
              value={draft.description ?? ''}
              onChange={event => patchDraft({ description: event.target.value })}
              slotProps={{ htmlInput: { maxLength: 500 } }}
            />
            <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Chip size="small" label={t('studio.field.status', { status })} />
              <Chip size="small" label={t('studio.field.version', { version: currentVersion })} />
              <Chip
                size="small"
                label={t('studio.field.digest', { digest: shortDigest(savedSha) })}
              />
              {dirty && (
                <Chip
                  size="small"
                  label={t('studio.field.dirty')}
                  sx={{ bgcolor: googleTokens.warningBg, color: googleTokens.warningFg }}
                />
              )}
              {validating && <Chip size="small" label={t('studio.field.validating')} />}
              {validation?.valid && !dirty && (
                <Chip
                  size="small"
                  label={t('studio.field.valid')}
                  sx={{ bgcolor: googleTokens.successBg, color: googleTokens.successFg }}
                />
              )}
              {validation && !validation.valid && (
                <Chip
                  size="small"
                  label={t('studio.field.invalidCount', { count: validation.errors.length })}
                  sx={{ bgcolor: googleTokens.errorBg, color: googleTokens.errorFg }}
                />
              )}
            </Stack>
          </Stack>

          <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <Button
              variant="contained"
              startIcon={<SaveOutlined />}
              onClick={handleSave}
              loading={busy}
              disabled={busy}
            >
              {t('studio.action.save')}
            </Button>
            <Button
              variant="outlined"
              startIcon={<PublishOutlined />}
              onClick={handlePublish}
              disabled={busy || !blueprintId || dirty || Boolean(validation && !validation.valid)}
            >
              {t('studio.action.publish')}
            </Button>
            <Button
              variant="outlined"
              startIcon={<PlayArrowRounded />}
              onClick={() => setLaunchOpen(true)}
              disabled={busy || currentVersion < 1}
            >
              {t('studio.action.launch')}
            </Button>
            <Button
              startIcon={<HistoryOutlined />}
              onClick={() => setVersionsOpen(true)}
              disabled={!blueprintId}
            >
              {t('studio.action.versions')}
            </Button>
            <Button
              startIcon={<ArchiveOutlined />}
              onClick={handleArchive}
              disabled={busy || !blueprintId || status === 'ARCHIVED'}
            >
              {t('studio.action.archive')}
            </Button>
            {dirty && (
              <Button startIcon={<UndoRounded />} onClick={handleDiscard} disabled={busy}>
                {t('studio.action.discard')}
              </Button>
            )}
            {conflict && (
              <Button
                color="warning"
                startIcon={<RefreshRounded />}
                onClick={handleRefresh}
                disabled={busy}
              >
                {t('studio.action.refresh')}
              </Button>
            )}
          </Stack>
        </Stack>

        {conflict && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {t('studio.notice.conflict')}
          </Alert>
        )}
        {published && (
          <Alert severity="success" sx={{ mt: 1 }} data-testid="studio-published-banner">
            {t('studio.notice.published', {
              version: published.version,
              digest: shortDigest(published.graphSha256)
            })}
          </Alert>
        )}
        {validation && !validation.valid && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {t('studio.notice.invalid', { count: validation.errors.length })}
          </Alert>
        )}
        <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary, mt: 0.75 }}>
          {t('studio.notice.breakpointSemantics')}
        </Typography>
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <StudioAssetLibrary
          agents={agents}
          tools={tools}
          blueprints={blueprints}
          loading={agentsQuery.isLoading || toolsQuery.isLoading}
          currentBlueprintId={blueprintId}
          draft={draft}
          issues={issues}
          warnings={warnings}
          validating={validating}
          onOpenBlueprint={handleOpenBlueprint}
          onNewBlueprint={handleNewBlueprint}
          onSelectNode={selectNode}
          onSelectEdge={selectEdge}
        />

        <Box
          ref={canvasShellRef}
          tabIndex={0}
          data-testid="studio-canvas-focus"
          aria-label={t('studio.keyboard.canvasAria')}
          onKeyDown={handleCanvasKeyDown}
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            position: 'relative',
            outline: 'none'
          }}
        >
          <StudioCanvas
            draft={draft}
            selectedNodeKey={selectedNodeKey}
            selectedEdgeId={selectedEdgeId}
            invalidNodeKeys={targets.nodeKeys}
            invalidEdgeKeys={targets.edgeKeys}
            onDropAsset={handleDropAsset}
            onConnect={handleConnect}
            onSelectNode={selectNode}
            onSelectEdge={selectEdge}
            onMoveNode={(key, position) =>
              handleChangeNode(key, {
                posX: Math.round(position.x),
                posY: Math.round(position.y)
              })
            }
          />
          <Box
            data-testid="studio-keyboard-capsule"
            sx={{
              position: 'absolute',
              left: '50%',
              bottom: 14,
              transform: 'translateX(-50%)',
              px: 1.25,
              py: 0.7,
              borderRadius: 999,
              bgcolor: 'var(--wb-surface)',
              border: `1px solid ${googleTokens.outline}`,
              boxShadow: 2,
              display: 'flex',
              gap: 0.75,
              alignItems: 'center',
              pointerEvents: 'none'
            }}
          >
            <Chip size="small" label={t('studio.keyboard.title')} />
            <Typography variant="caption" color="text.secondary">
              {keyboardLinkFrom
                ? t('studio.keyboard.source', { node: keyboardLinkFrom })
                : t('studio.keyboard.hint')}
            </Typography>
          </Box>
        </Box>

        {(node || edge) && (
          <StudioInspector
            draft={draft}
            node={node}
            edge={edge}
            agents={agents}
            connections={connections}
            onChangeNode={handleChangeNode}
            onRemoveNode={handleRemoveNode}
            onChangeEdge={handleChangeEdge}
            onRemoveEdge={handleRemoveEdge}
            onUpsertRevisionEdge={(reviewer, target, maxRevisions) =>
              setDraft(previous => upsertRevisionEdge(previous, reviewer, target, maxRevisions))
            }
            onRemoveRevisionEdge={reviewer =>
              setDraft(previous => removeRevisionEdge(previous, reviewer))
            }
          />
        )}
      </Box>

      <Divider />
      <LaunchDialog
        open={launchOpen}
        blueprintId={blueprintId}
        blueprintName={draft.name}
        version={currentVersion >= 1 ? currentVersion : null}
        requiredScope={String(draft.requiredScope)}
        defaultGoal={draft.description || draft.name}
        onClose={() => setLaunchOpen(false)}
        onLaunched={runId => navigate(`/runs/${runId}`)}
      />

      <VersionListDialog
        open={versionsOpen}
        blueprintId={blueprintId}
        onClose={() => setVersionsOpen(false)}
      />
    </Box>
  );
}
