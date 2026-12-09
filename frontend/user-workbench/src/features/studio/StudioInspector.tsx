import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Divider,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import DeleteOutlineRounded from '@mui/icons-material/DeleteOutlineRounded';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import type {
  PrivateAgentView,
  StudioDraft,
  StudioEdge,
  StudioModelConnection,
  StudioNode,
  StudioRevisionEdge
} from '../../types/studio';
import {
  canAddRevisionEdge,
  edgeId,
  findRevisionEdge,
  linesToValues,
  STUDIO_MAX_REVISIONS,
  STUDIO_SEMANTIC_ROLES,
  valuesToLines
} from './studioDraft';

/** 模型覆盖的下拉值：`inherit` 表示不覆盖，`user:<id>` 表示指定连接。 */
export function modelOverrideValue(node: StudioNode | null): string {
  const override = node?.modelOverride ?? null;
  if (!override) return 'inherit';
  if (override.mode === 'user' && override.connectionId) return `user:${override.connectionId}`;
  return override.mode || 'inherit';
}

/** 下拉值 → 线上形状；`inherit` 归一为 `null`，与服务端「字段为空表示不覆盖」一致。 */
export function modelOverrideFromValue(
  value: string
): { mode: string; connectionId: string | null } | null {
  if (value === 'inherit') return null;
  if (value.startsWith('user:')) {
    const connectionId = value.slice(5);
    return { mode: 'user', connectionId: connectionId || null };
  }
  return { mode: value, connectionId: null };
}

function numberOrNull(text: string): number | null {
  const value = Number(text);
  if (!Number.isFinite(value) || text.trim() === '') return null;
  return Math.round(value);
}

/** 右侧双态检查器的输入。 */
export interface StudioInspectorProps {
  draft: StudioDraft;
  node: StudioNode | null;
  edge: StudioEdge | null;
  agents: PrivateAgentView[];
  connections: StudioModelConnection[];
  onChangeNode: (key: string, patch: Partial<StudioNode>) => void;
  onRemoveNode: (key: string) => void;
  onChangeEdge: (id: string, patch: Partial<StudioEdge>) => void;
  onRemoveEdge: (id: string) => void;
  onUpsertRevisionEdge: (reviewer: string, target: string, maxRevisions: number) => void;
  onRemoveRevisionEdge: (reviewer: string) => void;
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Typography
      sx={{
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: '0.04em',
        color: googleTokens.textSecondary,
        textTransform: 'uppercase'
      }}
    >
      {children}
    </Typography>
  );
}

/** 边契约编辑器：两块都空时归一为 `null`，避免把空契约写进快照。 */
function EdgeContractFields({
  edge,
  onChange
}: {
  edge: StudioEdge;
  onChange: (patch: Partial<StudioEdge>) => void;
}) {
  const { t } = useI18n();
  const contract = edge.handoffContract;
  const artifacts = contract?.expectedArtifacts ?? [];
  const hint = contract?.summaryHint ?? '';
  const apply = (nextArtifacts: string[], nextHint: string) => {
    const empty = nextArtifacts.length === 0 && !nextHint.trim();
    onChange({
      handoffContract: empty
        ? null
        : { expectedArtifacts: nextArtifacts, summaryHint: nextHint || null }
    });
  };
  return (
    <Stack spacing={1.25}>
      <TextField
        label={t('studio.inspector.expectedArtifacts')}
        size="small"
        multiline
        minRows={2}
        value={valuesToLines(artifacts)}
        onChange={event => apply(linesToValues(event.target.value), hint)}
        helperText={t('studio.inspector.expectedArtifactsHint')}
      />
      <TextField
        label={t('studio.inspector.summaryHint')}
        size="small"
        value={hint}
        onChange={event => apply(artifacts, event.target.value)}
        helperText={t('studio.inspector.summaryHintText')}
      />
    </Stack>
  );
}

function RevisionEdgeEditor({
  draft,
  reviewer,
  target,
  edge,
  onUpsert,
  onRemove
}: {
  draft: StudioDraft;
  reviewer: string;
  target: string;
  edge: StudioRevisionEdge | null;
  onUpsert: (reviewer: string, target: string, maxRevisions: number) => void;
  onRemove: (reviewer: string) => void;
}) {
  const { t } = useI18n();
  const allowed = canAddRevisionEdge(draft, reviewer, target);
  if (!allowed && !edge) {
    return (
      <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary }}>
        {t('studio.inspector.revisionUnavailable')}
      </Typography>
    );
  }
  return (
    <Stack spacing={1}>
      {edge ? (
        <>
          <TextField
            label={t('studio.inspector.maxRevisions')}
            size="small"
            type="number"
            value={edge.maxRevisions}
            onChange={event =>
              onUpsert(
                edge.reviewer,
                edge.target,
                Math.min(STUDIO_MAX_REVISIONS, Math.max(1, numberOrNull(event.target.value) ?? 1))
              )
            }
            helperText={t('studio.inspector.maxRevisionsHint', { max: STUDIO_MAX_REVISIONS })}
          />
          <Button
            size="small"
            color="inherit"
            startIcon={<DeleteOutlineRounded />}
            onClick={() => onRemove(edge.reviewer)}
          >
            {t('studio.inspector.removeRevisionEdge')}
          </Button>
        </>
      ) : (
        <Button size="small" variant="outlined" onClick={() => onUpsert(reviewer, target, 1)}>
          {t('studio.inspector.addRevisionEdge')}
        </Button>
      )}
    </Stack>
  );
}

/**
 * 右侧检查器：节点态与连线态。
 *
 * <p>所有编辑都通过回调上抛给页面，检查器自身不持有草稿副本——否则画布与检查器会出现两份真相。
 * 断点语义在这里如实标注：边断点在服务端会归一为接收节点的 `breakpointBefore`。
 */
export default function StudioInspector({
  draft,
  node,
  edge,
  agents,
  connections,
  onChangeNode,
  onRemoveNode,
  onChangeEdge,
  onRemoveEdge,
  onUpsertRevisionEdge,
  onRemoveRevisionEdge
}: StudioInspectorProps) {
  const { t } = useI18n();

  if (!node && !edge) {
    return (
      <Box
        sx={{
          width: 344,
          flexShrink: 0,
          height: '100%',
          borderLeft: `1px solid ${googleTokens.outline}`,
          bgcolor: 'var(--wb-surface)',
          p: 2
        }}
      >
        <SectionLabel>{t('studio.inspector.title')}</SectionLabel>
        <Typography sx={{ fontSize: 12.5, color: googleTokens.textSecondary, mt: 1 }}>
          {t('studio.inspector.empty')}
        </Typography>
      </Box>
    );
  }

  if (edge) {
    const id = edgeId(edge.from, edge.to);
    const revisionEdge = findRevisionEdge(draft, edge.from, edge.to);
    return (
      <Box
        sx={{
          width: 344,
          flexShrink: 0,
          height: '100%',
          overflowY: 'auto',
          borderLeft: `1px solid ${googleTokens.outline}`,
          bgcolor: 'var(--wb-surface)',
          p: 2
        }}
      >
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 1.25 }}>
          <SectionLabel>{t('studio.inspector.edgeTitle')}</SectionLabel>
          <Box sx={{ flex: 1 }} />
          <Button size="small" color="inherit" onClick={() => onRemoveEdge(id)}>
            {t('studio.inspector.removeEdge')}
          </Button>
        </Stack>

        <Stack spacing={0.4} sx={{ mb: 1.5 }}>
          <Typography sx={{ fontSize: 12.5, fontFamily: googleTokens.mono }}>
            {edge.from} → {edge.to}
          </Typography>
          <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary }}>
            {t('studio.inspector.edgeDirectionHint')}
          </Typography>
        </Stack>

        <Divider sx={{ mb: 1.5 }} />
        <SectionLabel>{t('studio.inspector.contract')}</SectionLabel>
        <Box sx={{ mt: 1 }}>
          <EdgeContractFields edge={edge} onChange={patch => onChangeEdge(id, patch)} />
        </Box>

        <Divider sx={{ my: 1.5 }} />
        <SectionLabel>{t('studio.inspector.breakpoint')}</SectionLabel>
        <FormControlLabel
          sx={{ mt: 0.5 }}
          control={
            <Checkbox
              size="small"
              checked={edge.breakpointOnHandoff}
              onChange={event => onChangeEdge(id, { breakpointOnHandoff: event.target.checked })}
            />
          }
          label={
            <Typography sx={{ fontSize: 12.5 }}>
              {t('studio.inspector.breakpointOnHandoff')}
            </Typography>
          }
        />
        <Alert severity="info" sx={{ mt: 0.5 }}>
          {t('studio.inspector.breakpointNormalized')}
        </Alert>

        <Divider sx={{ my: 1.5 }} />
        <SectionLabel>{t('studio.inspector.revision')}</SectionLabel>
        <Box sx={{ mt: 1 }}>
          <RevisionEdgeEditor
            draft={draft}
            reviewer={edge.from}
            target={edge.to}
            edge={revisionEdge}
            onUpsert={onUpsertRevisionEdge}
            onRemove={onRemoveRevisionEdge}
          />
        </Box>
      </Box>
    );
  }

  const current = node as StudioNode;
  const budget = current.budget;
  const boundAgent =
    current.agentKind === 'private'
      ? (agents.find(agent => agent.id === current.definitionId) ?? null)
      : null;
  const overrideValue = modelOverrideValue(current);
  // 历史从内置模式（mock/deepseek）保存的覆盖只做只读提示；选择器本身只保留「继承」与自有连接。
  const legacyOverride =
    current.modelOverride && current.modelOverride.mode !== 'user'
      ? current.modelOverride.mode
      : null;

  return (
    <Box
      sx={{
        width: 344,
        flexShrink: 0,
        height: '100%',
        overflowY: 'auto',
        borderLeft: `1px solid ${googleTokens.outline}`,
        bgcolor: 'var(--wb-surface)',
        p: 2
      }}
    >
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 1.25 }}>
        <SectionLabel>{t('studio.inspector.nodeTitle')}</SectionLabel>
        <Box sx={{ flex: 1 }} />
        <Button size="small" color="inherit" onClick={() => onRemoveNode(current.key)}>
          {t('studio.inspector.removeNode')}
        </Button>
      </Stack>

      <Stack spacing={1.25}>
        <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Chip
            size="small"
            label={`${current.key}`}
            sx={{ fontFamily: googleTokens.mono, fontSize: 10.5 }}
          />
          <Chip size="small" label={current.agentKind} />
          <Chip
            size="small"
            label={t(`studio.role.${String(current.semanticRole).toUpperCase()}`)}
          />
        </Stack>

        <TextField
          label={t('studio.inspector.label')}
          size="small"
          value={current.label}
          onChange={event => onChangeNode(current.key, { label: event.target.value })}
          slotProps={{ htmlInput: { maxLength: 120 } }}
        />

        <TextField
          select
          size="small"
          label={t('studio.inspector.semanticRole')}
          value={String(current.semanticRole).toUpperCase()}
          onChange={event => onChangeNode(current.key, { semanticRole: event.target.value })}
          helperText={t('studio.inspector.semanticRoleHint')}
        >
          {STUDIO_SEMANTIC_ROLES.map(role => (
            <MenuItem key={role} value={role}>
              {t(`studio.role.${role}`)}
            </MenuItem>
          ))}
        </TextField>

        <Box>
          <SectionLabel>{t('studio.inspector.binding')}</SectionLabel>
          <Typography sx={{ fontSize: 12.5, mt: 0.4 }}>
            {current.agentKind === 'private'
              ? `${boundAgent?.name ?? current.definitionId ?? '—'} · ${
                  current.definitionVersion != null
                    ? t('studio.asset.versionTag', { version: current.definitionVersion })
                    : t('studio.inspector.versionMissing')
                }`
              : t(`studio.asset.role.${String(current.agentKind)}`)}
          </Typography>
          <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary }}>
            {t('studio.inspector.bindingHint')}
          </Typography>
        </Box>

        <TextField
          label={t('studio.inspector.readPatterns')}
          size="small"
          multiline
          minRows={2}
          value={valuesToLines(current.readPatterns)}
          onChange={event =>
            onChangeNode(current.key, { readPatterns: linesToValues(event.target.value) })
          }
          helperText={t('studio.inspector.patternsHint')}
        />
        <TextField
          label={t('studio.inspector.writePatterns')}
          size="small"
          multiline
          minRows={2}
          value={valuesToLines(current.writePatterns)}
          onChange={event =>
            onChangeNode(current.key, { writePatterns: linesToValues(event.target.value) })
          }
          helperText={t('studio.inspector.writeHint')}
        />
        <TextField
          label={t('studio.inspector.outputs')}
          size="small"
          multiline
          minRows={2}
          value={valuesToLines(current.outputs)}
          onChange={event =>
            onChangeNode(current.key, { outputs: linesToValues(event.target.value) })
          }
          helperText={t('studio.inspector.outputsHint')}
        />

        <Divider />
        <SectionLabel>{t('studio.inspector.budget')}</SectionLabel>
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={Boolean(budget)}
              onChange={event =>
                onChangeNode(current.key, {
                  budget: event.target.checked ? { maxModelCalls: null, maxToolCalls: null } : null
                })
              }
            />
          }
          label={
            <Typography sx={{ fontSize: 12.5 }}>{t('studio.inspector.budgetCustom')}</Typography>
          }
        />
        {budget && (
          <Stack direction="row" spacing={1}>
            <TextField
              label={t('studio.inspector.maxModelCalls')}
              size="small"
              type="number"
              value={budget.maxModelCalls ?? ''}
              onChange={event =>
                onChangeNode(current.key, {
                  budget: { ...budget, maxModelCalls: numberOrNull(event.target.value) }
                })
              }
              sx={{ flex: 1 }}
            />
            <TextField
              label={t('studio.inspector.maxToolCalls')}
              size="small"
              type="number"
              value={budget.maxToolCalls ?? ''}
              onChange={event =>
                onChangeNode(current.key, {
                  budget: { ...budget, maxToolCalls: numberOrNull(event.target.value) }
                })
              }
              sx={{ flex: 1 }}
            />
          </Stack>
        )}

        <Divider />
        <SectionLabel>{t('studio.inspector.modelOverride')}</SectionLabel>
        <TextField
          select
          size="small"
          value={legacyOverride ? 'inherit' : overrideValue}
          onChange={event =>
            onChangeNode(current.key, {
              modelOverride: modelOverrideFromValue(event.target.value)
            })
          }
          helperText={t('studio.inspector.modelOverrideHint')}
        >
          <MenuItem value="inherit">{t('studio.inspector.modelInherit')}</MenuItem>
          {connections.map(connection => (
            <MenuItem key={connection.id} value={`user:${connection.id}`}>
              {connection.displayName || connection.modelName || connection.id}
            </MenuItem>
          ))}
        </TextField>
        {legacyOverride && (
          <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary }}>
            {t('studio.inspector.modelLegacyOverride', { mode: legacyOverride })}
          </Typography>
        )}

        <Divider />
        <SectionLabel>{t('studio.inspector.breakpoint')}</SectionLabel>
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={current.breakpointBefore}
              onChange={event =>
                onChangeNode(current.key, { breakpointBefore: event.target.checked })
              }
            />
          }
          label={
            <Typography sx={{ fontSize: 12.5 }}>
              {t('studio.inspector.breakpointBefore')}
            </Typography>
          }
        />
        <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary }}>
          {t('studio.inspector.breakpointHint')}
        </Typography>
      </Stack>
    </Box>
  );
}
