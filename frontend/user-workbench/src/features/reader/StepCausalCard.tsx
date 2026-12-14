import { Alert, Box, Button, ButtonBase, CircularProgress, Stack, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, ArrowUpRight, Eye, GitCompare, Layers } from 'lucide-react';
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
import { MODULE_DOC_META, resolveStepQuestionKey } from './readerCopy';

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
  onInspectRecord: (record: ReaderRecordSummary) => void;
  onTraceDirection: (direction: 'UPSTREAM' | 'DOWNSTREAM') => void;
  onJumpToEndpoint: (direction: 'UPSTREAM' | 'DOWNSTREAM', edge: ReaderRelationEdge) => void;
  onSelectStep: (action: ReaderActionSummary) => void;
  onOpenContextTab: () => void;
  onOpenCompare: () => void;
}

/**
 * 单步因果阅读主卡（对齐 Figma F03 / F04）：
 *
 * <p>结构：
 * 1. 问题大标题 + 人话副标题；
 * 2. 若为模型调用，显示「上下文 / 前缀对齐 / 看全部机制 / 拆开本轮」胶囊条；
 * 3. 本步经过的真实内核模块条（无证据不点亮，观察类模块单独标注）；
 * 4. 三层因果卡：「从哪里来」「怎么处理」「交给谁」；
 * 5. 证据完整度与已知缺口提示；
 * 6. 底部因果顺读双按钮：「← 看上一个原因」与「看下一步去向 →」。
 */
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
  onOpenContextTab,
  onOpenCompare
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

  const questionKey = resolveStepQuestionKey(action, detail);
  const modules = detail?.modules ?? [];
  const records = detail?.records ?? [];
  const primaryRecord = records[0] ?? null;
  const gaps = [...new Set([...(action.gapCodes ?? []), ...(detail?.gaps ?? [])])];

  const inputRecords = records.filter(r => r.direction === 'INPUT');
  const outputRecords = records.filter(r => r.direction === 'OUTPUT' || r.direction === 'RESULT');

  return (
    <Box
      data-testid="reader-step-main"
      sx={{
        bgcolor: 'var(--wb-surface)',
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: '16px',
        p: { xs: 2, sm: 3 },
        boxShadow: 'var(--wb-shadow-sm)',
        display: 'flex',
        flexDirection: 'column',
        gap: 2.25
      }}
    >
      {/* 顶部面包屑与关联记录入口 */}
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
      >
        <Typography variant="caption" sx={{ color: 'var(--ia-accent-main)', fontWeight: 600 }}>
          {action.scope?.branchId || 'main'} / {action.kind} · {action.state}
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
            {t('reader.openPrimaryRecord')}
          </Button>
        )}
      </Stack>

      {/* 问题大标题 */}
      <Box>
        <Typography
          component="h2"
          data-testid="step-question-title"
          sx={{ fontSize: 21, fontWeight: 600, letterSpacing: '-0.01em' }}
        >
          {t(questionKey)}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t(`reader.why.${action.kind}`, { defaultValue: action.titleKey })}
        </Typography>
      </Box>

      {/* F04：模型调用专属胶囊栏（上下文 / 轮次对比 / 机制总览 / 拆开本轮） */}
      {action.kind === 'MODEL_CALL' && (
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 0.75 }}>
          <Button
            size="small"
            variant="outlined"
            startIcon={<Layers size={13} />}
            onClick={onOpenContextTab}
            data-testid="step-open-context-mechanics"
            sx={{ borderRadius: '9999px', fontSize: 12 }}
          >
            {t('reader.contextCapsule')}
          </Button>
          {canCompareRound && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<GitCompare size={13} />}
              onClick={onOpenCompare}
              data-testid="step-open-compare-round"
              sx={{ borderRadius: '9999px', fontSize: 12 }}
            >
              {t('reader.compareWithPrevRound')}
            </Button>
          )}
          {primaryRecord && (
            <Button
              size="small"
              variant="contained"
              endIcon={<ArrowRight size={13} />}
              onClick={() => onInspectRecord(primaryRecord)}
              sx={{ borderRadius: '9999px', fontSize: 12 }}
            >
              {t('reader.unpackThisRound')}
            </Button>
          )}
        </Stack>
      )}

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
            px: 1.75,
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

      {/* 三层因果流卡片：从哪里来 / 怎么处理 / 交给谁 */}
      {detail && (
        <Stack spacing={1.25}>
          {/* 1. 从哪里来 */}
          <ButtonBase
            onClick={() => onTraceDirection('UPSTREAM')}
            disabled={!primaryRecord || relationsLoading}
            data-testid={
              primaryRecord ? `trace-up-${primaryRecord.recordId}` : 'trace-upstream-card'
            }
            sx={{
              width: '100%',
              textAlign: 'left',
              p: 2,
              borderRadius: '12px',
              border: `1px solid ${googleTokens.outline}`,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '100px 1fr auto' },
              gap: 1.25,
              alignItems: 'center',
              '&:hover': { bgcolor: 'var(--wb-hover)' }
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {t('reader.layerFrom')}
            </Typography>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                {inputRecords.length > 0
                  ? t('reader.layerFromSummary', {
                      count: inputRecords[0].blocks?.length || inputRecords.length,
                      bytes: inputRecords[0].storedBytes
                    })
                  : t('reader.layerFromFallback', { count: detail.refs.length })}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t('reader.clickToTraceUpstream')}
              </Typography>
            </Box>
            <ArrowUpRight size={16} />
          </ButtonBase>

          {/* 2. 怎么处理 */}
          <ButtonBase
            onClick={() => primaryRecord && onInspectRecord(primaryRecord)}
            disabled={!primaryRecord}
            data-testid="step-process-card"
            sx={{
              width: '100%',
              textAlign: 'left',
              p: 2,
              borderRadius: '12px',
              bgcolor: 'var(--wb-surface-subtle)',
              border: `1px solid ${googleTokens.outline}`,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '100px 1fr auto' },
              gap: 1.25,
              alignItems: 'center',
              '&:hover': { borderColor: 'var(--ia-accent-main)' }
            }}
          >
            <Typography variant="body2" sx={{ color: 'var(--ia-accent-main)', fontWeight: 600 }}>
              {t('reader.layerProcess')}
            </Typography>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 600, color: 'var(--ia-accent-main)' }}>
                {modules[0]
                  ? `${t(`reader.module.${modules[0].moduleKey.replace(/^module\./, '')}`)} · ${t(`reader.reaction.${modules[0].reactionKey}`)}`
                  : action.state}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {primaryRecord
                  ? t('reader.layerProcessWithRecord', {
                      format: primaryRecord.format,
                      state: primaryRecord.captureState,
                      bytes: primaryRecord.storedBytes
                    })
                  : t('reader.layerProcessNoRecord')}
              </Typography>
            </Box>
            <ArrowUpRight size={16} />
          </ButtonBase>

          {/* 3. 交给谁 */}
          <ButtonBase
            onClick={() => onTraceDirection('DOWNSTREAM')}
            disabled={!primaryRecord || relationsLoading}
            data-testid="trace-downstream-card"
            sx={{
              width: '100%',
              textAlign: 'left',
              p: 2,
              borderRadius: '12px',
              border: `1px solid ${googleTokens.outline}`,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '100px 1fr auto' },
              gap: 1.25,
              alignItems: 'center',
              '&:hover': { bgcolor: 'var(--wb-hover)' }
            }}
          >
            <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>
              {t('reader.layerTo')}
            </Typography>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                {outputRecords.length > 0
                  ? t('reader.layerToSummary', {
                      count: outputRecords.length,
                      bytes: outputRecords[0].storedBytes
                    })
                  : detail.impacts.length > 0
                    ? t('reader.layerToImpacts', { count: detail.impacts.length })
                    : t('reader.clickToTraceDownstream')}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t('reader.clickToTraceDownstream')}
              </Typography>
            </Box>
            <ArrowUpRight size={16} />
          </ButtonBase>
        </Stack>
      )}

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
      {gaps.length > 0 && (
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
