import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControlLabel,
  Stack,
  Switch,
  Typography
} from '@mui/material';
import type { CompareResponse, ReaderBlockMeta } from '../../../api/reader';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';

interface PayloadCompareTabProps {
  blocks: ReaderBlockMeta[];
  hideUnchanged: boolean;
  prefixCollapsed: boolean;
  busy: boolean;
  error: string;
  result: CompareResponse | null;
  onToggleHideUnchanged: (next: boolean) => void;
  onTogglePrefixCollapsed: () => void;
  onSelectBlock: (blockId: string) => void;
}

/** 相邻轮次比较标签页。 */
export function PayloadCompareTab({
  blocks,
  hideUnchanged,
  prefixCollapsed,
  busy,
  error,
  result,
  onToggleHideUnchanged,
  onTogglePrefixCollapsed,
  onSelectBlock
}: PayloadCompareTabProps) {
  const { t } = useI18n();
  return (
    <Stack spacing={1.5} data-testid="payload-compare-panel">
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <FormControlLabel
          control={
            <Switch
              checked={hideUnchanged}
              onChange={e => onToggleHideUnchanged(e.target.checked)}
            />
          }
          label={t('reader.compareOnlyChanged')}
        />
        {result && (result.prefixCount ?? 0) > 0 && (
          <Button size="small" variant="text" onClick={onTogglePrefixCollapsed}>
            {prefixCollapsed
              ? t('reader.expandCommonPrefix', { count: result.prefixCount })
              : t('reader.collapseCommonPrefix', { count: result.prefixCount })}
          </Button>
        )}
      </Stack>

      {busy && <CircularProgress size={18} />}
      {error && <Alert severity="error">{error}</Alert>}

      {result && !result.eligibility.comparable && (
        <Alert severity="info">
          {t('reader.compareIneligible', {
            reason: result.eligibility.reasonCode
          })}
        </Alert>
      )}

      {result && result.eligibility.comparable && (
        <Stack spacing={1} sx={{ maxHeight: 380, overflowY: 'auto' }}>
          {prefixCollapsed && (result.prefixCount ?? 0) > 0 && (
            <Box
              sx={{
                p: 1.25,
                borderRadius: '10px',
                bgcolor: 'var(--wb-surface-subtle)',
                border: `1px solid ${googleTokens.outline}`
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {t('reader.commonPrefixFolded', { count: result.prefixCount })}
              </Typography>
            </Box>
          )}

          {result.changes
            .filter(c => !(prefixCollapsed && c.kind === 'SAME' && !c.decisive))
            .map((chg, idx) => {
              const focusBlock = blocks.find(b => b.blockId === chg.right?.blockId);
              const color =
                chg.kind === 'ADDED'
                  ? 'success'
                  : chg.kind === 'REMOVED'
                    ? 'error'
                    : chg.kind === 'MODIFIED'
                      ? 'warning'
                      : 'default';
              return (
                <Box
                  key={`${chg.path || chg.blockId || idx}`}
                  sx={{
                    p: 1.25,
                    borderRadius: '10px',
                    border: `1px solid ${googleTokens.outline}`
                  }}
                >
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.5 }}>
                    <Chip
                      size="small"
                      color={color}
                      label={chg.kind}
                      sx={{ height: 20, fontSize: 11 }}
                    />
                    <Typography
                      variant="caption"
                      sx={{ fontFamily: googleTokens.mono, fontWeight: 600 }}
                    >
                      {focusBlock ? (
                        <Button size="small" onClick={() => onSelectBlock(focusBlock.blockId)}>
                          #{focusBlock.messageIndex}.{focusBlock.blockIndex} · {focusBlock.role} /{' '}
                          {focusBlock.blockKind}
                        </Button>
                      ) : (
                        chg.right?.path ||
                        chg.left?.path ||
                        chg.path ||
                        chg.blockId ||
                        `#${idx + 1}`
                      )}
                    </Typography>
                  </Stack>
                  {chg.leftSummary && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      − {chg.leftSummary}
                    </Typography>
                  )}
                  {chg.rightSummary && (
                    <Typography variant="caption" sx={{ display: 'block' }}>
                      + {chg.rightSummary}
                    </Typography>
                  )}
                </Box>
              );
            })}
        </Stack>
      )}
    </Stack>
  );
}
