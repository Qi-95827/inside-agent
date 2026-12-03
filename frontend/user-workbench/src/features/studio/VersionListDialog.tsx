import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Stack,
  Typography
} from '@mui/material';
import { WorkbenchDialog } from '../../components/typedWorkbenchDialog';
import { useI18n } from '../../i18n/I18nProvider';
import { useQuery } from '@tanstack/react-query';
import { studioApi } from '../../api/studio';
import { dateTime } from '../../utils/format';
import { googleTokens } from '../../theme/googleTheme';
import { scopeLabel } from './studioDraft';
import type { BlueprintVersionView, StudioDraft, StudioNode } from '../../types/studio';

/** 版本列表对话框的输入。 */
export interface VersionListDialogProps {
  open: boolean;
  blueprintId: string | null;
  onClose: () => void;
}

interface SnapshotBudgetProps {
  node: StudioNode;
}

/** 单个节点的只读预算：`null` 表示继承默认上限，绝不能显示成 0。 */
function NodeBudget({ node }: SnapshotBudgetProps) {
  const { t } = useI18n();
  const model = node.budget?.maxModelCalls;
  const tool = node.budget?.maxToolCalls;
  const format = (value: number | null | undefined) =>
    value === null || value === undefined ? t('studio.versions.budgetInherit') : String(value);

  return (
    <Stack direction="row" spacing={1.25} sx={{ flexWrap: 'wrap' }}>
      <Typography variant="caption" color="text.secondary">
        {t('studio.versions.budgetModel')}：{format(model)}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {t('studio.versions.budgetTool')}：{format(tool)}
      </Typography>
    </Stack>
  );
}

interface SnapshotProps {
  snapshot: StudioDraft;
  version: BlueprintVersionView;
  reloading: boolean;
  onReload: () => void;
}

/**
 * 已发布版本的整图只读快照。
 *
 * <p>严格按后端真实 `BlueprintVersionView` / `StudioDraft` 字段展示：整图尝试上限是
 * `snapshot.maxAttempts`（回退 `version.maxAttempts`），逐节点预算在 `node.budget` 上，
 * 不存在 `snapshot.budgets` 这种聚合字段。
 */
function VersionSnapshot({ snapshot, version, reloading, onReload }: SnapshotProps) {
  const { t } = useI18n();
  const attempts = snapshot.maxAttempts ?? version.maxAttempts;
  const nodes = snapshot.nodes ?? [];
  const edges = snapshot.edges ?? [];
  const revisionEdges = snapshot.revisionEdges ?? [];

  return (
    <Stack spacing={1} sx={{ mt: 1 }}>
      <Divider />
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="caption" sx={{ fontWeight: 600 }}>
          {t('studio.versions.snapshotOverview')}
        </Typography>
        <Chip
          size="small"
          variant="outlined"
          label={t('studio.versions.requiredScope', {
            scope: scopeLabel(String(snapshot.requiredScope ?? version.requiredScope), t)
          })}
        />
        <Chip
          size="small"
          variant="outlined"
          label={t('studio.versions.maxAttempts', {
            count:
              attempts === null || attempts === undefined
                ? t('studio.versions.inheritDefault')
                : attempts
          })}
        />
        <Button size="small" onClick={onReload} disabled={reloading}>
          {reloading ? <CircularProgress size={12} sx={{ mr: 0.75 }} /> : null}
          {t('studio.versions.refetch')}
        </Button>
      </Stack>

      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ fontFamily: googleTokens.mono, wordBreak: 'break-all' }}
      >
        {t('studio.versions.digest', { digest: version.graphSha256 })}
      </Typography>

      <Typography variant="caption" sx={{ fontWeight: 600 }}>
        {t('studio.versions.snapshotNodes', { count: nodes.length })}
      </Typography>
      {nodes.map(node => (
        <Box
          key={node.key}
          sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '8px', p: 1 }}
        >
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="caption" sx={{ fontWeight: 600 }}>
              {node.label || node.key}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {node.key}
            </Typography>
            <Chip size="small" variant="outlined" label={node.semanticRole} />
            <Chip size="small" variant="outlined" label={node.agentKind} />
            {node.breakpointBefore && (
              <Chip size="small" color="warning" label={t('studio.versions.nodeBreakpoint')} />
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
            {t('studio.versions.nodeScope', {
              read: node.readPatterns?.length ?? 0,
              write: node.writePatterns?.length ?? 0
            })}
          </Typography>
          <NodeBudget node={node} />
        </Box>
      ))}

      <Typography variant="caption" sx={{ fontWeight: 600 }}>
        {t('studio.versions.snapshotEdges', { count: edges.length })}
      </Typography>
      {edges.map(edge => (
        <Typography
          key={`${edge.from}->${edge.to}`}
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', fontFamily: googleTokens.mono }}
        >
          {edge.from} → {edge.to}
          {edge.handoffContract ? ` · ${t('studio.versions.handoffContract')}` : ''}
        </Typography>
      ))}

      {revisionEdges.length > 0 && (
        <>
          <Typography variant="caption" sx={{ fontWeight: 600 }}>
            {t('studio.versions.snapshotRevisionEdges', { count: revisionEdges.length })}
          </Typography>
          {revisionEdges.map(edge => (
            <Typography
              key={`${edge.reviewer}->${edge.target}`}
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', fontFamily: googleTokens.mono }}
            >
              {t('studio.versions.revisionEdge', {
                reviewer: edge.reviewer,
                target: edge.target,
                count: edge.maxRevisions
              })}
            </Typography>
          ))}
        </>
      )}
    </Stack>
  );
}

function snapshotCacheKey(blueprintId: string | null, version: number): string {
  return `${blueprintId ?? ''}:${version}`;
}

/**
 * 已发布版本列表。
 *
 * <p>版本是发布时的只读快照：列表行已自带完整 `snapshot`，因此「查看快照」默认零额外请求秒开；
 * 只有在旧响应缺省快照或用户主动「重新拉取」时才调用 `studioApi.version`。
 * 缓存与请求状态均按 `blueprintId + version` 隔离，切换蓝图时重置展开项并丢弃迟到响应。
 * 纯只读展示，绝不修改 `StudioPage` 草稿状态。
 */
export default function VersionListDialog({ open, blueprintId, onClose }: VersionListDialogProps) {
  const { t, locale } = useI18n();
  const [expandedVersion, setExpandedVersion] = useState<number | null>(null);
  // 按 `${blueprintId}:${version}` 隔离按需拉取的整图快照；列表行自带的 snapshot 直接就地使用。
  const [fetchedSnapshots, setFetchedSnapshots] = useState<Record<string, StudioDraft>>({});
  const [fetchingKey, setFetchingKey] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<{ key: string; message: string } | null>(null);
  const activeBlueprintRef = useRef<string | null>(blueprintId);
  const requestSeqRef = useRef(0);
  const latestKeySeqRef = useRef<Record<string, number>>({});
  activeBlueprintRef.current = blueprintId;

  useEffect(() => {
    // 切换蓝图或重新开关弹窗时重置展开行与错误态，同时作废上一蓝图仍在途的快照请求。
    requestSeqRef.current += 1;
    setExpandedVersion(null);
    setFetchingKey(null);
    setFetchError(null);
  }, [blueprintId, open]);

  const versionsQuery = useQuery({
    queryKey: ['studio-versions', blueprintId],
    queryFn: () => studioApi.versions(blueprintId as string),
    enabled: open && Boolean(blueprintId)
  });
  const versions = versionsQuery.data ?? [];

  const loadVersion = async (version: BlueprintVersionView) => {
    const targetBlueprintId = blueprintId;
    if (!targetBlueprintId) return;
    const key = snapshotCacheKey(targetBlueprintId, version.version);
    const seq = ++requestSeqRef.current;
    latestKeySeqRef.current[key] = seq;
    setFetchError(null);
    setFetchingKey(key);
    try {
      const fresh = await studioApi.version(targetBlueprintId, version.version);
      if (activeBlueprintRef.current !== targetBlueprintId) return;
      const loaded = (fresh?.snapshot as StudioDraft | undefined) ?? null;
      if (!loaded) {
        if (requestSeqRef.current === seq) {
          setFetchError({ key, message: t('studio.versions.snapshotMissing') });
        }
        return;
      }
      if (latestKeySeqRef.current[key] === seq) {
        setFetchedSnapshots(previous => ({ ...previous, [key]: loaded }));
      }
      // 仅当本次请求仍是用户最新意图（未被收起、切换版本、切蓝图或关弹窗作废）时才自动展开。
      if (requestSeqRef.current === seq) {
        setExpandedVersion(version.version);
      }
    } catch (error) {
      if (requestSeqRef.current !== seq || activeBlueprintRef.current !== targetBlueprintId) return;
      setFetchError({ key, message: (error as Error).message });
    } finally {
      if (requestSeqRef.current === seq && activeBlueprintRef.current === targetBlueprintId) {
        setFetchingKey(null);
      }
    }
  };

  const toggleSnapshot = (version: BlueprintVersionView) => {
    if (expandedVersion === version.version) {
      // 用户主动收起：作废当前在途请求的自动展开意图，防止迟到响应把刚收起的行重新弹开。
      requestSeqRef.current += 1;
      setFetchingKey(null);
      setExpandedVersion(null);
      return;
    }
    const key = snapshotCacheKey(blueprintId, version.version);
    const loaded = fetchedSnapshots[key] ?? (version.snapshot as StudioDraft | undefined);
    if (loaded) {
      requestSeqRef.current += 1;
      setFetchingKey(null);
      setExpandedVersion(version.version);
      return;
    }
    void loadVersion(version);
  };

  return (
    <WorkbenchDialog
      open={open}
      onCancel={onClose}
      width={720}
      title={t('studio.versions.title')}
      subtitle={t('studio.versions.subtitle')}
      footer={
        <Box sx={{ px: 2.5, pb: 2, pt: 0.5, display: 'flex', justifyContent: 'flex-end' }}>
          <Button onClick={onClose}>{t('studio.versions.close')}</Button>
        </Box>
      }
    >
      <Stack spacing={1} sx={{ pt: 0.5 }}>
        {versionsQuery.error && (
          <Alert severity="error">{(versionsQuery.error as Error).message}</Alert>
        )}
        {!versionsQuery.isLoading && versions.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {t('studio.versions.empty')}
          </Typography>
        )}
        {versions.map(version => {
          const key = snapshotCacheKey(blueprintId, version.version);
          const expanded = expandedVersion === version.version;
          const snapshot =
            fetchedSnapshots[key] ?? (version.snapshot as StudioDraft | undefined) ?? null;
          return (
            <Box
              key={key}
              sx={{
                border: `1px solid ${googleTokens.outline}`,
                borderRadius: 3,
                px: 1.5,
                py: 1.1
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip size="small" label={`v${version.version}`} />
                <Typography sx={{ fontSize: 12.5, flex: 1 }}>
                  {dateTime(version.createdAt, locale)}
                </Typography>
                <Button size="small" onClick={() => toggleSnapshot(version)}>
                  {expanded ? t('studio.versions.hideSnapshot') : t('studio.versions.viewSnapshot')}
                </Button>
              </Stack>
              <Typography
                sx={{
                  fontSize: 11,
                  color: googleTokens.textSecondary,
                  fontFamily: googleTokens.mono,
                  mt: 0.5
                }}
              >
                {t('studio.versions.meta', {
                  scope: scopeLabel(String(version.requiredScope), t),
                  attempts: version.maxAttempts
                })}
              </Typography>
              <Typography
                sx={{
                  fontSize: 11,
                  color: googleTokens.textSecondary,
                  fontFamily: googleTokens.mono,
                  wordBreak: 'break-all'
                }}
              >
                {t('studio.versions.digest', { digest: version.graphSha256 })}
              </Typography>

              {fetchError && fetchError.key === key && (
                <Alert severity="error" sx={{ mt: 1 }}>
                  {fetchError.message}
                </Alert>
              )}

              {expanded && snapshot && (
                <VersionSnapshot
                  snapshot={snapshot}
                  version={version}
                  reloading={fetchingKey === key}
                  onReload={() => void loadVersion(version)}
                />
              )}
            </Box>
          );
        })}
      </Stack>
    </WorkbenchDialog>
  );
}
