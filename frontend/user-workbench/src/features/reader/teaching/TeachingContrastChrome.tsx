import { Alert, Box, Button, CircularProgress, Divider, Stack, Typography } from '@mui/material';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import type { ReaderActionSummary, TeachingFocus, TeachingPage } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { KeyedText } from './KeyedText';

export type PageProblem = 'NOT_FOUND' | 'UNAVAILABLE' | 'INVALID' | 'ERROR';
export type OperationProblem = 'STALE' | 'INVALID' | 'LIMIT' | 'UNAVAILABLE' | 'ERROR';

interface TeachingToolbarProps {
  headingId: string;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  focus: TeachingFocus;
  effectiveMode: 'GUIDED' | 'INDEPENDENT';
  selectedAction: ReaderActionSummary | null;
  activeBranch: string;
  submitting: boolean;
  onSelectFocus: (next: TeachingFocus) => void;
  onTightenMode: () => void;
  onClose: () => void;
}

/** 教学对照面板顶部标题、焦点切换栏与盲测收紧按钮。 */
export function TeachingToolbar({
  headingId,
  headingRef,
  focus,
  effectiveMode,
  selectedAction,
  activeBranch,
  submitting,
  onSelectFocus,
  onTightenMode,
  onClose
}: TeachingToolbarProps) {
  const { t } = useI18n();
  const focused = focus.kind === 'ACTION' ? focus.actionId : undefined;
  const branchFocused = focus.kind === 'BRANCH' ? focus.branchId : undefined;

  return (
    <>
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
      >
        <Typography
          id={headingId}
          component="h3"
          tabIndex={-1}
          ref={headingRef}
          sx={{ m: 0, fontSize: 21, lineHeight: 1.35, fontWeight: 680, outline: 'none' }}
        >
          {t('teaching.ui.heading')}
        </Typography>
        <Button
          size="small"
          variant="text"
          startIcon={<ArrowLeft size={15} />}
          onClick={onClose}
          data-testid="teaching-close"
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.close')}
        </Button>
      </Stack>

      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Box component="span" sx={{ fontSize: 13, color: 'text.secondary', alignSelf: 'center' }}>
          {t('teaching.ui.focusLabel')}
        </Box>
        <Button
          size="small"
          variant={focus.kind === 'OUTCOME' ? 'contained' : 'outlined'}
          aria-pressed={focus.kind === 'OUTCOME'}
          onClick={() => onSelectFocus({ kind: 'OUTCOME' })}
          disabled={submitting}
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.focus.OUTCOME')}
        </Button>
        <Button
          size="small"
          variant={focus.kind === 'ACTION' ? 'contained' : 'outlined'}
          aria-pressed={focus.kind === 'ACTION'}
          disabled={submitting || !selectedAction}
          onClick={() =>
            selectedAction && onSelectFocus({ kind: 'ACTION', actionId: selectedAction.actionId })
          }
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.focus.ACTION')}
        </Button>
        <Button
          size="small"
          variant={focus.kind === 'BRANCH' ? 'contained' : 'outlined'}
          aria-pressed={focus.kind === 'BRANCH'}
          disabled={submitting}
          onClick={() => onSelectFocus({ kind: 'BRANCH', branchId: activeBranch || 'main' })}
          sx={{ minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.focus.BRANCH')}
        </Button>
        {effectiveMode === 'GUIDED' ? (
          <Button
            size="small"
            variant="text"
            onClick={onTightenMode}
            disabled={submitting}
            data-testid="teaching-tighten-mode"
            sx={{ minHeight: 44, borderRadius: '10px' }}
          >
            {t('teaching.ui.switchIndependent')}
          </Button>
        ) : (
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
            {t('teaching.ui.mode.INDEPENDENT')}
          </Typography>
        )}
      </Stack>

      {focus.kind === 'ACTION' && focused && (
        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          {t('teaching.ui.focusAction', { actionId: focused })}
        </Typography>
      )}
      {focus.kind === 'BRANCH' && branchFocused && (
        <Typography variant="caption" color="text.secondary">
          {t('teaching.ui.focusBranch', { branchId: branchFocused })}
        </Typography>
      )}
    </>
  );
}

interface TeachingStatusBannersProps {
  page: TeachingPage | null;
  pageLoading: boolean;
  pageProblem: PageProblem | null;
  stale: boolean;
  operationProblem: OperationProblem | null;
  hasDisplayedCard: boolean;
  onReload: () => void;
  onRecheckStale: () => void;
}

/** 教学对照面板加载、空态、错误、过期与提示横幅。 */
export function TeachingStatusBanners({
  page,
  pageLoading,
  pageProblem,
  stale,
  operationProblem,
  hasDisplayedCard,
  onReload,
  onRecheckStale
}: TeachingStatusBannersProps) {
  const { t } = useI18n();
  return (
    <>
      {pageProblem && (
        <Alert
          severity="warning"
          role="alert"
          action={
            <Button size="small" color="inherit" onClick={onReload} data-testid="teaching-reload">
              {t('teaching.ui.reload')}
            </Button>
          }
        >
          {t(`teaching.ui.pageProblem.${pageProblem}`)}
        </Alert>
      )}
      {stale && (
        <Alert
          severity="warning"
          role="alert"
          action={
            <Button
              size="small"
              color="inherit"
              onClick={onRecheckStale}
              data-testid="teaching-recheck"
              startIcon={<RefreshCw size={14} />}
            >
              {t('teaching.ui.recheck')}
            </Button>
          }
        >
          {t('teaching.ui.stale')}
        </Alert>
      )}
      {operationProblem && (
        <Alert severity="warning" role="alert">
          {t(`teaching.ui.operationProblem.${operationProblem}`)}
        </Alert>
      )}
      {pageLoading && !page ? (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', p: 2 }} aria-live="polite">
          <CircularProgress size={18} />
          <Typography variant="body2" color="text.secondary">
            {t('teaching.ui.loading')}
          </Typography>
        </Stack>
      ) : null}
      {page?.notice && (
        <Alert
          severity={page.state === 'UNSTABLE' ? 'warning' : 'info'}
          data-testid="teaching-notice"
        >
          <KeyedText keyed={page.notice} />
        </Alert>
      )}
      {page?.state === 'UNSTABLE' && (
        <Button
          variant="outlined"
          onClick={onReload}
          data-testid="teaching-reload-unstable"
          sx={{ alignSelf: 'flex-start', minHeight: 44, borderRadius: '10px' }}
        >
          {t('teaching.ui.recheck')}
        </Button>
      )}
      {page?.state === 'EMPTY' && !hasDisplayedCard && (
        <Typography variant="body2" color="text.secondary">
          {t('teaching.ui.emptyHint')}
        </Typography>
      )}
    </>
  );
}

interface TeachingCandidateListProps {
  page: TeachingPage | null;
  disabled: boolean;
  onOpenCard: (cardId: string) => void;
}

/** 底部「再看一处」及折叠的「全部相关项」候选列表。 */
export function TeachingCandidateList({ page, disabled, onOpenCard }: TeachingCandidateListProps) {
  const { t } = useI18n();
  if (!page) return null;
  return (
    <>
      {page.others.length > 0 && (
        <Box data-testid="teaching-others">
          <Divider sx={{ mb: 1 }} />
          <Typography variant="overline" color="text.secondary">
            {t('teaching.ui.others')}
          </Typography>
          <Stack spacing={1} sx={{ mt: 0.5 }}>
            {page.others.map(other => (
              <Button
                key={other.cardId}
                variant="outlined"
                size="small"
                onClick={() => onOpenCard(other.cardId)}
                disabled={disabled}
                data-testid="teaching-other-card"
                sx={{
                  justifyContent: 'flex-start',
                  textAlign: 'left',
                  minHeight: 44,
                  borderRadius: '10px',
                  overflowWrap: 'anywhere'
                }}
              >
                {t('teaching.ui.openAnother', { rule: t(`teaching.rule.${other.ruleKey}`) })}
              </Button>
            ))}
          </Stack>
        </Box>
      )}
      {(page.related?.length ?? 0) > 0 && (
        <Box component="details" data-testid="teaching-all-related" sx={{ mt: 0.5 }}>
          <summary style={{ cursor: 'pointer', minHeight: 44, paddingTop: 10 }}>
            {t('teaching.ui.allRelated', { count: page.related?.length ?? 0 })}
          </summary>
          <Stack spacing={1} sx={{ mt: 1 }}>
            {(page.related ?? []).map(item => (
              <Button
                key={item.cardId}
                variant="text"
                size="small"
                onClick={() => onOpenCard(item.cardId)}
                disabled={disabled}
                data-testid="teaching-related-card"
                data-rule-key={item.ruleKey}
                sx={{
                  justifyContent: 'flex-start',
                  textAlign: 'left',
                  minHeight: 44,
                  borderRadius: '10px',
                  overflowWrap: 'anywhere'
                }}
              >
                {t('teaching.ui.openAnother', { rule: t(`teaching.rule.${item.ruleKey}`) })}
              </Button>
            ))}
          </Stack>
        </Box>
      )}
    </>
  );
}
