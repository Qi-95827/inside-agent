import { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  Collapse,
  Divider,
  Stack,
  Typography
} from '@mui/material';
import { ArrowLeft, ArrowRight, Code2, Layers, ShieldAlert } from 'lucide-react';
import type {
  ContextDetailsView,
  MechanismOccurrenceRef,
  RunMechanismIndex,
  RunMechanismItem
} from '../../api/reader';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import { teachingTitle } from './teaching';
import { MODULE_DOC_META } from './readerCopy';

interface Props {
  index: RunMechanismIndex | null;
  loading: boolean;
  actions?: import('../../api/reader').ReaderActionSummary[];
  currentId?: string | null;
  initialTopicKey?: string | null;
  onJumpToAction: (actionId: string) => void;
  onBackToStep: () => void;
}

const GROUP_ORDER: { groupKey: string; modules: string[] }[] = [
  {
    groupKey: 'reader.mechGroup.orchestration',
    modules: ['module.workflow_scheduler', 'module.agent_assembly', 'module.handoff']
  },
  {
    groupKey: 'reader.mechGroup.execution',
    modules: ['module.controlled_model', 'module.tool_gateway', 'module.context_assembly']
  },
  {
    groupKey: 'reader.mechGroup.resilience',
    modules: ['module.memory_retrieval', 'module.budget_recovery', 'module.subagent_skills']
  }
];

const segmentColors: Record<string, string> = {
  SYSTEM: 'primary',
  SKILLS: 'error-accent',
  MEMORY: 'success-accent',
  HANDOFF: 'purple-accent',
  TOOL_OUTPUTS: 'warning-accent',
  HISTORY: 'text-secondary'
};
const segmentColor = (name: string) => 'var(--wb-' + (segmentColors[name] ?? 'primary') + ')';
export function ContextDetailsPanel({ details }: { details: ContextDetailsView }) {
  const { t } = useI18n();

  const segmentEntries: { name: string; value: number }[] = useMemo(() => {
    if (!details.segments) return [];
    if (Array.isArray(details.segments)) {
      return details.segments.map(s => ({
        name: s.label || s.segment,
        value: Number(s.tokens ?? s.bytes ?? 0)
      }));
    }
    return Object.entries(details.segments).map(([k, v]) => ({
      name: k,
      value: Number(v ?? 0)
    }));
  }, [details.segments]);

  const totalSeg = segmentEntries.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  const comp = details.compactionStages;
  const prefix = details.prefixAnalysis;
  const count = prefix?.blockNames?.length ?? 0;
  const ratio = prefix?.localPrefixHitRatio;
  const matches =
    ratio != null && ratio >= 0 && ratio <= 1 && count && Number.isInteger(count * ratio)
      ? count * ratio
      : null;
  const vendor = details.vendorCacheUsage;

  return (
    <Stack spacing={1.75} data-testid="mechanism-context-details">
      {/* 1. 六段上下文组成 */}
      {segmentEntries.length > 0 && (
        <Box
          sx={{
            p: 1.75,
            borderRadius: '12px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`
          }}
        >
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}
          >
            <Typography variant="subtitle2" sx={{ fontSize: 13, fontWeight: 600 }}>
              {t('reader.contextSegmentsTitle')}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {details.totalSentTokens ?? totalSeg}
              {details.budgetTokens ? ` / ${details.budgetTokens} tokens` : ' tokens'}
            </Typography>
          </Stack>

          {/* 比例条只对同一组估算值归一，精确数量始终随图例展示。 */}
          <Box
            aria-hidden
            sx={{
              display: 'flex',
              height: 13,
              overflow: 'hidden',
              borderRadius: '6px',
              my: 1.6,
              bgcolor: 'var(--wb-hover)'
            }}
          >
            {segmentEntries
              .filter(seg => seg.value > 0)
              .map(seg => (
                <Box
                  key={seg.name}
                  sx={{
                    flexGrow: seg.value,
                    bgcolor: segmentColor(seg.name),
                    '& + div': { borderLeft: '2px solid var(--wb-surface)' }
                  }}
                />
              ))}
          </Box>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 180px),1fr))',
              gap: 1.25,
              columnGap: 3
            }}
          >
            {segmentEntries.map(seg => {
              const label = 'context.segment.' + seg.name;
              const pct = totalSeg > 0 ? Math.round((seg.value * 100) / totalSeg) : null;
              return (
                <Box
                  key={seg.name}
                  title={seg.name}
                  sx={{
                    display: 'flex',
                    gap: 0.85,
                    alignItems: 'center',
                    fontSize: 12.5,
                    color: 'var(--wb-text-secondary)',
                    fontVariantNumeric: 'tabular-nums'
                  }}
                >
                  <Box
                    aria-hidden
                    sx={{
                      width: 9,
                      height: 9,
                      flexShrink: 0,
                      borderRadius: '3px',
                      bgcolor: seg.value ? segmentColor(seg.name) : 'var(--wb-outline)'
                    }}
                  />
                  <Box sx={{ flex: 1 }}>{t(label) === label ? seg.name : t(label)}</Box>
                  <Box sx={{ fontWeight: 600, color: 'var(--wb-text)' }}>{seg.value}</Box>
                  <Box sx={{ minWidth: '4ch', textAlign: 'right' }}>
                    {pct === null ? '—' : pct + '%'}
                  </Box>
                </Box>
              );
            })}
          </Box>
        </Box>
      )}

      {details.appliedTier === 'L0_OBSERVE_ONLY' && (
        <Box
          component="details"
          sx={{
            color: 'var(--wb-text-secondary)',
            fontSize: 13,
            '& summary': { cursor: 'pointer', py: 0.75 }
          }}
        >
          <summary>{t('learn.noCompaction')}</summary>
          <Stack direction="row" sx={{ pt: 0.75, flexWrap: 'wrap', gap: 1.5 }}>
            {comp?.tokensBefore != null && (
              <span>{t('learn.beforeBudget', { n: comp.tokensBefore })}</span>
            )}
            {typeof details.totalEstimatedTokens === 'number' && (
              <span>{t('learn.afterBudget', { n: details.totalEstimatedTokens })}</span>
            )}
            {comp?.offloadCount != null && (
              <span>{t('reader.offloadCount', { count: comp.offloadCount })}</span>
            )}
            {comp?.mergedMessageCount != null && (
              <span>{t('reader.mergedMessages', { count: comp.mergedMessageCount })}</span>
            )}
          </Stack>
        </Box>
      )}
      {/* 2. L0/L1/L2/L3 分级压缩与卸载 */}
      {comp && details.appliedTier !== 'L0_OBSERVE_ONLY' && (
        <Box
          sx={{
            p: 1.75,
            borderRadius: '12px',
            border: `1px solid ${googleTokens.outline}`
          }}
        >
          <Typography variant="subtitle2" sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>
            {t('reader.compactionTitle')}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
            {comp.tier && <Chip size="small" label={t('reader.reaction.' + comp.tier)} />}
            {comp.tokensBefore !== undefined && (
              <Chip
                size="small"
                label={t('learn.beforeBudget', { n: comp.tokensBefore })}
                sx={{ fontVariantNumeric: 'tabular-nums' }}
              />
            )}
            {comp.tokensAfterL1 !== undefined && (
              <Chip
                size="small"
                label={`L1: ${comp.tokensAfterL1}`}
                sx={{ fontVariantNumeric: 'tabular-nums' }}
              />
            )}
            {comp.tokensAfterL2 !== undefined && (
              <Chip
                size="small"
                label={`L2: ${comp.tokensAfterL2}`}
                sx={{ fontVariantNumeric: 'tabular-nums' }}
              />
            )}
            {typeof details.totalEstimatedTokens === 'number' && (
              <Chip
                size="small"
                label={t('learn.afterBudget', { n: details.totalEstimatedTokens })}
              />
            )}
            {comp.offloadCount !== undefined && (
              <Chip size="small" label={t('reader.offloadCount', { count: comp.offloadCount })} />
            )}
            {comp.mergedMessageCount !== undefined && (
              <Chip
                size="small"
                label={t('reader.mergedMessages', { count: comp.mergedMessageCount })}
              />
            )}
          </Stack>
          {(comp.protectedToolCallIds?.length ?? 0) > 0 && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.75, fontFamily: googleTokens.mono }}
            >
              {t('reader.protectedToolCalls')}: {comp.protectedToolCallIds?.join(', ')}
            </Typography>
          )}
        </Box>
      )}

      {/* 3. 前缀四块对齐与 4. 厂商实际缓存命中（严格分离） */}
      {(prefix || vendor) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
          {prefix && (
            <Box
              sx={{
                flex: 1,
                p: 1.5,
                borderRadius: '12px',
                border: `1px solid ${googleTokens.outline}`
              }}
            >
              <Typography variant="subtitle2" sx={{ fontSize: 13, fontWeight: 600 }}>
                {t('reader.prefixFourBlocksTitle')}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.35 }}
              >
                {matches == null
                  ? t('learn.noPrefix')
                  : t('learn.prefixBlocks', { n: matches, total: count })}
              </Typography>
              {(prefix.blockNames?.length ?? 0) > 0 && (
                <Stack
                  direction="row"
                  spacing={0.5}
                  sx={{ mt: 0.75, flexWrap: 'wrap', rowGap: 0.5 }}
                >
                  {prefix.blockNames?.map((name, idx) => {
                    const broken = matches !== null && idx >= matches;
                    return (
                      <Chip
                        key={name}
                        size="small"

                        variant="outlined"
                        label={`${idx + 1}. ${name}`}
                        sx={{
                          height: 24,
                          fontSize: 11,
                          borderRadius: '7px',
                          ...(matches !== null && !broken
                            ? {
                                color: 'var(--wb-success-fg)',
                                borderColor: 'var(--wb-success-border)',
                                bgcolor: 'var(--wb-success-bg)'
                              }
                            : matches === idx
                              ? {
                                  color: 'var(--wb-warning-fg)',
                                  borderColor: 'var(--wb-warning-border)',
                                  bgcolor: 'var(--wb-warning-bg)'
                                }
                              : {})
                        }}
                      />
                    );
                  })}
                </Stack>
              )}
            </Box>
          )}

          {vendor && (
            <Box
              sx={{
                flex: 1,
                p: 1.5,
                borderRadius: '12px',
                border: `1px solid ${googleTokens.outline}`
              }}
            >
              <Typography variant="subtitle2" sx={{ fontSize: 13, fontWeight: 600 }}>
                {t('reader.vendorCacheTitle')}
              </Typography>
              {vendor.status === 'REPORTED' ? (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mt: 0.35, fontVariantNumeric: 'tabular-nums' }}
                >
                  {t('learn.cache', {
                    hit: vendor.hitTokens ?? '—',
                    miss: vendor.missTokens ?? '—',
                    write: vendor.writeTokens ?? '—'
                  })}
                </Typography>
              ) : (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mt: 0.35 }}
                >
                  {t('reader.vendorCacheUnreported')}
                </Typography>
              )}
            </Box>
          )}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * 九大 Harness 机制主从索引视图（对齐 Figma F09 与 54:2513）。
 */
export default function MechanismIndexView({
  index,
  loading,
  actions = [],
  currentId,
  initialTopicKey,
  onJumpToAction,
  onBackToStep
}: Props) {
  const { t } = useI18n();
  const actionMap = useMemo(() => new Map(actions.map(a => [a.actionId, a])), [actions]);
  const items = useMemo(() => index?.items ?? [], [index?.items]);
  const [selectedTopic, setSelectedTopic] = useState<string>(
    initialTopicKey || items[0]?.definition.topicKey || ''
  );
  const [sourceOpen, setSourceOpen] = useState(false);

  const activeItem: RunMechanismItem | null = useMemo(() => {
    if (items.length === 0) return null;
    return items.find(i => i.definition.topicKey === selectedTopic) ?? items[0];
  }, [items, selectedTopic]);

  const docMeta = activeItem ? MODULE_DOC_META[activeItem.definition.moduleKey] : null;

  const groupedItems = useMemo(() => {
    const used = new Set<string>();
    const groups = GROUP_ORDER.map(g => {
      const list = items.filter(i => g.modules.includes(i.definition.moduleKey));
      list.forEach(i => used.add(i.definition.topicKey));
      return { groupKey: g.groupKey, list };
    }).filter(g => g.list.length > 0);
    const rest = items.filter(i => !used.has(i.definition.topicKey));
    if (rest.length > 0) {
      groups.push({ groupKey: 'reader.mechGroup.other', list: rest });
    }
    return groups;
  }, [items]);

  if (loading && items.length === 0) {
    return (
      <Box sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant="body2" color="text.secondary">
          {t('reader.loadingMechanisms')}
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      data-testid="mechanism-index-master-detail"
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: '320px 1fr' },
        gap: 2,
        alignItems: 'start'
      }}
    >
      {/* 左侧主清单 */}
      <Box
        sx={{
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          borderRadius: '16px',
          p: 1.75
        }}
      >
        <Typography sx={{ fontSize: 14, fontWeight: 600, mb: 1.25, px: 0.5 }}>
          {t('reader.mechanismsListTitle')}
        </Typography>

        <Stack spacing={1.5}>
          {groupedItems.map(group => (
            <Box key={group.groupKey}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ px: 0.75, fontWeight: 600, display: 'block', mb: 0.5 }}
              >
                {t(group.groupKey)}
              </Typography>
              <Stack spacing={0.5}>
                {group.list.map(item => {
                  const selected = activeItem?.definition.topicKey === item.definition.topicKey;
                  const obsCount = item.occurrences.length;
                  const chipColor =
                    item.availability === 'OBSERVED'
                      ? 'primary'
                      : item.availability === 'DISABLED'
                        ? 'default'
                        : 'warning';
                  return (
                    <ButtonBase
                      key={item.definition.topicKey}
                      onClick={() => {
                        setSelectedTopic(item.definition.topicKey);
                        setSourceOpen(false);
                      }}
                      data-testid={`mech-nav-${item.definition.topicKey}`}
                      sx={{
                        width: '100%',
                        textAlign: 'left',
                        p: 1.15,
                        borderRadius: '12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 1,
                        bgcolor: selected ? 'var(--ia-accent-soft)' : 'transparent',
                        border: `1px solid ${selected ? 'var(--ia-accent-main)' : 'transparent'}`,
                        '&:hover': {
                          bgcolor: selected ? 'var(--ia-accent-soft)' : 'var(--wb-hover)'
                        }
                      }}
                    >
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography
                          sx={{
                            fontSize: 13.5,
                            lineHeight: 1.35,
                            fontWeight: selected ? 600 : 500,
                            color: selected ? 'var(--ia-accent-main)' : 'var(--ia-text-primary)'
                          }}
                        >
                          {item.definition.title}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: 'block', wordBreak: 'break-word' }}
                        >
                          {item.definition.moduleKey}
                        </Typography>
                      </Box>
                      <Chip
                        size="small"
                        color={chipColor}
                        variant={item.availability === 'OBSERVED' ? 'filled' : 'outlined'}
                        label={obsCount > 0 ? String(obsCount) : item.availability}
                        sx={{ height: 20, fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}
                      />
                    </ButtonBase>
                  );
                })}
              </Stack>
            </Box>
          ))}
        </Stack>
      </Box>

      {/* 右侧机制详情与真实实例 */}
      {activeItem && (
        <Box
          data-testid="mechanism-detail-panel"
          sx={{
            bgcolor: 'var(--wb-surface)',
            border: `1px solid ${googleTokens.outline}`,
            borderRadius: '16px',
            p: { xs: 2, sm: 3 },
            boxShadow: 'var(--wb-shadow-sm)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2
          }}
        >
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Layers size={18} />
              <Typography component="h2" sx={{ fontSize: 19, fontWeight: 600 }}>
                {activeItem.definition.title}
              </Typography>
            </Stack>
            <Chip
              size="small"
              color={activeItem.availability === 'OBSERVED' ? 'primary' : 'default'}
              label={activeItem.availability}
            />
          </Stack>

          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.6 }}>
            {activeItem.definition.why}
          </Typography>

          {activeItem.statusReason && (
            <Alert severity={activeItem.availability === 'OBSERVED' ? 'info' : 'warning'}>
              {activeItem.statusReason}
            </Alert>
          )}

          {/* 局限与参考源码 */}
          <Box
            sx={{
              p: 1.5,
              borderRadius: '12px',
              bgcolor: 'var(--wb-surface-subtle)',
              border: `1px solid ${googleTokens.outline}`
            }}
          >
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.5 }}>
              <ShieldAlert size={14} />
              <Typography variant="caption" sx={{ fontWeight: 600 }}>
                {t('reader.limitsAndUncertainty')}
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
              {activeItem.definition.limits}
            </Typography>
            <Box sx={{ mt: 1 }}>
              <Button
                size="small"
                variant="text"
                startIcon={<Code2 size={14} />}
                onClick={() => setSourceOpen(v => !v)}
                data-testid="mechanism-source-toggle"
                sx={{ fontFamily: googleTokens.mono, fontSize: 12, textTransform: 'none' }}
              >
                {activeItem.definition.sourceSymbol}
              </Button>
              <Collapse in={sourceOpen}>
                <Box
                  sx={{
                    mt: 0.75,
                    p: 1.25,
                    borderRadius: '10px',
                    bgcolor: 'var(--wb-surface)',
                    border: `1px solid ${googleTokens.outline}`
                  }}
                >
                  {docMeta && (
                    <>
                      <Typography
                        variant="caption"
                        sx={{ display: 'block', fontFamily: googleTokens.mono, mb: 0.4 }}
                      >
                        {docMeta.sourceFile}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t(docMeta.sourceNoteKey)}
                      </Typography>
                    </>
                  )}
                </Box>
              </Collapse>
            </Box>
          </Box>

          <Divider />

          {/* 本次运行真实实例列表 */}
          <Box>
            <Typography sx={{ fontSize: 14, fontWeight: 600, mb: 1 }}>
              {t('reader.mechanismOccurrencesTitle', { count: activeItem.occurrences.length })}
            </Typography>
            {activeItem.occurrences.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t('reader.mechanismNoOccurrences')}
              </Typography>
            ) : (
              <Stack spacing={1.25}>
                {activeItem.occurrences.map((occ: MechanismOccurrenceRef, idx: number) => (
                  <Box
                    key={occ.occurrenceId}
                    aria-current={occ.actionId === currentId ? 'step' : undefined}
                    sx={{
                      bgcolor: occ.actionId === currentId ? 'action.selected' : undefined,
                      p: 1.5,
                      borderRadius: '12px',
                      border: `1px solid ${googleTokens.outline}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 1
                    }}
                  >
                    <Stack
                      direction="row"
                      sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}
                    >
                      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                        #{idx + 1} ·{' '}
                        {(() => {
                          const key = `reader.reaction.${occ.reactionKey}`;
                          const label = t(key);
                          return label === key ? occ.reactionKey : label;
                        })()}
                      </Typography>
                      <Button
                        size="small"
                        variant="outlined"
                        endIcon={<ArrowRight size={13} />}
                        onClick={() => onJumpToAction(occ.actionId)}
                        data-testid={`mech-jump-${occ.actionId}`}
                        sx={{ borderRadius: '9999px', fontSize: 12 }}
                      >
                        {t('reader.jumpToStep')}
                      </Button>
                    </Stack>
                    {(() => {
                      const action = actionMap.get(occ.actionId);
                      if (!action) return null;
                      const args = action.args;
                      return (
                        <Box>
                          <Typography variant="body2">{teachingTitle(action, t)}</Typography>
                          {activeItem.definition.moduleKey === 'module.budget' && (
                            <Typography variant="caption">
                              {t('learn.usage', {
                                input: args.inputTokens ?? '—',
                                output: args.outputTokens ?? '—'
                              })}
                            </Typography>
                          )}
                          {Array.isArray(args.assembledTools) && (
                            <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>
                              {args.assembledTools.join(' · ')}
                            </Typography>
                          )}
                        </Box>
                      );
                    })()}
                    {occ.contextDetails && Object.keys(occ.contextDetails).length > 0 && (
                      <ContextDetailsPanel details={occ.contextDetails} />
                    )}
                  </Box>
                ))}
              </Stack>
            )}
          </Box>

          {/* 底部返回原阅读位置 */}
          <Stack direction="row" sx={{ pt: 1, borderTop: `1px solid ${googleTokens.outline}` }}>
            <Button
              size="small"
              variant="text"
              startIcon={<ArrowLeft size={14} />}
              onClick={onBackToStep}
              data-testid="mech-back-to-step"
            >
              {t('reader.backToPreviousStep')}
            </Button>
          </Stack>
        </Box>
      )}
    </Box>
  );
}
