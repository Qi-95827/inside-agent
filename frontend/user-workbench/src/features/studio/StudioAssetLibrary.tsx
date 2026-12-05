import { Box, Button, Chip, Divider, Stack, Typography } from '@mui/material';
import AddRounded from '@mui/icons-material/AddRounded';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import SmartToyOutlined from '@mui/icons-material/SmartToyOutlined';
import ErrorOutlineRounded from '@mui/icons-material/ErrorOutlineRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import type {
  BlueprintView,
  PrivateAgentView,
  PrivateToolView,
  StudioDraft
} from '../../types/studio';
import { STUDIO_ASSET_MIME } from './StudioCanvas';
import { STUDIO_BUILTIN_ROLES, type StudioAgentAsset } from './studioDraft';
import { describeIssue, type StudioValidationIssue } from './validationErrors';

/** 左侧资产库的输入。 */
export interface StudioAssetLibraryProps {
  agents: PrivateAgentView[];
  tools: PrivateToolView[];
  blueprints: BlueprintView[];
  loading: boolean;
  currentBlueprintId: string | null;
  draft: StudioDraft;
  issues: StudioValidationIssue[];
  warnings: StudioValidationIssue[];
  validating: boolean;
  onOpenBlueprint: (id: string) => void;
  onNewBlueprint: () => void;
  onSelectNode: (key: string) => void;
  onSelectEdge: (id: string) => void;
}

function SectionHeading({ title, hint }: { title: string; hint?: string }) {
  return (
    <Box sx={{ mb: 0.75 }}>
      <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: googleTokens.text }}>
        {title}
      </Typography>
      {hint && (
        <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary, lineHeight: 1.5 }}>
          {hint}
        </Typography>
      )}
    </Box>
  );
}

/** 可拖拽卡片：拖拽载荷只有一个 JSON 字段，画布按 `kind` 分辨能否落成节点。 */
function DragCard({
  payload,
  disabled,
  title,
  subtitle,
  chips,
  testId
}: {
  payload: Record<string, unknown>;
  disabled?: boolean;
  title: string;
  subtitle: string;
  chips: string[];
  testId?: string;
}) {
  const { t } = useI18n();
  return (
    <Box
      draggable={!disabled}
      data-testid={testId}
      title={disabled ? t('studio.asset.notDraggable') : t('studio.asset.dragHint')}
      onDragStart={event => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(STUDIO_ASSET_MIME, JSON.stringify(payload));
        event.dataTransfer.effectAllowed = 'move';
      }}
      sx={{
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: 3,
        px: 1.2,
        py: 0.9,
        mb: 0.75,
        cursor: disabled ? 'not-allowed' : 'grab',
        opacity: disabled ? 0.6 : 1,
        '&:hover': { borderColor: disabled ? googleTokens.outline : googleTokens.primary }
      }}
    >
      <Typography noWrap sx={{ fontSize: 12.5, fontWeight: 500 }} title={title}>
        {title}
      </Typography>
      <Typography
        sx={{ fontSize: 11, color: googleTokens.textSecondary, mt: 0.2, lineHeight: 1.45 }}
      >
        {subtitle}
      </Typography>
      <Stack direction="row" spacing={0.4} useFlexGap sx={{ mt: 0.5, flexWrap: 'wrap' }}>
        {chips.map(chip => (
          <Chip key={chip} size="small" label={chip} sx={{ height: 20, fontSize: 10.5 }} />
        ))}
      </Stack>
    </Box>
  );
}

/**
 * 左侧资产库。
 *
 * <p>拖拽只传递「资产引用」：私有 Agent / 内置角色可以落成节点；私有工具不落成节点——后端草稿节点没有工具
 * 字段，工具是通过 Agent 定义绑定的，这里如实标注并允许拖到画布以获得解释。
 */
export default function StudioAssetLibrary({
  agents,
  tools,
  blueprints,
  loading,
  currentBlueprintId,
  draft,
  issues,
  warnings,
  validating,
  onOpenBlueprint,
  onNewBlueprint,
  onSelectNode,
  onSelectEdge
}: StudioAssetLibraryProps) {
  const { t } = useI18n();
  const publishedAgents = agents.filter(agent => agent.status !== 'ARCHIVED');
  const activeTools = tools.filter(tool => tool.status !== 'ARCHIVED');
  const nodeCount = draft.nodes.length;

  const handleIssueClick = (issue: StudioValidationIssue) => {
    if (issue.nodeKey) onSelectNode(issue.nodeKey);
    else if (issue.edgeKey) onSelectEdge(issue.edgeKey);
  };

  return (
    <Box
      sx={{
        width: 292,
        flexShrink: 0,
        height: '100%',
        overflowY: 'auto',
        borderRight: `1px solid ${googleTokens.outline}`,
        bgcolor: 'var(--wb-surface)',
        px: 1.5,
        py: 1.5
      }}
    >
      <Stack direction="row" spacing={0.75} sx={{ mb: 1.5, alignItems: 'center' }}>
        <SmartToyOutlined sx={{ fontSize: 18, color: googleTokens.textSecondary }} />
        <Typography sx={{ fontSize: 13.5, fontWeight: 600, flex: 1 }}>
          {t('studio.asset.title')}
        </Typography>
        <Chip size="small" label={t('studio.asset.nodeCount', { count: nodeCount })} />
      </Stack>

      <SectionHeading title={t('studio.asset.roles')} hint={t('studio.asset.rolesHint')} />
      {STUDIO_BUILTIN_ROLES.map(role => (
        <DragCard
          key={role.kind}
          testId={`studio-asset-role-${role.kind}`}
          payload={{
            kind: 'builtin-role',
            id: role.kind,
            name: t(role.labelKey),
            version: 1,
            permissionRole: ''
          }}
          title={t(role.labelKey)}
          subtitle={t(role.descriptionKey)}
          chips={[t(`studio.role.${role.semanticRole}`), t('studio.asset.builtinTag')]}
        />
      ))}

      <Divider sx={{ my: 1.25 }} />

      <SectionHeading title={t('studio.asset.agents')} hint={t('studio.asset.agentsHint')} />
      {loading && (
        <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary, mb: 1 }}>
          {t('common.loading')}
        </Typography>
      )}
      {!loading && publishedAgents.length === 0 && (
        <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary, mb: 1 }}>
          {t('studio.asset.emptyAgents')}
        </Typography>
      )}
      {publishedAgents.map(agent => {
        const published = agent.currentVersion >= 1;
        const asset: StudioAgentAsset = {
          kind: 'private-agent',
          id: agent.id,
          name: agent.name,
          version: agent.currentVersion,
          permissionRole: agent.permissionRole,
          description: agent.description
        };
        return (
          <DragCard
            key={agent.id}
            testId={`studio-asset-agent-${agent.id}`}
            payload={{ ...asset }}
            disabled={!published}
            title={agent.name}
            subtitle={agent.description || t('studio.asset.noDescription')}
            chips={[
              t(`studio.permission.${agent.permissionRole}`),
              published
                ? t('studio.asset.versionTag', { version: agent.currentVersion })
                : t('studio.asset.unpublished')
            ]}
          />
        );
      })}

      <Divider sx={{ my: 1.25 }} />

      <SectionHeading title={t('studio.asset.tools')} hint={t('studio.asset.toolsHint')} />
      {activeTools.length === 0 && (
        <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary, mb: 1 }}>
          {t('studio.asset.emptyTools')}
        </Typography>
      )}
      {activeTools.map(tool => (
        <DragCard
          key={tool.id}
          testId={`studio-asset-tool-${tool.id}`}
          payload={{ kind: 'tool', id: tool.id, name: tool.name }}
          title={tool.name}
          subtitle={t('studio.asset.toolBoundHint')}
          chips={[
            tool.executorLabel || tool.executorKind,
            t(`studio.asset.risk.${String(tool.riskLevel ?? 'LOW')}`)
          ]}
        />
      ))}

      <Divider sx={{ my: 1.25 }} />

      <Stack direction="row" spacing={0.75} sx={{ mb: 0.75, alignItems: 'center' }}>
        <Box sx={{ flex: 1 }}>
          <SectionHeading title={t('studio.asset.blueprints')} />
        </Box>
        <Button size="small" startIcon={<AddRounded />} onClick={onNewBlueprint}>
          {t('studio.asset.newBlueprint')}
        </Button>
      </Stack>
      {blueprints.length === 0 && (
        <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary, mb: 1 }}>
          {t('studio.asset.emptyBlueprints')}
        </Typography>
      )}
      {blueprints.map(blueprint => (
        <Box
          key={blueprint.id}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            px: 1,
            py: 0.6,
            mb: 0.5,
            borderRadius: 2,
            border: `1px solid ${
              currentBlueprintId === blueprint.id ? googleTokens.primary : 'transparent'
            }`,
            bgcolor:
              currentBlueprintId === blueprint.id ? googleTokens.primarySofter : 'transparent'
          }}
        >
          <FolderOpenOutlined sx={{ fontSize: 16, color: googleTokens.textSecondary }} />
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography noWrap sx={{ fontSize: 12.5, fontWeight: 500 }} title={blueprint.name}>
              {blueprint.name || blueprint.id}
            </Typography>
            <Typography sx={{ fontSize: 10.5, color: googleTokens.textSecondary }}>
              {t('studio.asset.blueprintMeta', {
                status: blueprint.status,
                version: blueprint.currentVersion
              })}
            </Typography>
          </Box>
          <Button size="small" onClick={() => onOpenBlueprint(blueprint.id)}>
            {currentBlueprintId === blueprint.id
              ? t('studio.asset.current')
              : t('studio.asset.open')}
          </Button>
        </Box>
      ))}

      <Divider sx={{ my: 1.25 }} />

      <SectionHeading
        title={t('studio.asset.validation')}
        hint={validating ? t('studio.asset.validating') : t('studio.asset.validationHint')}
      />
      {!validating && issues.length === 0 && warnings.length === 0 && (
        <Typography sx={{ fontSize: 11.5, color: googleTokens.successFg }}>
          {t('studio.asset.validationPassed')}
        </Typography>
      )}
      <Stack spacing={0.6}>
        {issues.map(issue => (
          <Box
            key={issue.raw}
            role="button"
            tabIndex={0}
            data-testid={`studio-issue-${issue.code}`}
            onClick={() => handleIssueClick(issue)}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleIssueClick(issue);
              }
            }}
            sx={{
              display: 'flex',
              gap: 0.6,
              alignItems: 'flex-start',
              px: 0.85,
              py: 0.55,
              borderRadius: 2,
              bgcolor: googleTokens.errorBg,
              color: googleTokens.errorFg,
              cursor: 'pointer'
            }}
          >
            <ErrorOutlineRounded sx={{ fontSize: 15, mt: '1px' }} />
            <Typography sx={{ fontSize: 11.5, lineHeight: 1.45 }}>
              {describeIssue(issue, t)}
            </Typography>
          </Box>
        ))}
        {warnings.map(warning => (
          <Box
            key={warning.raw}
            sx={{
              display: 'flex',
              gap: 0.6,
              alignItems: 'flex-start',
              px: 0.85,
              py: 0.55,
              borderRadius: 2,
              bgcolor: googleTokens.warningBg,
              color: googleTokens.warningFg
            }}
          >
            <WarningAmberRounded sx={{ fontSize: 15, mt: '1px' }} />
            <Typography sx={{ fontSize: 11.5, lineHeight: 1.45 }}>
              {describeIssue(warning, t)}
            </Typography>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
