import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  InputAdornment,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography
} from '@mui/material';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import BuildOutlined from '@mui/icons-material/BuildOutlined';
import CodeRounded from '@mui/icons-material/CodeRounded';
import GppGoodOutlined from '@mui/icons-material/GppGoodOutlined';
import MemoryOutlined from '@mui/icons-material/MemoryOutlined';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import RuleOutlined from '@mui/icons-material/RuleOutlined';
import SearchRounded from '@mui/icons-material/SearchRounded';
import SmartToyOutlined from '@mui/icons-material/SmartToyOutlined';
import StorageOutlined from '@mui/icons-material/StorageOutlined';
import VerifiedUserOutlined from '@mui/icons-material/VerifiedUserOutlined';
import { agentsApi } from '../../api/agents';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import type {
  BilingualText,
  InventorySectionId,
  LiveAgentCatalogRole,
  SafetyBoundaryId
} from '../../types/architectureInternals';
import {
  ARCHUNIT_GUARD_RULES,
  BUILT_IN_SKILLS_FALLBACK,
  BUILT_IN_SYSTEM_CHECKS,
  BUILT_IN_TEMPLATE_AGENTS,
  BUILT_IN_TOOLS_INVENTORY,
  BUILT_IN_WORKFLOW_TEMPLATES,
  MIGRATION_MILESTONES,
  RUNTIME_ENGINES_INVENTORY,
  SAFETY_GUARD_CLASSES
} from './builtInInventoryCatalog';

interface BuiltInInternalsViewProps {
  initialSection?: string | null;
  onSectionChange?: (section: InventorySectionId) => void;
  onJumpToDiagram: (topicId: string, nodeId?: string) => void;
}

const VALID_SECTIONS: InventorySectionId[] = [
  'tools',
  'agents',
  'workflows',
  'guards',
  'archunit',
  'engines',
  'migrations'
];

function normalizeSection(raw?: string | null): InventorySectionId {
  return VALID_SECTIONS.includes(raw as InventorySectionId)
    ? (raw as InventorySectionId)
    : 'guards';
}

function pick(text: BilingualText, locale: string): string {
  return locale === 'en-US' ? text['en-US'] : text['zh-CN'];
}

function matchesQuery(query: string, fields: Array<string | undefined | null>): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  return fields.some(value => (value ?? '').toLowerCase().includes(needle));
}

const BOUNDARY_FILTERS: Array<{ id: 'all' | SafetyBoundaryId; label: BilingualText }> = [
  { id: 'all', label: { 'zh-CN': '全部 6 道防线', 'en-US': 'All 6 Layers' } },
  { id: 'boundary-access', label: { 'zh-CN': '1 · 接入隔离', 'en-US': '1 · Access' } },
  { id: 'boundary-grant', label: { 'zh-CN': '2 · 同源契约', 'en-US': '2 · Grants' } },
  { id: 'boundary-approval', label: { 'zh-CN': '3 · 审批轮换', 'en-US': '3 · Approvals' } },
  { id: 'boundary-outbound', label: { 'zh-CN': '4 · 出站固定', 'en-US': '4 · Outbound' } },
  { id: 'boundary-tx-plan', label: { 'zh-CN': '5 · 事务防篡改', 'en-US': '5 · Integrity' } },
  { id: 'boundary-audit', label: { 'zh-CN': '6 · 脱敏审计', 'en-US': '6 · Audit' } }
];

const SCOPE_TONE: Record<string, { bg: string; fg: string }> = {
  TEXT_ONLY: { bg: 'var(--wb-primary-softer)', fg: 'var(--wb-primary-deep)' },
  WORKSPACE_READ_ONLY: { bg: 'var(--wb-success-bg)', fg: 'var(--wb-success-fg)' },
  WORKSPACE_WRITE_AUTHORIZED: { bg: 'var(--wb-warning-bg)', fg: 'var(--wb-warning-fg)' },
  WORKSPACE_BUG_FIX: { bg: 'var(--wb-error-bg)', fg: 'var(--wb-error-deep)' }
};

/**
 * 平台内置内核与生产级安全资产全透明图鉴（mode=internals）。
 *
 * <p>把系统已经预装并焊死的全部工具、角色/Agent/Skill、工作流模板、系统检查、
 * 6 大安全防线守卫类、ArchUnit 9 条红线、核心引擎与双库迁移完整摊开给用户。
 */
export default function BuiltInInternalsView({
  initialSection,
  onSectionChange,
  onJumpToDiagram
}: BuiltInInternalsViewProps) {
  const { t, locale } = useI18n();
  const [section, setSection] = useState<InventorySectionId>(() =>
    normalizeSection(initialSection)
  );
  const [query, setQuery] = useState('');
  const [boundaryFilter, setBoundaryFilter] = useState<'all' | SafetyBoundaryId>('all');
  const [liveRoles, setLiveRoles] = useState<LiveAgentCatalogRole[] | null>(null);
  const [catalogOffline, setCatalogOffline] = useState(false);

  useEffect(() => {
    setSection(normalizeSection(initialSection));
  }, [initialSection]);

  useEffect(() => {
    let active = true;
    agentsApi
      .catalog()
      .then((data: LiveAgentCatalogRole[]) => {
        if (!active) return;
        if (Array.isArray(data) && data.length > 0) {
          setLiveRoles(data);
          setCatalogOffline(false);
        } else {
          setCatalogOffline(true);
        }
      })
      .catch(() => {
        if (active) setCatalogOffline(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSectionSelect = (_: unknown, next: InventorySectionId) => {
    setSection(next);
    onSectionChange?.(next);
  };

  const trimmedQuery = query.trim();

  const filteredTools = useMemo(
    () =>
      BUILT_IN_TOOLS_INVENTORY.filter(item =>
        matchesQuery(trimmedQuery, [
          item.toolKind,
          item.displayName['zh-CN'],
          item.displayName['en-US'],
          item.providerBean,
          ...item.implementationClasses,
          item.securityConstraints['zh-CN'],
          item.securityConstraints['en-US']
        ])
      ),
    [trimmedQuery]
  );

  const filteredGuards = useMemo(
    () =>
      SAFETY_GUARD_CLASSES.filter(item => {
        if (boundaryFilter !== 'all' && item.boundaryId !== boundaryFilter) return false;
        return matchesQuery(trimmedQuery, [
          item.className,
          item.packageName,
          item.sourcePath,
          item.boundaryLabel['zh-CN'],
          item.boundaryLabel['en-US'],
          item.protectsAgainst['zh-CN'],
          item.protectsAgainst['en-US'],
          item.invariant['zh-CN'],
          item.invariant['en-US'],
          item.compatibility['zh-CN'],
          item.compatibility['en-US']
        ]);
      }),
    [boundaryFilter, trimmedQuery]
  );

  const filteredTemplates = useMemo(
    () =>
      BUILT_IN_WORKFLOW_TEMPLATES.filter(item =>
        matchesQuery(trimmedQuery, [
          item.id,
          item.scope,
          item.topology,
          item.name['zh-CN'],
          item.name['en-US'],
          item.description['zh-CN'],
          item.description['en-US']
        ])
      ),
    [trimmedQuery]
  );

  const filteredChecks = useMemo(
    () =>
      BUILT_IN_SYSTEM_CHECKS.filter(item =>
        matchesQuery(trimmedQuery, [
          item.id,
          item.className,
          item.purpose['zh-CN'],
          item.purpose['en-US']
        ])
      ),
    [trimmedQuery]
  );

  const filteredTemplateAgents = useMemo(
    () =>
      BUILT_IN_TEMPLATE_AGENTS.filter(item =>
        matchesQuery(trimmedQuery, [
          item.id,
          item.role,
          item.name['zh-CN'],
          item.name['en-US'],
          item.purpose['zh-CN'],
          item.purpose['en-US'],
          ...item.declaredTools
        ])
      ),
    [trimmedQuery]
  );

  const filteredArchUnit = useMemo(
    () =>
      ARCHUNIT_GUARD_RULES.filter(item =>
        matchesQuery(trimmedQuery, [
          item.ruleName,
          item.title['zh-CN'],
          item.title['en-US'],
          item.constraint['zh-CN'],
          item.constraint['en-US'],
          item.regressionPrevented['zh-CN'],
          item.regressionPrevented['en-US']
        ])
      ),
    [trimmedQuery]
  );

  const filteredEngines = useMemo(
    () =>
      RUNTIME_ENGINES_INVENTORY.filter(item =>
        matchesQuery(trimmedQuery, [
          item.className,
          item.packageName,
          item.role['zh-CN'],
          item.role['en-US'],
          item.summary['zh-CN'],
          item.summary['en-US']
        ])
      ),
    [trimmedQuery]
  );

  const filteredMigrations = useMemo(
    () =>
      MIGRATION_MILESTONES.filter(item =>
        matchesQuery(trimmedQuery, [
          item.h2Range,
          item.pgRange,
          item.title['zh-CN'],
          item.title['en-US'],
          item.governanceHighlights['zh-CN'],
          item.governanceHighlights['en-US'],
          ...item.keyTables
        ])
      ),
    [trimmedQuery]
  );

  const statItems = [
    { label: t('architecture.internals.stat.guards'), value: SAFETY_GUARD_CLASSES.length },
    { label: t('architecture.internals.stat.tools'), value: BUILT_IN_TOOLS_INVENTORY.length },
    {
      label: t('architecture.internals.stat.templates'),
      value: BUILT_IN_WORKFLOW_TEMPLATES.length
    },
    { label: t('architecture.internals.stat.checks'), value: BUILT_IN_SYSTEM_CHECKS.length },
    { label: t('architecture.internals.stat.archunit'), value: ARCHUNIT_GUARD_RULES.length },
    { label: t('architecture.internals.stat.tables'), value: 108 }
  ];

  return (
    <Box
      data-testid="architecture-internals-view"
      sx={{ maxWidth: 1180, mx: 'auto', px: { xs: 2, sm: 3 }, pb: 4 }}
    >
      {/* 顶部透明说明横幅 + 核心数字卡 */}
      <Box
        sx={{
          p: 2.5,
          mb: 2.5,
          borderRadius: 3.5,
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`
        }}
      >
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={2}
          sx={{ justifyContent: 'space-between', alignItems: { md: 'center' }, mb: 2 }}
        >
          <Box>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.5 }}>
              <VerifiedUserOutlined sx={{ color: 'var(--wb-info-fg)', fontSize: 22 }} />
              <Typography sx={{ fontSize: 19, fontWeight: 700, color: 'var(--wb-text-strong)' }}>
                {t('architecture.internals.title')}
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.6 }}>
              {t('architecture.internals.subtitle')}
            </Typography>
          </Box>
          <Button
            variant="contained"
            size="small"
            disableElevation
            endIcon={<OpenInNewRounded sx={{ fontSize: 15 }} />}
            onClick={() => onJumpToDiagram('production-safety-boundaries', 'boundary-grant')}
            sx={{
              flexShrink: 0,
              borderRadius: 8,
              px: 2,
              textTransform: 'none',
              fontWeight: 600
            }}
          >
            {t('architecture.internals.openSafetyMap')}
          </Button>
        </Stack>

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: 'repeat(2, 1fr)',
              sm: 'repeat(3, 1fr)',
              md: 'repeat(6, 1fr)'
            },
            gap: 1.25
          }}
        >
          {statItems.map(stat => (
            <Box
              key={stat.label}
              sx={{
                p: 1.25,
                borderRadius: 2.5,
                bgcolor: 'var(--wb-primary-tint)',
                border: '1px solid var(--wb-outline)'
              }}
            >
              <Typography
                sx={{ fontSize: 20, fontWeight: 700, color: 'var(--wb-info-fg)', lineHeight: 1.2 }}
              >
                {stat.value}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {stat.label}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>

      {/* 搜索栏 + 七大板块 Tab */}
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={1.5}
        sx={{ alignItems: { md: 'center' }, justifyContent: 'space-between', mb: 2 }}
      >
        <Tabs
          value={section}
          onChange={handleSectionSelect}
          variant="scrollable"
          scrollButtons="auto"
          sx={{
            minHeight: 40,
            '& .MuiTab-root': {
              minHeight: 40,
              textTransform: 'none',
              fontSize: 13,
              fontWeight: 600
            }
          }}
        >
          <Tab
            value="guards"
            icon={<GppGoodOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            label={`${t('architecture.internals.tab.guards')} (${SAFETY_GUARD_CLASSES.length})`}
          />
          <Tab
            value="tools"
            icon={<BuildOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            label={`${t('architecture.internals.tab.tools')} (${BUILT_IN_TOOLS_INVENTORY.length})`}
          />
          <Tab
            value="agents"
            icon={<SmartToyOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            label={`${t('architecture.internals.tab.agents')} (3+6)`}
          />
          <Tab
            value="workflows"
            icon={<AccountTreeOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            label={`${t('architecture.internals.tab.workflows')} (${BUILT_IN_WORKFLOW_TEMPLATES.length}+${BUILT_IN_SYSTEM_CHECKS.length})`}
          />
          <Tab
            value="archunit"
            icon={<RuleOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            label={`${t('architecture.internals.tab.archunit')} (${ARCHUNIT_GUARD_RULES.length})`}
          />
          <Tab
            value="engines"
            icon={<MemoryOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            label={`${t('architecture.internals.tab.engines')} (${RUNTIME_ENGINES_INVENTORY.length})`}
          />
          <Tab
            value="migrations"
            icon={<StorageOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            label={t('architecture.internals.tab.migrations')}
          />
        </Tabs>

        <TextField
          size="small"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder={t('architecture.internals.searchPlaceholder')}
          slotProps={{
            htmlInput: { 'data-testid': 'internals-search-input' },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRounded sx={{ fontSize: 18, color: 'text.secondary' }} />
                </InputAdornment>
              )
            }
          }}
          sx={{ width: { xs: '100%', md: 280 }, bgcolor: 'var(--wb-surface)', borderRadius: 2 }}
        />
      </Stack>

      {/* 板块 D · 6 大生产安全防线守卫类全景 */}
      {section === 'guards' && (
        <Stack spacing={1.75}>
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
            {BOUNDARY_FILTERS.map(filter => {
              const active = boundaryFilter === filter.id;
              return (
                <Chip
                  key={filter.id}
                  clickable
                  size="small"
                  label={pick(filter.label, locale)}
                  onClick={() => setBoundaryFilter(filter.id)}
                  sx={{
                    bgcolor: active ? 'var(--wb-primary-softer)' : 'var(--wb-surface)',
                    color: active ? 'var(--wb-info-fg)' : 'var(--wb-text-secondary)',
                    border: `1px solid ${active ? 'var(--wb-primary-border)' : googleTokens.outline}`,
                    fontWeight: active ? 700 : 500
                  }}
                />
              );
            })}
          </Stack>

          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
              gap: 1.5
            }}
          >
            {filteredGuards.map(item => (
              <Box
                key={item.id}
                sx={{
                  p: 2,
                  borderRadius: 3,
                  bgcolor: 'var(--wb-surface)',
                  border: `1px solid ${googleTokens.outline}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 1
                }}
              >
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <Stack
                    direction="row"
                    spacing={0.75}
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <Chip
                      size="small"
                      icon={<CodeRounded sx={{ fontSize: 13 }} />}
                      label={item.className}
                      sx={{
                        fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace",
                        fontWeight: 700,
                        fontSize: 12,
                        bgcolor: 'var(--wb-neutral-bg)'
                      }}
                    />
                    <Chip
                      size="small"
                      label={pick(item.boundaryLabel, locale)}
                      sx={{
                        fontSize: 11,
                        bgcolor: 'var(--wb-primary-softer)',
                        color: 'var(--wb-primary-deep)',
                        fontWeight: 600
                      }}
                    />
                  </Stack>
                  <Button
                    size="small"
                    onClick={() => onJumpToDiagram(item.linkedTopicId, item.linkedNodeId)}
                    sx={{ textTransform: 'none', fontSize: 12, px: 1, minWidth: 0 }}
                  >
                    {t('architecture.internals.viewInDiagram')}
                  </Button>
                </Stack>

                <Typography
                  variant="caption"
                  sx={{
                    fontFamily: "'JetBrains Mono', 'Cascadia Code', monospace",
                    color: 'text.secondary',
                    wordBreak: 'break-all'
                  }}
                >
                  {item.sourcePath}
                </Typography>

                <Typography
                  variant="body2"
                  sx={{ color: 'var(--wb-text-strong)', lineHeight: 1.55 }}
                >
                  <strong>{t('architecture.internals.label.protectsAgainst')}：</strong>
                  {pick(item.protectsAgainst, locale)}
                </Typography>
                <Typography
                  variant="body2"
                  sx={{ color: 'var(--wb-text-secondary)', lineHeight: 1.55 }}
                >
                  <strong>{t('architecture.internals.label.invariant')}：</strong>
                  {pick(item.invariant, locale)}
                </Typography>
                <Typography
                  variant="caption"
                  sx={{
                    p: 1,
                    borderRadius: 2,
                    bgcolor: 'var(--wb-success-tint)',
                    border: '1px solid var(--wb-success-border)',
                    color: 'var(--wb-success-fg)',
                    lineHeight: 1.5
                  }}
                >
                  <strong>{t('architecture.internals.label.compatibility')}：</strong>
                  {pick(item.compatibility, locale)}
                </Typography>
              </Box>
            ))}
          </Box>
        </Stack>
      )}

      {/* 板块 A · 内置受控工具与扩展接口 */}
      {section === 'tools' && (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
            gap: 1.5
          }}
        >
          {filteredTools.map(tool => (
            <Box
              key={tool.toolKind}
              sx={{
                p: 2,
                borderRadius: 3,
                bgcolor: 'var(--wb-surface)',
                border: `1px solid ${googleTokens.outline}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 1
              }}
            >
              <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Stack
                  direction="row"
                  spacing={0.75}
                  sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                >
                  <Typography
                    sx={{ fontSize: 15, fontWeight: 700, color: 'var(--wb-text-strong)' }}
                  >
                    {pick(tool.displayName, locale)}
                  </Typography>
                  <Chip
                    size="small"
                    label={tool.toolKind}
                    sx={{
                      fontFamily: "'JetBrains Mono', monospace",
                      fontSize: 11,
                      bgcolor:
                        tool.category === 'builtin'
                          ? 'var(--wb-success-bg)'
                          : 'var(--wb-purple-bg)',
                      color:
                        tool.category === 'builtin'
                          ? 'var(--wb-success-fg)'
                          : 'var(--wb-purple-fg)',
                      fontWeight: 700
                    }}
                  />
                  <Chip
                    size="small"
                    label={tool.effect}
                    sx={{
                      fontSize: 10.5,
                      bgcolor:
                        tool.effect === 'WRITE' ? 'var(--wb-error-bg)' : 'var(--wb-neutral-bg)',
                      color:
                        tool.effect === 'WRITE'
                          ? 'var(--wb-error-deep)'
                          : 'var(--wb-text-secondary)',
                      fontWeight: 600
                    }}
                  />
                </Stack>
                <Button
                  size="small"
                  onClick={() => onJumpToDiagram(tool.linkedTopicId, tool.linkedNodeId)}
                  sx={{ textTransform: 'none', fontSize: 12, px: 1, minWidth: 0 }}
                >
                  {t('architecture.internals.viewInDiagram')}
                </Button>
              </Stack>

              <Stack direction="row" spacing={0.6} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {tool.allowedRoles.map(role => (
                  <Chip
                    key={role}
                    size="small"
                    label={role}
                    variant="outlined"
                    sx={{ fontSize: 11 }}
                  />
                ))}
                {tool.providerBean && (
                  <Chip
                    size="small"
                    label={`Bean: ${tool.providerBean}`}
                    sx={{
                      fontFamily: "'JetBrains Mono', monospace",
                      fontSize: 11,
                      bgcolor: 'var(--wb-primary-tint)'
                    }}
                  />
                )}
              </Stack>

              <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {tool.implementationClasses.map(cls => (
                  <Chip
                    key={cls}
                    size="small"
                    icon={<CodeRounded sx={{ fontSize: 12 }} />}
                    label={`${cls}.java`}
                    sx={{
                      fontFamily: "'JetBrains Mono', monospace",
                      fontSize: 11,
                      bgcolor: 'var(--wb-neutral-bg)'
                    }}
                  />
                ))}
              </Stack>

              <Typography
                variant="body2"
                sx={{ color: 'var(--wb-text-secondary)', lineHeight: 1.55 }}
              >
                {pick(tool.securityConstraints, locale)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                <strong>{t('architecture.internals.label.compatibility')}：</strong>
                {pick(tool.compatibilityNote, locale)}
              </Typography>
            </Box>
          ))}
        </Box>
      )}

      {/* 板块 B · 内置角色、受信 Agent 定义与 Skill */}
      {section === 'agents' && (
        <Stack spacing={2}>
          {catalogOffline ? (
            <Alert severity="info" sx={{ borderRadius: 2.5 }}>
              {t('architecture.internals.catalogOfflineNotice')}
            </Alert>
          ) : liveRoles ? (
            <Alert severity="success" sx={{ borderRadius: 2.5 }}>
              {t('architecture.internals.catalogLiveNotice', { count: liveRoles.length })}
            </Alert>
          ) : null}

          {liveRoles && (
            <Box>
              <Typography sx={{ fontSize: 14.5, fontWeight: 700, mb: 1.25 }}>
                {t('architecture.internals.liveRolesHeading')}
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
                  gap: 1.5
                }}
              >
                {liveRoles.map(role => (
                  <Box
                    key={role.role}
                    sx={{
                      p: 2,
                      borderRadius: 3,
                      bgcolor: 'var(--wb-surface)',
                      border: `1px solid ${googleTokens.outline}`
                    }}
                  >
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1 }}>
                      <Typography sx={{ fontSize: 15, fontWeight: 700 }}>
                        {role.displayName}
                      </Typography>
                      <Chip
                        size="small"
                        label={`${role.role} v${role.version}`}
                        sx={{ fontSize: 11 }}
                      />
                    </Stack>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', mb: 1 }}
                    >
                      {t('architecture.internals.declaredToolsLabel')}：
                      {role.declaredTools.length > 0 ? role.declaredTools.join(', ') : 'NONE'}
                    </Typography>
                    <Stack spacing={0.75}>
                      {role.skills.map(skill => (
                        <Box
                          key={skill.id}
                          sx={{
                            p: 1,
                            borderRadius: 2,
                            bgcolor: 'var(--wb-primary-tint)',
                            border: '1px solid var(--wb-outline)'
                          }}
                        >
                          <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>
                            {skill.name} ({skill.id} v{skill.version})
                          </Typography>
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ fontFamily: "'JetBrains Mono', monospace", display: 'block' }}
                          >
                            SHA256: {skill.contentSha256?.slice(0, 12)}…
                          </Typography>
                        </Box>
                      ))}
                    </Stack>
                  </Box>
                ))}
              </Box>
            </Box>
          )}

          {catalogOffline && (
            <Box>
              <Typography sx={{ fontSize: 14.5, fontWeight: 700, mb: 1.25 }}>
                {t('architecture.internals.skillsFallbackHeading')}
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
                  gap: 1.5
                }}
              >
                {BUILT_IN_SKILLS_FALLBACK.map(skill => (
                  <Box
                    key={skill.id}
                    sx={{
                      p: 2,
                      borderRadius: 3,
                      bgcolor: 'var(--wb-surface)',
                      border: `1px solid ${googleTokens.outline}`
                    }}
                  >
                    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.75 }}>
                      <Typography sx={{ fontSize: 14, fontWeight: 700 }}>
                        {pick(skill.name, locale)}
                      </Typography>
                      <Chip size="small" label={skill.role} sx={{ fontSize: 10.5 }} />
                    </Stack>
                    <Typography
                      variant="caption"
                      sx={{
                        fontFamily: "'JetBrains Mono', monospace",
                        color: 'var(--wb-primary-deep)',
                        display: 'block',
                        mb: 0.5
                      }}
                    >
                      SkillId.{skill.id}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55 }}>
                      {pick(skill.guidanceSummary, locale)}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          )}

          <Box>
            <Typography sx={{ fontSize: 14.5, fontWeight: 700, mb: 1.25 }}>
              {t('architecture.internals.templateAgentsHeading')}
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
                gap: 1.5
              }}
            >
              {filteredTemplateAgents.map(agent => (
                <Box
                  key={agent.id}
                  sx={{
                    p: 2,
                    borderRadius: 3,
                    bgcolor: 'var(--wb-surface)',
                    border: `1px solid ${googleTokens.outline}`
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={0.75}
                    sx={{ alignItems: 'center', mb: 0.75, flexWrap: 'wrap' }}
                  >
                    <Typography sx={{ fontSize: 14.5, fontWeight: 700 }}>
                      {pick(agent.name, locale)}
                    </Typography>
                    <Chip
                      size="small"
                      label={`${agent.id} v${agent.version}`}
                      sx={{
                        fontFamily: "'JetBrains Mono', monospace",
                        fontSize: 11,
                        bgcolor: 'var(--wb-neutral-bg)'
                      }}
                    />
                    <Chip
                      size="small"
                      label={agent.role}
                      sx={{
                        fontSize: 11,
                        bgcolor: 'var(--wb-primary-softer)',
                        color: 'var(--wb-primary-deep)'
                      }}
                    />
                  </Stack>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mb: 1, lineHeight: 1.55 }}
                  >
                    {pick(agent.purpose, locale)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t('architecture.internals.declaredToolsLabel')}：
                    {agent.declaredTools.length > 0
                      ? agent.declaredTools.join(', ')
                      : 'NONE (零工具)'}
                  </Typography>
                </Box>
              ))}
            </Box>
          </Box>
        </Stack>
      )}

      {/* 板块 C · 10 套内置 DAG 工作流模板 + 3 个受信系统检查 */}
      {section === 'workflows' && (
        <Stack spacing={2.5}>
          <Box>
            <Typography sx={{ fontSize: 14.5, fontWeight: 700, mb: 1.25 }}>
              {t('architecture.internals.systemChecksHeading')} ({filteredChecks.length})
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
                gap: 1.5
              }}
            >
              {filteredChecks.map(check => (
                <Box
                  key={check.id}
                  sx={{
                    p: 2,
                    borderRadius: 3,
                    bgcolor: 'var(--wb-surface)',
                    border: `1px solid ${googleTokens.outline}`
                  }}
                >
                  <Chip
                    size="small"
                    icon={<CodeRounded sx={{ fontSize: 13 }} />}
                    label={check.className}
                    sx={{
                      fontFamily: "'JetBrains Mono', monospace",
                      fontSize: 11.5,
                      fontWeight: 700,
                      mb: 1
                    }}
                  />
                  <Typography
                    variant="caption"
                    color="primary"
                    sx={{ display: 'block', fontWeight: 600, mb: 0.5 }}
                  >
                    {pick(check.stage, locale)}
                  </Typography>
                  <Typography
                    variant="body2"
                    sx={{ color: 'var(--wb-text-strong)', mb: 0.75, lineHeight: 1.55 }}
                  >
                    {pick(check.purpose, locale)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                    {pick(check.sandboxNote, locale)}
                  </Typography>
                </Box>
              ))}
            </Box>
          </Box>

          <Box>
            <Typography sx={{ fontSize: 14.5, fontWeight: 700, mb: 1.25 }}>
              {t('architecture.internals.workflowTemplatesHeading')} ({filteredTemplates.length})
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' },
                gap: 1.5
              }}
            >
              {filteredTemplates.map(tpl => {
                const scopeTone = SCOPE_TONE[tpl.scope] ?? {
                  bg: 'var(--wb-neutral-bg)',
                  fg: 'var(--wb-text-secondary)'
                };
                return (
                  <Box
                    key={tpl.id}
                    sx={{
                      p: 2,
                      borderRadius: 3,
                      bgcolor: 'var(--wb-surface)',
                      border: `1px solid ${googleTokens.outline}`
                    }}
                  >
                    <Stack
                      direction="row"
                      spacing={0.75}
                      sx={{ alignItems: 'center', mb: 0.75, flexWrap: 'wrap' }}
                    >
                      <Typography sx={{ fontSize: 14.5, fontWeight: 700 }}>
                        {pick(tpl.name, locale)}
                      </Typography>
                      <Chip
                        size="small"
                        label={`${tpl.id} v${tpl.version}`}
                        sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}
                      />
                      <Chip
                        size="small"
                        label={tpl.scope}
                        sx={{
                          fontSize: 10.5,
                          bgcolor: scopeTone.bg,
                          color: scopeTone.fg,
                          fontWeight: 700
                        }}
                      />
                    </Stack>
                    <Typography
                      variant="caption"
                      sx={{
                        display: 'block',
                        fontFamily: "'JetBrains Mono', monospace",
                        bgcolor: 'var(--wb-primary-tint)',
                        px: 1,
                        py: 0.6,
                        borderRadius: 1.5,
                        color: 'var(--wb-primary-deep)',
                        mb: 0.75
                      }}
                    >
                      {tpl.topology}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55 }}>
                      {pick(tpl.description, locale)}
                    </Typography>
                  </Box>
                );
              })}
            </Box>
          </Box>
        </Stack>
      )}

      {/* 板块 E · ArchUnit 9 条静态红线守卫 */}
      {section === 'archunit' && (
        <Stack spacing={1.25}>
          {filteredArchUnit.map(rule => (
            <Box
              key={rule.ruleName}
              sx={{
                p: 2,
                borderRadius: 3,
                bgcolor: 'var(--wb-surface)',
                border: `1px solid ${googleTokens.outline}`
              }}
            >
              <Stack
                direction="row"
                spacing={1}
                sx={{ alignItems: 'center', mb: 0.75, flexWrap: 'wrap' }}
              >
                <Typography
                  sx={{ fontSize: 14.5, fontWeight: 700, color: 'var(--wb-text-strong)' }}
                >
                  {pick(rule.title, locale)}
                </Typography>
                <Chip
                  size="small"
                  label={rule.ruleName}
                  sx={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: 11.5,
                    bgcolor: 'var(--wb-purple-bg)',
                    color: 'var(--wb-purple-fg)'
                  }}
                />
                <Chip
                  size="small"
                  label={rule.kind === 'archTest' ? '@ArchTest' : '@Test Fixture'}
                  sx={{
                    fontSize: 10.5,
                    bgcolor: 'var(--wb-success-bg)',
                    color: 'var(--wb-success-fg)',
                    fontWeight: 700
                  }}
                />
              </Stack>
              <Typography variant="body2" sx={{ color: 'var(--wb-text-strong)', mb: 0.5 }}>
                <strong>{t('architecture.internals.label.constraint')}：</strong>
                {pick(rule.constraint, locale)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                <strong>{t('architecture.internals.label.prevents')}：</strong>
                {pick(rule.regressionPrevented, locale)}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}

      {/* 板块 F · 内置核心运行时引擎 */}
      {section === 'engines' && (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
            gap: 1.5
          }}
        >
          {filteredEngines.map(engine => (
            <Box
              key={engine.id}
              sx={{
                p: 2,
                borderRadius: 3,
                bgcolor: 'var(--wb-surface)',
                border: `1px solid ${googleTokens.outline}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 0.75
              }}
            >
              <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Chip
                  size="small"
                  icon={<CodeRounded sx={{ fontSize: 13 }} />}
                  label={engine.className}
                  sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, fontWeight: 700 }}
                />
                <Button
                  size="small"
                  onClick={() => onJumpToDiagram(engine.linkedTopicId, engine.linkedNodeId)}
                  sx={{ textTransform: 'none', fontSize: 12, px: 0.75, minWidth: 0 }}
                >
                  {t('architecture.internals.viewInDiagram')}
                </Button>
              </Stack>
              <Typography sx={{ fontSize: 13.5, fontWeight: 600, color: 'var(--wb-info-fg)' }}>
                {pick(engine.role, locale)}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.55, flex: 1 }}>
                {pick(engine.summary, locale)}
              </Typography>
              <Typography
                variant="caption"
                sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'text.secondary' }}
              >
                {engine.packageName}
              </Typography>
            </Box>
          ))}
        </Box>
      )}

      {/* 板块 G · 双库 Flyway 演进与 108 表地图 */}
      {section === 'migrations' && (
        <Stack spacing={1.25}>
          {filteredMigrations.map(item => (
            <Box
              key={item.id}
              sx={{
                p: 2,
                borderRadius: 3,
                bgcolor: 'var(--wb-surface)',
                border: `1px solid ${googleTokens.outline}`
              }}
            >
              <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center', mb: 0.75, flexWrap: 'wrap' }}
              >
                <Chip
                  size="small"
                  label={item.h2Range}
                  sx={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: 11.5,
                    bgcolor: 'var(--wb-primary-softer)',
                    color: 'var(--wb-primary-deep)',
                    fontWeight: 700
                  }}
                />
                <Chip
                  size="small"
                  label={item.pgRange}
                  sx={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: 11.5,
                    bgcolor: 'var(--wb-purple-bg)',
                    color: 'var(--wb-purple-fg)',
                    fontWeight: 700
                  }}
                />
                {item.frozen && (
                  <Chip
                    size="small"
                    label={t('architecture.internals.frozenBadge')}
                    sx={{
                      fontSize: 10.5,
                      bgcolor: 'var(--wb-warning-bg)',
                      color: 'var(--wb-warning-fg)',
                      fontWeight: 700
                    }}
                  />
                )}
                <Typography sx={{ fontSize: 14.5, fontWeight: 700 }}>
                  {pick(item.title, locale)}
                </Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1, lineHeight: 1.55 }}>
                {pick(item.governanceHighlights, locale)}
              </Typography>
              <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {item.keyTables.map(table => (
                  <Chip
                    key={table}
                    size="small"
                    label={table}
                    variant="outlined"
                    sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11 }}
                  />
                ))}
              </Stack>
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}
