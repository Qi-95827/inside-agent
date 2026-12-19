import { useMemo, type ReactNode } from 'react';
import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import type { TeachingBasis, TeachingCard, TeachingMaterial } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { KeyedText } from './KeyedText';
import { MaterialPreviewCard, type TeachingMaterialOpenRequest } from './MaterialPreviewCard';
import { WriteInlineDiffSection } from './WriteInlineDiffSection';
import {
  S01ScheduleView,
  S02AssemblyFlow,
  S03HandoffBanner,
  S05OperandCompare,
  S06ContextCacheView,
  S07MemoryView,
  S08BudgetSnapshot,
  S09SubagentView,
  s01ScheduleView,
  s02AssemblyFlow,
  s05OperandCompare,
  s06ContextCacheView,
  s07MemoryView,
  s08BudgetSnapshot,
  s09SubagentView
} from './MechanismViews';

interface TeachingCardSectionProps {
  runId?: string;
  card: TeachingCard;
  revealGuidance: boolean;
  cardLoading: boolean;
  cardProblem: 'INVALID' | 'ERROR' | null;
  basesById: ReadonlyMap<string, TeachingBasis>;
  highlightSet: ReadonlySet<string>;
  canCompareRound: boolean;
  onOpenCompareRound?: () => void;
  onOpenMaterial: (
    request: TeachingMaterialOpenRequest,
    trigger?: HTMLButtonElement | null
  ) => void;
  onOpenAction: (actionId: string) => void;
  onExperiment?: (experiment: 'E01' | 'E02', actionId: string) => void;
  /** 首屏黄金位插槽：紧贴材料对照与机制专项对比区下方渲染问题/等权选项或反馈区。 */
  promptSlot?: ReactNode;
}

/** 教学主卡展示区：标题、引导标签、材料对照网格、机制专项视图、问题/反馈插槽、其余事实与边界。 */
export function TeachingCardSection({
  runId,
  card,
  revealGuidance,
  cardLoading,
  cardProblem,
  basesById,
  highlightSet,
  canCompareRound,
  onOpenCompareRound,
  onOpenMaterial,
  onOpenAction,
  onExperiment,
  promptSlot
}: TeachingCardSectionProps) {
  const { t } = useI18n();
  const s05Compare = s05OperandCompare(card);
  const s02Flow = s02AssemblyFlow(card);
  const s08Snapshot = s08BudgetSnapshot(card);
  const s06Cache = s06ContextCacheView(card);
  const s01Schedule = s01ScheduleView(card);
  const s07Memory = s07MemoryView(card);
  const s09Subagent = s09SubagentView(card);

  const hiddenFactKeys = useMemo(
    () =>
      new Set([
        ...(s05Compare?.hideKeys ?? []),
        ...(s02Flow?.hideKeys ?? []),
        ...(s08Snapshot?.hideKeys ?? []),
        ...(s06Cache?.hideKeys ?? []),
        ...(s01Schedule?.hideKeys ?? []),
        ...(s07Memory?.hideKeys ?? []),
        ...(s09Subagent?.hideKeys ?? [])
      ]),
    [s05Compare, s02Flow, s08Snapshot, s06Cache, s01Schedule, s07Memory, s09Subagent]
  );

  // 未被任何专项视图渲染的 fact 一律留在 visibleFacts 中，绝不吞掉任何服务端事实。
  const visibleFacts = card.facts.filter(fact => !hiddenFactKeys.has(fact.key));

  // W01 / V01 / S05 且存在至少两条不同 recordId@revision 的材料时，提供默认折叠的原位 Before/After 行级 Diff
  const inlineDiffRefs = useMemo(() => {
    if (!runId) return null;
    if (card.ruleKey !== 'W01' && card.ruleKey !== 'V01' && card.ruleKey !== 'S05') return null;

    const extractRef = (mat: TeachingMaterial) => {
      const anchor = mat.basisIds
        .map(id => basesById.get(id))
        .find(b => b?.anchor?.recordId)?.anchor;
      return anchor?.recordId
        ? {
            recordId: anchor.recordId,
            revision: anchor.revision,
            blockId: anchor.blockId ?? null
          }
        : null;
    };

    const beforeMat = card.materials.find(
      m => m.caption.key === 'teaching.material.writeBeforeFile'
    );
    const afterMat = card.materials.find(
      m => m.caption.key === 'teaching.material.writeAfterSubmit'
    );
    if (beforeMat && afterMat) {
      const bRef = extractRef(beforeMat);
      const aRef = extractRef(afterMat);
      if (
        bRef &&
        aRef &&
        `${bRef.recordId}@${bRef.revision}` !== `${aRef.recordId}@${aRef.revision}`
      ) {
        return { beforeRef: bRef, afterRef: aRef };
      }
    }

    const seen = new Set<string>();
    const refs: { recordId: string; revision: number; blockId?: string | null }[] = [];
    for (const mat of card.materials) {
      const ref = extractRef(mat);
      if (!ref) continue;
      const key = `${ref.recordId}@${ref.revision}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push(ref);
      if (refs.length >= 2) break;
    }
    return refs.length >= 2 ? { beforeRef: refs[0], afterRef: refs[1] } : null;
  }, [runId, card.ruleKey, card.materials, basesById]);

  return (
    <Box data-testid="teaching-card" data-card-id={card.cardId}>
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 0.75, mb: 1 }}
      >
        <Typography component="h4" sx={{ m: 0, fontSize: 18, fontWeight: 650, minWidth: 0 }}>
          <KeyedText keyed={card.title} />
        </Typography>
        {cardLoading && <CircularProgress size={15} aria-label={t('teaching.ui.loadingCard')} />}
        {cardProblem && (
          <Typography variant="caption" color="warning.main">
            {t(`teaching.ui.cardProblem.${cardProblem}`)}
          </Typography>
        )}
      </Stack>

      {revealGuidance ? (
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ flexWrap: 'wrap', gap: 0.75, mb: 1.25 }}
        >
          <Typography
            component="span"
            sx={{
              px: 1,
              py: 0.35,
              borderRadius: '999px',
              bgcolor: 'action.hover',
              fontSize: 12.5,
              color: 'text.secondary'
            }}
          >
            {t(`teaching.relation.${card.relation}`)}
          </Typography>
          {card.dispatch && (
            <Typography
              component="span"
              sx={{
                px: 1,
                py: 0.35,
                borderRadius: '999px',
                bgcolor: 'action.hover',
                fontSize: 12.5,
                color: 'text.secondary'
              }}
            >
              {t(`teaching.dispatch.${card.dispatch}`)}
            </Typography>
          )}
          {card.mechanismKeys.map(key => (
            <Typography
              key={key}
              component="span"
              sx={{
                px: 1,
                py: 0.35,
                borderRadius: '999px',
                bgcolor: 'action.hover',
                fontSize: 12.5
              }}
            >
              {t(key)}
            </Typography>
          ))}
        </Stack>
      ) : null}

      {revealGuidance && <S03HandoffBanner card={card} />}

      <Box
        data-testid="teaching-materials"
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: 'minmax(0, 1fr)',
            sm: card.materials.length > 1 ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)'
          },
          gap: 1.25,
          alignItems: 'stretch',
          mt: revealGuidance && card.ruleKey === 'S03' ? 1.25 : 0
        }}
      >
        {card.materials.map(material => (
          <MaterialPreviewCard
            key={material.id}
            material={material}
            basis={material.basisIds.map(id => basesById.get(id)).find(item => item?.anchor)}
            fallbackBasis={material.basisIds.map(id => basesById.get(id)).find(Boolean)}
            highlighted={material.basisIds.some(id => highlightSet.has(id))}
            onOpenMaterial={onOpenMaterial}
            onOpenAction={onOpenAction}
          />
        ))}
      </Box>

      {s05Compare && <S05OperandCompare compare={s05Compare} />}
      {inlineDiffRefs && runId && (
        <WriteInlineDiffSection
          runId={runId}
          cardKey={card.cardId}
          beforeRef={inlineDiffRefs.beforeRef}
          afterRef={inlineDiffRefs.afterRef}
        />
      )}
      {s02Flow && <S02AssemblyFlow flow={s02Flow} />}
      {s08Snapshot && <S08BudgetSnapshot snapshot={s08Snapshot} />}
      {s06Cache && (
        <S06ContextCacheView
          model={s06Cache}
          canCompareRound={canCompareRound}
          onOpenCompareRound={onOpenCompareRound}
        />
      )}
      {s01Schedule && <S01ScheduleView model={s01Schedule} />}
      {s07Memory && <S07MemoryView model={s07Memory} />}
      {s09Subagent && <S09SubagentView model={s09Subagent} />}

      {promptSlot && <Box sx={{ mt: 2 }}>{promptSlot}</Box>}

      {visibleFacts.length > 0 && (
        <Box sx={{ mt: 1.5 }}>
          <Typography variant="overline" color="text.secondary">
            {t('teaching.ui.facts')}
          </Typography>
          <Stack spacing={0.75} component="ul" sx={{ m: 0, pl: 2.5 }}>
            {visibleFacts.map((fact, index) => (
              <Typography component="li" variant="body2" key={`${fact.key}:${index}`}>
                <KeyedText keyed={fact} />
              </Typography>
            ))}
          </Stack>
        </Box>
      )}
      {card.limits.length > 0 && (
        <Box sx={{ mt: 1.25 }}>
          <Typography variant="overline" color="text.secondary">
            {t('teaching.ui.limits')}
          </Typography>
          <Stack spacing={0.75} component="ul" sx={{ m: 0, pl: 2.5 }}>
            {card.limits.map((limit, index) => (
              <Typography component="li" variant="body2" key={`${limit.key}:${index}`}>
                <KeyedText keyed={limit} />
              </Typography>
            ))}
          </Stack>
        </Box>
      )}
      {card.principleKey && revealGuidance && (
        <Box
          component="details"
          sx={{ mt: 1.25, '& summary': { cursor: 'pointer', minHeight: 44 } }}
        >
          <summary>{t('teaching.ui.principle')}</summary>
          <Typography variant="body2" sx={{ mt: 0.75 }}>
            {t(card.principleKey)}
          </Typography>
        </Box>
      )}
      {card.experiment && onExperiment && (
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ mt: 1.25, alignItems: { xs: 'flex-start', sm: 'center' } }}
        >
          <Button
            size="small"
            variant="outlined"
            data-testid="teaching-experiment-link"
            onClick={() => onExperiment(card.experiment!, card.anchorActionId)}
          >
            {t(`teaching.experiment.${card.experiment}.cta`)}
          </Button>
          <Typography variant="caption" color="text.secondary">
            {t('teaching.experiment.boundary')}
          </Typography>
        </Stack>
      )}
    </Box>
  );
}
