import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, Stack, Tab, Tabs, Typography } from '@mui/material';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import AddRounded from '@mui/icons-material/AddRounded';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import SmartToyOutlined from '@mui/icons-material/SmartToyOutlined';
import BuildOutlined from '@mui/icons-material/BuildOutlined';
import MenuBookOutlined from '@mui/icons-material/MenuBookOutlined';
import { useAuth } from '../auth/AuthGate';
import { useMyAgents, usePublishAgentComponent } from '../../hooks/useMyAgents';
import { usePageChrome } from '../../layout/pageChrome';
import { useToast } from '../../components/ToastProvider';
import EmptyState from '../../components/EmptyState';
import ComponentCard from './ComponentCard';
import ComponentDialog from './ComponentDialog';
import VersionHistoryDialog from './VersionHistoryDialog';
import AgentCatalogDialog from './AgentCatalogDialog';
import AgentDraftDialog from './AgentDraftDialog';
import AccountsPanel from './AccountsPanel';
import FunnelPreviewDialog from './FunnelPreviewDialog';
import RecipeDialog from './RecipeDialog';
import RotateSecretDialog from './RotateSecretDialog';
import AgentFunnelPreview from './AgentFunnelPreview';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';

function PanelHeading({ title, description, actions }) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={1.5}

      sx={{ mb: 2, alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
    >
      <Box>
        <Typography sx={{ fontSize: 15, fontWeight: 500 }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary">
          {description}
        </Typography>
      </Box>
      <Stack direction="row" spacing={0.75} sx={{ flexShrink: 0 }}>
        {actions}
      </Stack>
    </Stack>
  );
}

export default function AgentsPage() {
  const { t, isEnglish } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { skills, tools, agents } = useMyAgents();
  const publish = usePublishAgentComponent();
  const [tab, setTab] = useState('agents');
  const [editor, setEditor] = useState(null);
  /** 每次打开递增：同类型同记录重开也会重建弹窗，杜绝上一轮字段残留。 */
  const editorSeqRef = useRef(0);
  const openEditor = next => {
    editorSeqRef.current += 1;
    setEditor(next);
  };
  const [versions, setVersions] = useState(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  // V7：漏斗预览、无密钥配方与凭据轮换都是独立弹窗，避免把主编辑弹窗撑成巨型表单。
  const [funnelAgent, setFunnelAgent] = useState(null);
  const [recipeAgent, setRecipeAgent] = useState(null);
  const [rotateTool, setRotateTool] = useState(null);
  const [selectedAgent, setSelectedAgent] = useState(null);

  usePageChrome({ trail: [{ label: t('nav.workspace') }, { label: t('nav.agents') }] });

  const act = async (type, id, action, message) => {
    try {
      await publish.mutateAsync({ type, id, action });
      toast.success(message);
    } catch (error) {
      toast.error(error.message);
    }
  };

  const skillRows = skills.data ?? [];
  const toolRows = tools.data ?? [];
  const agentRows = useMemo(() => agents.data ?? [], [agents.data]);
  const loading = skills.isLoading || tools.isLoading || agents.isLoading;
  const error = skills.error || tools.error || agents.error;

  useEffect(() => {
    if (!selectedAgent && agentRows.length > 0) setSelectedAgent(agentRows[0]);
    if (selectedAgent && !agentRows.some(row => row.id === selectedAgent.id)) {
      setSelectedAgent(agentRows[0] ?? null);
    }
  }, [agentRows, selectedAgent]);

  const openNew = () =>
    openEditor({ type: tab === 'skills' ? 'skill' : tab === 'tools' ? 'tool' : 'agent' });

  return (
    <Box sx={{ overflowY: 'auto', height: '100%' }}>
      <Box sx={{ maxWidth: 1080, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 3, md: 4 } }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}

          spacing={1.5}
          sx={{ mb: 2.5, justifyContent: 'space-between', alignItems: { sm: 'flex-start' } }}
        >
          <Box>
            <Typography component="h1" sx={{ fontSize: 22, fontWeight: 500 }}>
              {t('agents.title')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t('agents.description', {
                name: user?.displayName,
                username: user?.username
              })}
            </Typography>
          </Box>
          <Stack direction="row" spacing={0.75}>
            <Button
              variant="outlined"
              startIcon={<AccountTreeOutlined />}
              onClick={() => setCatalogOpen(true)}
            >
              {t('agents.catalog')}
            </Button>
            {tab !== 'accounts' && (
              <Button variant="contained" startIcon={<AddRounded />} onClick={openNew}>
                {tab === 'skills'
                  ? t('agents.newSkill')
                  : tab === 'tools'
                    ? t('agents.newTool')
                    : t('agents.newAgent')}
              </Button>
            )}
          </Stack>
        </Stack>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error.message}
          </Alert>
        )}

        <Tabs
          value={tab}
          onChange={(_, value) => setTab(value)}
          sx={{ borderBottom: `1px solid ${googleTokens.outline}`, mb: 2.5 }}
        >
          <Tab value="agents" label={t('agents.tab.agents', { count: agentRows.length })} />
          <Tab value="skills" label={t('agents.tab.skills', { count: skillRows.length })} />
          <Tab value="tools" label={t('agents.tab.tools', { count: toolRows.length })} />
          {user?.role === 'ADMIN' && <Tab value="accounts" label={t('agents.tab.accounts')} />}
        </Tabs>

        {tab === 'agents' && (
          <>
            <PanelHeading
              title={t('agents.privateDrafts')}
              description={t('agents.privateDraftsDescription')}
              actions={
                <Button
                  variant="outlined"
                  startIcon={<AutoAwesomeOutlined />}
                  onClick={() => setDraftOpen(true)}
                >
                  {t('agents.generateDraft')}
                </Button>
              }
            />

            <Alert severity="info" sx={{ mb: 2 }}>
              {t('agents.draftNote')}
            </Alert>
            <Stack spacing={1.5}>
              {agentRows.map(row => (
                <ComponentCard
                  key={row.id}
                  row={row}
                  onSelect={() => setSelectedAgent(row)}
                  onEdit={() => openEditor({ type: 'agent', initial: row })}
                  onPublish={() => act('agent', row.id, 'publish', t('agents.published'))}
                  onArchive={() => act('agent', row.id, 'archive', t('agents.archived'))}
                  onVersions={() => setVersions({ type: 'agent', id: row.id })}
                  extraActions={
                    <>
                      <Button size="small" color="inherit" onClick={() => setFunnelAgent(row)}>
                        {t('agents.funnel.open')}
                      </Button>
                      <Button size="small" color="inherit" onClick={() => setRecipeAgent(row)}>
                        {t('agents.recipe.open')}
                      </Button>
                    </>
                  }
                >
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>
                    {row.description || t('agents.noDescription')}
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      mb: 0.75
                    }}
                  >
                    {row.responsibility ||
                      (isEnglish ? 'No responsibility specified' : '未填写职责')}
                  </Typography>
                  <Stack direction="row" spacing={0.6} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Chip
                      size="small"
                      label={
                        row.permissionRole === 'REVIEWER'
                          ? isEnglish
                            ? 'Review (no tools)'
                            : '审查（无工具）'
                          : isEnglish
                            ? 'Analysis (read-only)'
                            : '分析（只读）'
                      }
                    />

                    <Chip
                      size="small"
                      label={
                        row.modelStrategy === 'FIXED'
                          ? isEnglish
                            ? `Fixed model ${row.modelMode}`
                            : `固定模型 ${row.modelMode}`
                          : isEnglish
                            ? 'Inherit task model'
                            : '继承任务模型'
                      }
                    />

                    {row.recommendable && (
                      <Chip
                        size="small"
                        label={isEnglish ? 'Recommendable' : '可推荐'}
                        sx={{ bgcolor: 'var(--wb-success-bg)', color: 'var(--wb-success-fg)' }}
                      />
                    )}
                    <Chip size="small" label={`Skill ${row.skills?.length ?? 0}`} />
                    <Chip
                      size="small"
                      label={
                        isEnglish
                          ? `Tools ${row.tools?.length ?? 0}`
                          : `工具 ${row.tools?.length ?? 0}`
                      }
                    />
                  </Stack>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', mt: 0.9, fontFamily: googleTokens.mono }}
                  >
                    {isEnglish ? 'Definition ref: ' : '定义引用：'}
                    {row.definitionRef || (isEnglish ? 'Unpublished' : '未发布')} ·{' '}
                    {isEnglish ? 'Digest ' : '摘要 '}
                    {row.specSha256
                      ? `${row.specSha256.slice(0, 12)}…`
                      : isEnglish
                        ? 'Unpublished'
                        : '未发布'}
                  </Typography>
                </ComponentCard>
              ))}
            </Stack>
            {!loading && agentRows.length === 0 && (
              <Box
                sx={{
                  bgcolor: 'var(--wb-surface)',
                  border: `1px solid ${googleTokens.outline}`,
                  borderRadius: 4
                }}
              >
                <EmptyState
                  icon={<SmartToyOutlined />}
                  title={isEnglish ? 'No private Agents yet' : '还没有私有 Agent'}
                  description={
                    isEnglish
                      ? 'Generate a draft from your design idea first, then inspect skills, tools, and permission roles.'
                      : '可以先从设计思路生成草稿，再手动检查 Skill、工具与权限角色。'
                  }
                  action={{ label: isEnglish ? 'New Agent' : '新建 Agent', onClick: openNew }}
                />
              </Box>
            )}
            <Box
              sx={{
                display: { xs: 'none', lg: 'block' },
                position: 'fixed',
                right: 24,
                top: 112,
                width: 300,
                zIndex: 2
              }}
            >
              <AgentFunnelPreview agent={selectedAgent ?? agentRows[0] ?? null} />
            </Box>
          </>
        )}

        {tab === 'skills' && (
          <>
            <PanelHeading
              title={isEnglish ? 'Private Skills' : '私有 Skill'}
              description={
                isEnglish
                  ? 'Skills are reusable method guidelines; versions are frozen after publishing and visible only to your account.'
                  : 'Skill 是可复用的方法指导；发布后版本固定，只对当前账号可见。'
              }
            />

            <Stack spacing={1.5}>
              {skillRows.map(row => (
                <ComponentCard
                  key={row.id}
                  row={row}
                  onEdit={() => openEditor({ type: 'skill', initial: row })}
                  onPublish={() =>
                    act(
                      'skill',
                      row.id,
                      'publish',
                      isEnglish ? 'New Skill version published' : 'Skill 已发布新版本'
                    )
                  }
                  onArchive={() =>
                    act('skill', row.id, 'archive', isEnglish ? 'Skill archived' : 'Skill 已归档')
                  }
                  onVersions={() => setVersions({ type: 'skill', id: row.id })}
                >
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>
                    {row.summary || (isEnglish ? 'No purpose summary' : '未填写用途摘要')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    {isEnglish ? 'Input contract: ' : '输入约定：'}
                    {row.inputContract || (isEnglish ? 'Not set' : '未设置')}
                    {isEnglish ? '; Expected output: ' : '；预期输出：'}
                    {row.outputContract || (isEnglish ? 'Not set' : '未设置')}
                  </Typography>
                  {row.contentMd && (
                    <Box
                      sx={{
                        mt: 1,
                        p: 1.25,
                        bgcolor: 'var(--wb-canvas)',
                        borderRadius: 2,
                        maxHeight: 110,
                        overflow: 'hidden',
                        position: 'relative'
                      }}
                    >
                      <Typography
                        component="pre"
                        variant="caption"
                        sx={{
                          m: 0,
                          whiteSpace: 'pre-wrap',
                          fontFamily: googleTokens.mono,
                          color: 'var(--wb-text-secondary)'
                        }}
                      >
                        {row.contentMd.slice(0, 420)}
                      </Typography>
                    </Box>
                  )}
                </ComponentCard>
              ))}
            </Stack>
            {!loading && skillRows.length === 0 && (
              <Box
                sx={{
                  bgcolor: 'var(--wb-surface)',
                  border: `1px solid ${googleTokens.outline}`,
                  borderRadius: 4
                }}
              >
                <EmptyState
                  icon={<MenuBookOutlined />}
                  title={isEnglish ? 'No private Skills yet' : '还没有私有 Skill'}
                  description={
                    isEnglish
                      ? 'Codify repeatable methods, checklists, or domain conventions into reusable Skills.'
                      : '把稳定的方法、检查清单或领域约定固化成可复用 Skill。'
                  }
                  action={{ label: isEnglish ? 'New Skill' : '新建 Skill', onClick: openNew }}
                />
              </Box>
            )}
          </>
        )}

        {tab === 'tools' && (
          <>
            <PanelHeading
              title={isEnglish ? 'Private read-only tools' : '私有只读工具'}
              description={
                isEnglish
                  ? 'Tools cannot expand file permissions; extension filters narrow further within task authorization scopes.'
                  : '工具不能扩大文件权限；扩展名过滤会在任务授权范围内再次收窄。'
              }
            />

            <Alert severity="info" sx={{ mb: 2 }}>
              {isEnglish
                ? 'Read-only executors keep the v1 protocol; controlled WRITE and HTTP use v2 with a frozen config, risk level and encrypted credential. No executor can widen the task or node authorization scope.'
                : '只读执行器沿用 v1；受控写入与受控 HTTP 使用 v2，需冻结配置、声明风险等级并加密保存凭据。任何执行器都不能扩大任务与节点的授权范围。'}
            </Alert>
            <Stack spacing={1.5}>
              {toolRows.map(row => (
                <ComponentCard
                  key={row.id}
                  row={row}
                  onEdit={() => openEditor({ type: 'tool', initial: row })}
                  onPublish={() =>
                    act(
                      'tool',
                      row.id,
                      'publish',
                      isEnglish ? 'New tool version published' : '工具已发布新版本'
                    )
                  }
                  onArchive={() =>
                    act('tool', row.id, 'archive', isEnglish ? 'Tool archived' : '工具已归档')
                  }
                  onVersions={() => setVersions({ type: 'tool', id: row.id })}
                  extraActions={
                    row.executorKind === 'HTTP' ? (
                      <Button size="small" color="inherit" onClick={() => setRotateTool(row)}>
                        {t('agents.tool.rotateSecret')}
                      </Button>
                    ) : null
                  }
                >
                  <Typography variant="body2" color="text.secondary">
                    {row.description || (isEnglish ? 'No description' : '未填写说明')}
                  </Typography>
                  <Stack
                    direction="row"
                    spacing={0.6}
                    useFlexGap
                    sx={{ mt: 0.8, flexWrap: 'wrap' }}
                  >
                    <Chip size="small" label={row.executorLabel || row.executorKind} />
                    {(row.fileExtensions ?? []).map(ext => (
                      <Chip
                        key={ext}
                        size="small"
                        label={ext}
                        sx={{ fontFamily: googleTokens.mono }}
                      />
                    ))}
                    {(row.fileExtensions ?? []).length === 0 && (
                      <Chip size="small" label={isEnglish ? 'No extensions set' : '扩展名未设置'} />
                    )}
                  </Stack>
                </ComponentCard>
              ))}
            </Stack>
            {!loading && toolRows.length === 0 && (
              <Box
                sx={{
                  bgcolor: 'var(--wb-surface)',
                  border: `1px solid ${googleTokens.outline}`,
                  borderRadius: 4
                }}
              >
                <EmptyState
                  icon={<BuildOutlined />}
                  title={isEnglish ? 'No private tools yet' : '还没有私有工具'}
                  description={
                    isEnglish
                      ? 'Create read-only search or read tools and bind them to private Agents after publishing.'
                      : '创建只读搜索或读取工具，并在发布后绑定到私有 Agent。'
                  }
                  action={{ label: isEnglish ? 'New tool' : '新建工具', onClick: openNew }}
                />
              </Box>
            )}
          </>
        )}

        {tab === 'accounts' && user?.role === 'ADMIN' && <AccountsPanel />}
      </Box>

      {editor && (
        <ComponentDialog
          key={`${editor.type}:${editor.initial?.id ?? 'new'}:${editorSeqRef.current}`}
          open
          type={editor.type}
          initial={editor.initial}
          skills={skillRows}
          tools={toolRows}
          onClose={() => setEditor(null)}
          onRotateSecret={tool => setRotateTool(tool)}
        />
      )}

      <FunnelPreviewDialog
        open={Boolean(funnelAgent)}
        agent={funnelAgent}
        onClose={() => setFunnelAgent(null)}
      />

      <RecipeDialog
        open={Boolean(recipeAgent)}
        agent={recipeAgent}
        onClose={() => setRecipeAgent(null)}
      />

      <RotateSecretDialog
        open={Boolean(rotateTool)}
        tool={rotateTool}
        onClose={() => setRotateTool(null)}
      />

      <VersionHistoryDialog
        open={Boolean(versions)}
        type={versions?.type}
        id={versions?.id}
        onClose={() => setVersions(null)}
      />

      <AgentCatalogDialog open={catalogOpen} onClose={() => setCatalogOpen(false)} />

      <AgentDraftDialog
        open={draftOpen}
        onClose={() => setDraftOpen(false)}
        onApply={initial => {
          setTab('agents');
          openEditor({ type: 'agent', initial });
        }}
      />
    </Box>
  );
}
