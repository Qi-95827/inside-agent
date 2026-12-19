import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { GitCompare } from 'lucide-react';
import type { TeachingCard, TeachingKeyed } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';
import { KeyedText, ShortHashValue } from './KeyedText';

function findSlot(card: TeachingCard, factKey: string, slotName: string): string | null {
  const fact = card.facts.find(candidate => candidate.key === factKey);
  return fact?.slots.find(slot => slot.name === slotName)?.value ?? null;
}

/** S05 的关键操作数不再埋在事实列表里：把期望/实际或实际/上限并列放在首屏。 */
export interface S05OperandCompareView {
  kind: 'CAS' | 'BYTES';
  leftValue: string;
  rightValue: string;
  hideKeys: string[];
}

export function s05OperandCompare(card: TeachingCard): S05OperandCompareView | null {
  if (card.ruleKey !== 'S05') return null;
  const casExpected = findSlot(card, 'teaching.s05.fact.casExpected', 'version');
  const casActual = findSlot(card, 'teaching.s05.fact.casActual', 'version');
  if (casExpected && casActual) {
    return {
      kind: 'CAS',
      leftValue: casExpected,
      rightValue: casActual,
      hideKeys: ['teaching.s05.fact.casExpected', 'teaching.s05.fact.casActual']
    };
  }
  const actualBytes = findSlot(card, 'teaching.s05.fact.byteActual', 'actualBytes');
  const maxBytes = findSlot(card, 'teaching.s05.fact.byteMax', 'maxBytes');
  if (actualBytes && maxBytes) {
    return {
      kind: 'BYTES',
      leftValue: actualBytes,
      rightValue: maxBytes,
      hideKeys: ['teaching.s05.fact.byteActual', 'teaching.s05.fact.byteMax']
    };
  }
  return null;
}

/** 只重排服务端已经给出的事实值；不在客户端计算 PASS、比较结果或新的结论。 */
export function S05OperandCompare({ compare }: { compare: S05OperandCompareView }) {
  const { t } = useI18n();
  const isCas = compare.kind === 'CAS';
  const peers = [compare.leftValue, compare.rightValue];
  const label = (side: 'left' | 'right') =>
    t(
      isCas
        ? side === 'left'
          ? 'teaching.s05.compare.expectedVersion'
          : 'teaching.s05.compare.actualVersion'
        : side === 'left'
          ? 'teaching.s05.compare.actualBytes'
          : 'teaching.s05.compare.maxBytes'
    );

  return (
    <Box
      data-testid="s05-operand-compare"
      sx={{
        mt: 1.5,
        p: { xs: 1.25, sm: 1.5 },
        borderRadius: 2,
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: 'action.hover'
      }}
    >
      <Typography variant="overline" color="text.secondary">
        {t('teaching.s05.comparePanel')}
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 1fr) auto minmax(0, 1fr)' },
          gap: 1,
          alignItems: 'stretch'
        }}
      >
        {(['left', 'right'] as const).map((side, index) => {
          const val = side === 'left' ? compare.leftValue : compare.rightValue;
          return (
            <Box key={side} sx={{ display: 'contents' }}>
              {index === 1 && (
                <Box
                  aria-hidden="true"
                  sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', px: 0.25 }}
                >
                  <Typography variant="caption" color="text.secondary">
                    {t('teaching.s05.compare.vs')}
                  </Typography>
                </Box>
              )}
              <Box
                sx={{
                  minWidth: 0,
                  p: 1.1,
                  borderRadius: 1.5,
                  bgcolor: 'background.paper'
                }}
              >
                <Typography variant="caption" color="text.secondary">
                  {label(side)}
                </Typography>
                {isCas ? (
                  <ShortHashValue value={val} peers={peers} fontSize={12.5} fontWeight={500} />
                ) : (
                  <Typography
                    component="code"
                    sx={{
                      display: 'block',
                      mt: 0.4,
                      fontFamily: googleTokens.mono,
                      fontSize: 20,
                      fontWeight: 650,
                      lineHeight: 1.5,
                      overflowWrap: 'anywhere'
                    }}
                  >
                    {val}
                  </Typography>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

export interface S02AssemblyFlowView {
  role: string | null;
  stages: { key: string; labelKey: string; value: string }[];
  hideKeys: string[];
}

/** 只重排服务端 S02 卡已给出的工具集合事实；不推断缺失阶段或裁剪原因。 */
export function s02AssemblyFlow(card: TeachingCard): S02AssemblyFlowView | null {
  if (card.ruleKey !== 'S02') return null;
  const role = findSlot(card, 'teaching.s02.fact.roleProfile', 'role');
  const stages: S02AssemblyFlowView['stages'] = [];
  const hideKeys: string[] = [];
  const add = (kind: string, labelKey: string, factKey: string) => {
    const value = findSlot(card, factKey, 'tools');
    if (value === null) return;
    stages.push({ key: kind, labelKey, value });
    hideKeys.push(factKey);
  };
  add('declared', 'teaching.s02.flow.declared', 'teaching.s02.fact.declaredTools');
  add('authorized', 'teaching.s02.flow.authorized', 'teaching.s02.fact.roleAuthorizedTools');
  add('effective', 'teaching.s02.flow.effective', 'teaching.s02.fact.effectiveTools');
  add('executed', 'teaching.s02.flow.executed', 'teaching.s02.fact.executedTools');
  if (stages.length === 0) return null;
  if (role !== null) hideKeys.push('teaching.s02.fact.roleProfile');
  return { role, stages, hideKeys };
}

export function S02AssemblyFlow({ flow }: { flow: S02AssemblyFlowView }) {
  const { t } = useI18n();
  return (
    <Box
      data-testid="s02-assembly-flow"
      sx={{ mt: 1.5, p: { xs: 1.25, sm: 1.5 }, borderRadius: 2, bgcolor: 'action.hover' }}
    >
      <Typography variant="subtitle2">{t('teaching.s02.flow.title')}</Typography>
      {flow.role && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
          {t('teaching.s02.flow.role', { role: flow.role })}
        </Typography>
      )}
      <Box
        sx={{
          mt: 1,
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(4, minmax(0, 1fr))' },
          gap: 1
        }}
      >
        {flow.stages.map((stage, index) => (
          <Box
            key={stage.key}
            sx={{
              position: 'relative',
              minWidth: 0,
              p: 1,
              borderRadius: 1.5,
              bgcolor: 'background.paper'
            }}
          >
            <Typography variant="caption" color="text.secondary" component="div">
              {`${index + 1} · ${t(stage.labelKey)}`}
            </Typography>
            <Typography
              component="code"
              variant="body2"
              sx={{
                display: 'block',
                mt: 0.5,
                fontFamily: googleTokens.mono,
                overflowWrap: 'anywhere'
              }}
            >
              {stage.value}
            </Typography>
          </Box>
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        {t('teaching.s02.flow.boundary')}
      </Typography>
    </Box>
  );
}

export interface S08SnapshotGroup {
  id: 'limits' | 'budgets' | 'cost' | 'checkpoint' | 'recovery' | 'other';
  titleKey: string;
  facts: TeachingKeyed[];
}

export interface S08BudgetSnapshotView {
  facts: TeachingKeyed[];
  groups: S08SnapshotGroup[];
  hideKeys: string[];
}

const S08_GROUP_KEYS: Record<Exclude<S08SnapshotGroup['id'], 'other'>, ReadonlySet<string>> = {
  limits: new Set([
    'teaching.s08.fact.runStatus',
    'teaching.s08.fact.maxRounds',
    'teaching.s08.fact.maxTools',
    'teaching.s08.fact.maxSeconds',
    'teaching.s08.fact.maxAgentRounds',
    'teaching.s08.fact.maxAgentTools',
    'teaching.s08.fact.maxPerTool',
    'teaching.s08.fact.maxIdenticalTools',
    'teaching.s08.fact.maxReportedTokens',
    'teaching.s08.fact.stopCauseRecorded',
    'teaching.s08.fact.stopCauseMissing'
  ]),
  budgets: new Set(['teaching.s08.fact.roleBudgets', 'teaching.s08.fact.toolBudgets']),
  cost: new Set([
    'teaching.s08.fact.costLimitCumulative',
    'teaching.s08.fact.costLedgerBoundary',
    'teaching.s08.fact.costReservationRowsCount',
    'teaching.s08.fact.costReservationRow',
    'teaching.s08.fact.costReservationRowsAbsent',
    'teaching.s08.fact.noCostLedgerEvidence',
    'teaching.s08.fact.noCostOrCheckpointEvidence'
  ]),
  checkpoint: new Set([
    'teaching.s08.fact.checkpointsSavedCount',
    'teaching.s08.fact.checkpointSavedRow',
    'teaching.s08.fact.checkpointSavedBoundary'
  ]),
  recovery: new Set([
    'teaching.s08.fact.recoveryEventCounts',
    'teaching.s08.fact.recoveryEventRow',
    'teaching.s08.fact.recoveryEventsBoundary'
  ])
};

const S08_GROUP_ORDER: { id: S08SnapshotGroup['id']; titleKey: string }[] = [
  { id: 'limits', titleKey: 'teaching.s08.group.limits' },
  { id: 'budgets', titleKey: 'teaching.s08.group.budgets' },
  { id: 'cost', titleKey: 'teaching.s08.group.cost' },
  { id: 'checkpoint', titleKey: 'teaching.s08.group.checkpoint' },
  { id: 'recovery', titleKey: 'teaching.s08.group.recovery' },
  { id: 'other', titleKey: 'teaching.s08.group.other' }
];

function classifyS08Fact(key: string): S08SnapshotGroup['id'] {
  if (S08_GROUP_KEYS.limits.has(key)) return 'limits';
  if (S08_GROUP_KEYS.budgets.has(key)) return 'budgets';
  if (S08_GROUP_KEYS.cost.has(key)) return 'cost';
  if (S08_GROUP_KEYS.checkpoint.has(key)) return 'checkpoint';
  if (S08_GROUP_KEYS.recovery.has(key)) return 'recovery';
  return 'other';
}

/** S08 按服务端 fact key 分组重排为清晰卡片区块，不推算逐次余额或未记录费用，也不丢失任何 fact。 */
export function s08BudgetSnapshot(card: TeachingCard): S08BudgetSnapshotView | null {
  if (card.ruleKey !== 'S08') return null;
  const facts = card.facts.filter(fact => fact.key.startsWith('teaching.s08.fact.'));
  if (facts.length === 0) return null;

  const buckets = new Map<S08SnapshotGroup['id'], TeachingKeyed[]>();
  for (const fact of facts) {
    const groupId = classifyS08Fact(fact.key);
    const list = buckets.get(groupId) ?? [];
    list.push(fact);
    buckets.set(groupId, list);
  }

  const groups: S08SnapshotGroup[] = [];
  for (const meta of S08_GROUP_ORDER) {
    const items = buckets.get(meta.id);
    if (items && items.length > 0) {
      groups.push({ id: meta.id, titleKey: meta.titleKey, facts: items });
    }
  }

  return {
    facts,
    groups,
    hideKeys: Array.from(new Set(facts.map(fact => fact.key)))
  };
}

export function S08BudgetSnapshot({ snapshot }: { snapshot: S08BudgetSnapshotView }) {
  const { t } = useI18n();
  return (
    <Box
      data-testid="s08-budget-snapshot"
      sx={{ mt: 1.5, p: { xs: 1.25, sm: 1.5 }, borderRadius: 2, bgcolor: 'action.hover' }}
    >
      <Typography variant="subtitle2">{t('teaching.s08.snapshot.title')}</Typography>
      <Stack spacing={1} sx={{ mt: 1 }}>
        {snapshot.groups.map(group => (
          <Box
            key={group.id}
            data-testid={`s08-group-${group.id}`}
            sx={{
              p: 1.15,
              borderRadius: 1.5,
              bgcolor: 'background.paper',
              border: '1px solid',
              borderColor: 'divider'
            }}
          >
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontWeight: 650, display: 'block', mb: 0.6 }}
            >
              {t(group.titleKey)}
            </Typography>
            <Stack spacing={0.55} component="ul" sx={{ m: 0, pl: 2.25 }}>
              {group.facts.map((fact, index) => (
                <Typography component="li" variant="body2" key={`${fact.key}:${index}`}>
                  <KeyedText keyed={fact} />
                </Typography>
              ))}
            </Stack>
          </Box>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        {t('teaching.s08.snapshot.caption')}
      </Typography>
    </Box>
  );
}

/** S03 交接链路关系横幅：严禁画伪因果箭头，只呈现服务端已确认的关系状态与派发阶段。 */
export function S03HandoffBanner({ card }: { card: TeachingCard }) {
  const { t } = useI18n();
  if (card.ruleKey !== 'S03') return null;

  const roles = card.materials.map(m => m.role).filter(Boolean);
  const relationKey = `teaching.s03.banner.relation.${card.relation}`;
  const severityColor =
    card.relation === 'CONFLICT'
      ? 'error'
      : card.relation === 'DERIVED_FROM' || card.relation === 'EXACT'
        ? 'primary'
        : 'warning';

  return (
    <Box
      data-testid="s03-handoff-banner"
      sx={{
        mt: 1.5,
        p: { xs: 1.15, sm: 1.35 },
        borderRadius: 2,
        bgcolor: 'action.hover',
        border: '1px solid',
        borderColor: 'divider',
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75
      }}
    >
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Chip size="small" color={severityColor} label={t(`teaching.relation.${card.relation}`)} />
        {card.dispatch && (
          <Chip size="small" variant="outlined" label={t(`teaching.dispatch.${card.dispatch}`)} />
        )}
        {roles.length >= 2 && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontFamily: googleTokens.mono }}
          >
            {`${roles[0]} · ${roles[1]}`}
          </Typography>
        )}
      </Stack>
      <Typography variant="body2">{t(relationKey)}</Typography>
    </Box>
  );
}

const S06_LOCAL_KEYS = new Set([
  'teaching.s06.fact.inputTokens',
  'teaching.s06.fact.prefixBlocks',
  'teaching.s06.fact.localPrefixRatio',
  'teaching.s06.fact.prefixBreak',
  'teaching.s06.fact.prefixFullyMatched',
  'teaching.s06.fact.firstCallNotZero',
  'teaching.s06.fact.prefixNotRecorded'
]);

const S06_COMPACTION_KEYS = new Set([
  'teaching.s06.fact.compactionTier',
  'teaching.s06.fact.contextBudget',
  'teaching.s06.fact.compactionStages',
  'teaching.s06.fact.compactionActions',
  'teaching.s06.fact.segmentBreakdown'
]);

const S06_VENDOR_KEYS = new Set([
  'teaching.s06.fact.vendorCacheHit',
  'teaching.s06.fact.vendorCacheMiss',
  'teaching.s06.fact.vendorCacheWrite',
  'teaching.s06.fact.vendorCacheCountsPartial',
  'teaching.s06.fact.vendorCacheUnreported',
  'teaching.s06.fact.localVendorSeparate'
]);

export interface S06ContextCacheModel {
  localFacts: TeachingKeyed[];
  vendorFacts: TeachingKeyed[];
  compactionFacts: TeachingKeyed[];
  billingSource: string | null;
  hideKeys: string[];
}

/** S06 分栏展示本地前缀诊断、供应商缓存上报及上下文预算与压缩轨迹（缺失保持未上报，不补 0）。 */
export function s06ContextCacheView(card: TeachingCard): S06ContextCacheModel | null {
  if (card.ruleKey !== 'S06') return null;
  const localFacts = card.facts.filter(fact => S06_LOCAL_KEYS.has(fact.key));
  const vendorFacts = card.facts.filter(fact => S06_VENDOR_KEYS.has(fact.key));
  const compactionFacts = card.facts.filter(fact => S06_COMPACTION_KEYS.has(fact.key));
  if (localFacts.length === 0 && vendorFacts.length === 0 && compactionFacts.length === 0) {
    return null;
  }

  const billingSource =
    findSlot(card, 'teaching.s06.fact.vendorCacheHit', 'source') ??
    findSlot(card, 'teaching.s06.fact.vendorCacheMiss', 'source') ??
    findSlot(card, 'teaching.s06.fact.vendorCacheWrite', 'source') ??
    findSlot(card, 'teaching.s06.fact.vendorCacheUnreported', 'source');

  const hideKeys = Array.from(
    new Set([
      ...localFacts.map(f => f.key),
      ...vendorFacts.map(f => f.key),
      ...compactionFacts.map(f => f.key)
    ])
  );
  return { localFacts, vendorFacts, compactionFacts, billingSource, hideKeys };
}

export function S06ContextCacheView({
  model,
  canCompareRound = false,
  onOpenCompareRound
}: {
  model: S06ContextCacheModel;
  canCompareRound?: boolean;
  onOpenCompareRound?: () => void;
}) {
  const { t } = useI18n();
  return (
    <Box
      data-testid="s06-context-cache"
      sx={{ mt: 1.5, p: { xs: 1.25, sm: 1.5 }, borderRadius: 2, bgcolor: 'action.hover' }}
    >
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{ alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between' }}
      >
        <Typography variant="subtitle2">{t('teaching.s06.view.title')}</Typography>
        {canCompareRound && onOpenCompareRound && (
          <Button
            size="small"
            variant="outlined"
            startIcon={<GitCompare size={14} />}
            onClick={onOpenCompareRound}
            data-testid="s06-open-compare-round"
            sx={{ minHeight: 36, borderRadius: '10px' }}
          >
            {t('teaching.s06.view.comparePrevRound')}
          </Button>
        )}
      </Stack>

      <Box
        sx={{
          mt: 1,
          display: 'grid',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' },
          gap: 1
        }}
      >
        <Box
          sx={{
            p: 1.15,
            borderRadius: 1.5,
            bgcolor: 'background.paper',
            border: '1px solid',
            borderColor: 'divider'
          }}
        >
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontWeight: 650, display: 'block', mb: 0.6 }}
          >
            {t('teaching.s06.view.localTitle')}
          </Typography>
          {model.localFacts.length > 0 ? (
            <Stack spacing={0.55} component="ul" sx={{ m: 0, pl: 2.25 }}>
              {model.localFacts.map((fact, idx) => (
                <Typography component="li" variant="body2" key={`${fact.key}:${idx}`}>
                  <KeyedText keyed={fact} />
                </Typography>
              ))}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {t('teaching.s06.view.unreported')}
            </Typography>
          )}
        </Box>

        <Box
          sx={{
            p: 1.15,
            borderRadius: 1.5,
            bgcolor: 'background.paper',
            border: '1px solid',
            borderColor: 'divider'
          }}
        >
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontWeight: 650, display: 'block', mb: 0.6 }}
          >
            {t('teaching.s06.view.vendorTitle')}
            {model.billingSource
              ? ` · ${model.billingSource}`
              : ` · ${t('teaching.s06.view.unreported')}`}
          </Typography>
          {model.vendorFacts.length > 0 ? (
            <Stack spacing={0.55} component="ul" sx={{ m: 0, pl: 2.25 }}>
              {model.vendorFacts.map((fact, idx) => (
                <Typography component="li" variant="body2" key={`${fact.key}:${idx}`}>
                  <KeyedText keyed={fact} />
                </Typography>
              ))}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {t('teaching.s06.view.unreported')}
            </Typography>
          )}
        </Box>
      </Box>

      {model.compactionFacts.length > 0 && (
        <Box
          data-testid="s06-compaction-section"
          sx={{
            mt: 1,
            p: 1.15,
            borderRadius: 1.5,
            bgcolor: 'background.paper',
            border: '1px solid',
            borderColor: 'divider'
          }}
        >
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontWeight: 650, display: 'block', mb: 0.6 }}
          >
            {t('teaching.s06.group.compaction')}
          </Typography>
          <Stack spacing={0.55} component="ul" sx={{ m: 0, pl: 2.25 }}>
            {model.compactionFacts.map((fact, idx) => (
              <Typography component="li" variant="body2" key={`${fact.key}:${idx}`}>
                <KeyedText keyed={fact} />
              </Typography>
            ))}
          </Stack>
        </Box>
      )}
    </Box>
  );
}

export interface GroupedMechanismModel {
  groups: { id: string; titleKey: string; facts: TeachingKeyed[] }[];
  hideKeys: string[];
}

function buildGroupedModel(
  card: TeachingCard,
  ruleKey: 'S01' | 'S07' | 'S09',
  definitions: { id: string; titleKey: string; keys: ReadonlySet<string> }[]
): GroupedMechanismModel | null {
  if (card.ruleKey !== ruleKey) return null;
  const groups: GroupedMechanismModel['groups'] = [];
  const hideKeys: string[] = [];
  for (const def of definitions) {
    const matched = card.facts.filter(fact => def.keys.has(fact.key));
    if (matched.length > 0) {
      groups.push({ id: def.id, titleKey: def.titleKey, facts: matched });
      for (const item of matched) hideKeys.push(item.key);
    }
  }
  if (groups.length === 0) return null;
  return { groups, hideKeys: Array.from(new Set(hideKeys)) };
}

export function s01ScheduleView(card: TeachingCard): GroupedMechanismModel | null {
  return buildGroupedModel(card, 'S01', [
    {
      id: 'nodeState',
      titleKey: 'teaching.s01.group.nodeState',
      keys: new Set(['teaching.s01.fact.nodeStatus', 'teaching.s01.fact.pendingMeaning'])
    },
    {
      id: 'dependencies',
      titleKey: 'teaching.s01.group.dependencies',
      keys: new Set([
        'teaching.s01.fact.directDependencies',
        'teaching.s01.fact.noDependencies',
        'teaching.s01.fact.dependencyStatus',
        'teaching.s01.fact.noOrderConstraint'
      ])
    }
  ]);
}

export function s07MemoryView(card: TeachingCard): GroupedMechanismModel | null {
  return buildGroupedModel(card, 'S07', [
    {
      id: 'identity',
      titleKey: 'teaching.s07.group.identity',
      keys: new Set([
        'teaching.s07.fact.memoryId',
        'teaching.s07.fact.memoryTypeVersion',
        'teaching.s07.fact.memoryInjectedFromAdapter',
        'teaching.s07.fact.contentExcerpt'
      ])
    },
    {
      id: 'recall',
      titleKey: 'teaching.s07.group.recall',
      keys: new Set([
        'teaching.s07.fact.memoryScore',
        'teaching.s07.fact.memoryRecallReason',
        'teaching.s07.fact.memoryReasonNotRecorded',
        'teaching.s07.fact.otherMemoryMatches'
      ])
    },
    {
      id: 'candidates',
      titleKey: 'teaching.s07.group.candidates',
      keys: new Set(['teaching.s07.fact.candidateSummary', 'teaching.s07.fact.droppedCandidateRow'])
    }
  ]);
}

export function s09SubagentView(card: TeachingCard): GroupedMechanismModel | null {
  return buildGroupedModel(card, 'S09', [
    {
      id: 'dispatch',
      titleKey: 'teaching.s09.group.dispatch',
      keys: new Set([
        'teaching.s09.fact.subagentCall',
        'teaching.s09.fact.status',
        'teaching.s09.fact.depth',
        'teaching.s09.fact.purpose',
        'teaching.s09.fact.purposeMissing',
        'teaching.s09.fact.toolCalls',
        'teaching.s09.fact.grantedTools'
      ])
    },
    {
      id: 'metering',
      titleKey: 'teaching.s09.group.metering',
      keys: new Set([
        'teaching.s09.fact.parentSavedEstimate',
        'teaching.s09.fact.subagentTokens',
        'teaching.s09.fact.subagentCost',
        'teaching.s09.fact.reliabilityBoundary'
      ])
    },
    {
      id: 'boundary',
      titleKey: 'teaching.s09.group.boundary',
      keys: new Set([
        'teaching.s09.fact.inputExcerpt',
        'teaching.s09.fact.outputExcerpt',
        'teaching.s09.fact.parentAdoptionObserved',
        'teaching.s09.fact.parentAdoptionUnverified'
      ])
    }
  ]);
}

function GroupedMechanismCard({
  testId,
  titleKey,
  model
}: {
  testId: string;
  titleKey: string;
  model: GroupedMechanismModel;
}) {
  const { t } = useI18n();
  return (
    <Box
      data-testid={testId}
      sx={{ mt: 1.5, p: { xs: 1.25, sm: 1.5 }, borderRadius: 2, bgcolor: 'action.hover' }}
    >
      <Typography variant="subtitle2">{t(titleKey)}</Typography>
      <Box
        sx={{
          mt: 1,
          display: 'grid',
          gridTemplateColumns: {
            xs: 'minmax(0, 1fr)',
            sm: model.groups.length > 1 ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)'
          },
          gap: 1
        }}
      >
        {model.groups.map(group => (
          <Box
            key={group.id}
            sx={{
              p: 1.15,
              borderRadius: 1.5,
              bgcolor: 'background.paper',
              border: '1px solid',
              borderColor: 'divider'
            }}
          >
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontWeight: 650, display: 'block', mb: 0.6 }}
            >
              {t(group.titleKey)}
            </Typography>
            <Stack spacing={0.55} component="ul" sx={{ m: 0, pl: 2.25 }}>
              {group.facts.map((fact, idx) => (
                <Typography component="li" variant="body2" key={`${fact.key}:${idx}`}>
                  <KeyedText keyed={fact} />
                </Typography>
              ))}
            </Stack>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export function S01ScheduleView({ model }: { model: GroupedMechanismModel }) {
  return (
    <GroupedMechanismCard
      testId="s01-schedule-view"
      titleKey="teaching.s01.group.title"
      model={model}
    />
  );
}

export function S07MemoryView({ model }: { model: GroupedMechanismModel }) {
  return (
    <GroupedMechanismCard
      testId="s07-memory-view"
      titleKey="teaching.s07.group.title"
      model={model}
    />
  );
}

export function S09SubagentView({ model }: { model: GroupedMechanismModel }) {
  return (
    <GroupedMechanismCard
      testId="s09-subagent-view"
      titleKey="teaching.s09.group.title"
      model={model}
    />
  );
}
