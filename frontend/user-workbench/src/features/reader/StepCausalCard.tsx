import { Alert, Box, Button, ButtonBase, CircularProgress, Stack, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, ArrowUpRight, Eye, GitCompare, GitFork } from 'lucide-react';
import type {
  ReaderActionDetail,
  ReaderActionSummary,
  ReaderModuleOccurrence,
  ReaderRecordSummary,
  ReaderRelationEdge,
  ReaderRelationsResponse
} from '../../api/reader';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import TeachingBody from './TeachingBody';
import { phase, teachingTitle } from './teaching';
import { ContextDetailsPanel } from './MechanismIndexView';
import type { ContextDetailsView } from '../../api/reader';
import { MODULE_DOC_META } from './readerCopy';

interface Props {
  action: ReaderActionSummary | null;
  detail: ReaderActionDetail | null;
  loading: boolean;
  error: string;
  selectedOccurrenceId: string | null;
  relations: ReaderRelationsResponse | null;
  relationsDirection: 'UPSTREAM' | 'DOWNSTREAM';
  relationsLoading: boolean;
  relationsError: string;
  previousAction: ReaderActionSummary | null;
  nextAction: ReaderActionSummary | null;
  canCompareRound: boolean;
  onSelectModule: (occ: ReaderModuleOccurrence) => void;
  actions: ReaderActionSummary[];
  template?: string;
  context?: ContextDetailsView | null;
  onExperiment: () => void;
  onInspectRecord: (record: ReaderRecordSummary, blockId?: string) => void;
  onTraceDirection: (direction: 'UPSTREAM' | 'DOWNSTREAM') => void;
  onJumpToEndpoint: (direction: 'UPSTREAM' | 'DOWNSTREAM', edge: ReaderRelationEdge) => void;
  onSelectStep: (action: ReaderActionSummary) => void;

  onOpenCompare: () => void;
  onFollowResultTrail?: () => void;
  resultTrailLoading?: boolean;
}

/** 先读真实变化，再沿本次实例查原始依据。 */
export default function StepCausalCard({
  action,
  detail,
  loading,
  error,
  selectedOccurrenceId,
  relations,
  relationsDirection,
  relationsLoading,
  relationsError,
  previousAction,
  nextAction,
  canCompareRound,
  onSelectModule,
  onInspectRecord,
  onTraceDirection,
  onJumpToEndpoint,
  onSelectStep,
  actions,
  template,
  context,
  onExperiment,
  onOpenCompare,
  onFollowResultTrail,
  resultTrailLoading = false
}: Props) {
  const { t } = useI18n();

  if (!action) {
    return (
      <Box
        sx={{
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          borderRadius: '16px',
          p: 4,
          textAlign: 'center'
        }}
      >
        <Typography variant="body2" color="text.secondary">
          {t('reader.selectStepHint')}
        </Typography>
      </Box>
    );
  }

  const modules = detail?.modules ?? [];
  const records = detail?.records ?? [];
  const primaryRecord = records.find(r => r.direction === 'INPUT') ?? records[0] ?? null;
  const gaps = [...new Set([...(action.gapCodes ?? []), ...(detail?.gaps ?? [])])];

  return (
    <Box
      data-testid="reader-step-main"
      sx={{
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: '20px',
        p: { xs: 2, sm: 3, lg: 3.5 },
        boxShadow:
          'inset 0 1px 0 var(--ia-glass-highlight), 0 6px 24px rgba(var(--wb-shadow-rgb),0.06)',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        overflowWrap: 'anywhere',
        gap: 1.75
      }}
    >
      {/* 顶部面包屑与关联记录入口 */}
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
      >
        <Typography
          variant="caption"
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.9,
            px: 1.25,
            py: 0.5,
            borderRadius: '16px',
            bgcolor:
              action.state === 'BLOCKED' ? 'var(--wb-warning-bg)' : 'var(--wb-primary-softer)',
            color: action.state === 'BLOCKED' ? 'var(--wb-warning-fg)' : 'var(--wb-primary-text)',
            fontWeight: 600,
            '&:before': {
              content: '""',
              borderRadius: '50%',
              width: 7,
              height: 7,
              bgcolor: 'currentColor'
            }
          }}
        >
          {action.scope?.branchId || 'main'} · {phase(action.state, t)}
        </Typography>
        {primaryRecord && (
          <Button
            size="small"
            variant="text"
            endIcon={<ArrowUpRight size={13} />}
            onClick={() => onInspectRecord(primaryRecord)}
            data-testid="step-open-primary-record"
            sx={{ fontSize: 12, borderRadius: '10px' }}
          >
            {t(
              action.kind === 'MODEL_CALL' ? 'reader.unpackThisRound' : 'reader.openPrimaryRecord'
            )}
          </Button>
        )}
      </Stack>

      {/* 问题大标题 */}
      <Box>
        <Typography
          component="h2"
          data-testid="step-question-title"
          sx={{
            fontSize: { xs: 21, sm: 24, lg: 26 },
            fontWeight: 650,
            lineHeight: 1.32,
            letterSpacing: '-0.025em',
            color: 'var(--wb-text-strong)'
          }}
        >
          {teachingTitle(action, t)}
        </Typography>
      </Box>
      <TeachingBody
        action={
          detail?.summary?.actionId === action.actionId
            ? { ...action, args: { ...action.args, ...detail.summary.args } }
            : action
        }
        actions={actions}
        records={records}
        template={template}
        onSelect={onSelectStep}
        onInspect={onInspectRecord}
        contextSlot={
          <>
            {context && (
              <Box
                component="details"
                data-testid="step-open-context-mechanics"
                sx={{
                  '& summary': {
                    cursor: 'pointer',
                    color: 'primary.main',
                    minHeight: 30,
                    fontSize: 14,
                    fontWeight: 600
                  }
                }}
              >
                <summary>{t('learn.context')}</summary>
                <ContextDetailsPanel details={context} />
              </Box>
            )}
            {/* F04：模型调用专属胶囊栏（上下文 / 轮次对比 / 机制总览 / 拆开本轮） */}
            {action.kind === 'MODEL_CALL' && canCompareRound && (
              <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
                {canCompareRound && (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<GitCompare size={13} />}
                    onClick={onOpenCompare}
                    data-testid="step-open-compare-round"
                    sx={{ borderRadius: '8px', fontSize: 12 }}
                  >
                    {t('reader.compareWithPrevRound')}
                  </Button>
                )}
              </Stack>
            )}
          </>
        }
        onExperiment={onExperiment}
      />
      {loading && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 1 }}>
          <CircularProgress size={16} />
          <Typography variant="body2" color="text.secondary">
            {t('reader.loadingStepDetail')}
          </Typography>
        </Stack>
      )}

      {error && <Alert severity="error">{error}</Alert>}

      {/* 本步经历的真实内核模块条（无证据不点亮，观察类模块区分标注） */}
      {modules.length > 0 && (
        <Box
          data-testid="step-module-bar"
          sx={{
            px: 1.25,
            py: 1.25,
            borderRadius: '12px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`,
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            flexWrap: 'wrap'
          }}
        >
          {modules.map((mod, idx) => {
            const active = mod.occurrenceId === selectedOccurrenceId;
            const meta = MODULE_DOC_META[mod.moduleKey];
            const observerOnly = meta?.isObserverOnly ?? false;
            return (
              <Box key={mod.occurrenceId} sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                {idx > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    →
                  </Typography>
                )}
                <ButtonBase
                  onClick={() => onSelectModule(mod)}
                  data-testid={`step-module-chip-${mod.moduleKey}`}
                  sx={{
                    px: 1.25,
                    py: 0.45,
                    borderRadius: '8px',
                    fontSize: 12.5,
                    fontWeight: active ? 600 : 500,
                    bgcolor: active ? 'var(--wb-surface)' : 'transparent',
                    color: active ? 'var(--ia-accent-main)' : 'var(--ia-text-primary)',
                    border: `1px solid ${active ? 'var(--ia-accent-main)' : 'transparent'}`,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.5
                  }}
                >
                  {observerOnly && <Eye size={12} />}
                  <span>{t(`reader.module.${mod.moduleKey.replace(/^module\./, '')}`)}</span>
                  <Typography component="span" variant="caption" color="text.secondary">
                    · {t(`reader.reaction.${mod.reactionKey}`)}
                  </Typography>
                </ButtonBase>
              </Box>
            );
          })}
        </Box>
      )}

      {records.length > 0 && (
        <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5 }}>
          <Button
            size="small"
            onClick={() => onTraceDirection('UPSTREAM')}
            disabled={relationsLoading}
            data-testid={'trace-up-' + primaryRecord?.recordId}
          >
            {t('learn.traceUp')}
          </Button>
          {records.map(r => (
            <Button
              key={r.recordId + '@' + r.revision}
              size="small"
              variant="outlined"
              onClick={() => onInspectRecord(r)}
            >
              {t(
                r.direction === 'RESULT'
                  ? 'learn.result'
                  : r.direction === 'SNAPSHOT'
                    ? 'learn.checks'
                    : r.direction === 'OUTPUT'
                      ? 'learn.output'
                      : action.kind === 'MODEL_CALL'
                        ? 'learn.blocks'
                        : 'learn.args'
              )}{' '}
              · {r.storedBytes} B
            </Button>
          ))}
          <Button
            size="small"
            onClick={() => onTraceDirection('DOWNSTREAM')}
            disabled={relationsLoading}
            data-testid="trace-downstream-card"
          >
            {t('learn.traceDown')}
          </Button>
          {onFollowResultTrail && (
            <Button
              size="small"
              variant="text"
              startIcon={<GitFork size={13} />}
              onClick={onFollowResultTrail}
              disabled={resultTrailLoading}
              data-testid="follow-result-trail-btn"
            >
              {t('reader.trail.followBtn')}
            </Button>
          )}
        </Stack>
      )}
      <Box
        component="details"
        sx={{ color: 'text.secondary', fontSize: 12, '& summary': { cursor: 'pointer' } }}
      >
        <summary>{t('learn.technical')}</summary>
        {action.kind} · {action.state} · {action.actionId}
      </Box>
      {/* 上下游追踪结果列表（严格按方向跳转：UPSTREAM -> edge.from，DOWNSTREAM -> edge.to） */}
      {relationsError && <Alert severity="warning">{relationsError}</Alert>}
      {relations && (
        <Box
          data-testid="reader-relations-panel"
          sx={{
            p: 1.75,
            borderRadius: '12px',
            bgcolor: 'var(--wb-surface-subtle)',
            border: `1px solid ${googleTokens.outline}`
          }}
        >
          <Typography variant="caption" sx={{ fontWeight: 600, display: 'block', mb: 1 }}>
            {t('reader.relationsConfirmedTitle', { count: relations.confirmed.length })}
          </Typography>
          {relations.confirmed.length === 0 ? (
            <Typography variant="caption" color="text.secondary">
              {t('reader.relationsEmpty')}
            </Typography>
          ) : (
            <Stack spacing={0.75}>
              {relations.confirmed.map(edge => {
                const isUpstream =
                  relationsDirection === 'UPSTREAM' || edge.direction === 'UPSTREAM';
                const targetEndpoint = isUpstream ? edge.from : edge.to;
                return (
                  <Button
                    key={edge.linkId}
                    size="small"
                    variant="outlined"
                    onClick={() => onJumpToEndpoint(isUpstream ? 'UPSTREAM' : 'DOWNSTREAM', edge)}
                    data-testid={`relation-jump-${edge.linkId}`}
                    sx={{
                      justifyContent: 'space-between',
                      borderRadius: '10px',
                      textTransform: 'none',
                      fontSize: 12.5
                    }}
                  >
                    <span>
                      {edge.kind} · {targetEndpoint.sourceKind}:
                      {targetEndpoint.sourceId.slice(0, 8)}
                    </span>
                    <ArrowRight size={14} />
                  </Button>
                );
              })}
            </Stack>
          )}
        </Box>
      )}

      {/* 证据完整度与已知缺口 */}
      {gaps.filter(g => g !== 'BEHAVIOR_EVIDENCE_UNKNOWN').length > 0 && (
        <Alert severity="info" data-testid="step-gaps-alert">
          {t('reader.gapsNotice', { gaps: gaps.join(', ') })}
        </Alert>
      )}

      {/* 底部因果顺读双按钮（对齐 Figma F03） */}
      <Stack
        direction="row"
        sx={{
          pt: 1.5,
          borderTop: `1px solid ${googleTokens.outline}`,
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
          flexWrap: 'wrap'
        }}
      >
        <Button
          size="small"
          variant="text"
          disabled={!previousAction}
          startIcon={<ArrowLeft size={15} />}
          onClick={() => previousAction && onSelectStep(previousAction)}
          data-testid="step-nav-prev"
          sx={{ borderRadius: '10px' }}
        >
          {t('reader.prevCauseStep')}
        </Button>

        <Button
          size="small"
          variant="contained"
          disabled={!nextAction}
          endIcon={<ArrowRight size={15} />}
          onClick={() => nextAction && onSelectStep(nextAction)}
          data-testid="step-nav-next"
          sx={{ borderRadius: '10px', px: 2 }}
        >
          {t('reader.nextEffectStep')}
        </Button>
      </Stack>
    </Box>
  );
}
