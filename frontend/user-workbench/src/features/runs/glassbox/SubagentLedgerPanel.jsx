import { Box, Chip, Stack, Typography } from '@mui/material';
import { useI18n } from '../../../i18n/I18nProvider';
import { googleTokens } from '../../../theme/googleTheme';

/** 账本状态 → 文案键；未知状态原样展示，绝不猜成成功。 */
const STATUS_KEY = {
  SUCCEEDED: 'subagentLedger.status.SUCCEEDED',
  FAILED: 'subagentLedger.status.FAILED',
  TIMEOUT: 'subagentLedger.status.TIMEOUT',
  CANCELLED: 'subagentLedger.status.CANCELLED',
  BUDGET_EXCEEDED: 'subagentLedger.status.BUDGET_EXCEEDED',
  REJECTED: 'subagentLedger.status.REJECTED'
};

const STATUS_COLOR = {
  SUCCEEDED: 'success',
  FAILED: 'error',
  TIMEOUT: 'warning',
  CANCELLED: 'default',
  BUDGET_EXCEEDED: 'warning',
  REJECTED: 'warning'
};

/**
 * P5 只读子分队双账本：主窗估算减负与子分队真实 Token/费用并列一行。
 *
 * <p>两种诚实空态必须严格区分：{@code ledger == null} 表示本次投影没有账本证据（历史运行/未启用），
 * 空数组表示「已启用但本节点未派出」。绝不把未记录显示成 0，也不给未上报的 Token 补 0。
 */
export default function SubagentLedgerPanel({ ledger = null }) {
  const { t } = useI18n();

  if (ledger == null) {
    return (
      <Typography variant="caption" color="text.secondary" data-testid="subagent-ledger-unknown">
        {t('subagentLedger.unknown')}
      </Typography>
    );
  }

  if (ledger.length === 0) {
    return (
      <Typography variant="caption" color="text.secondary" data-testid="subagent-ledger-none">
        {t('subagentLedger.none')}
      </Typography>
    );
  }

  return (
    <Stack spacing={0.75} data-testid="subagent-ledger">
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
        {t('subagentLedger.title')}
      </Typography>
      {ledger.map((entry, index) => {
        const status = entry.status ?? '';
        const unreported = t('subagentLedger.unreported');
        return (
          <Box
            key={entry.id ?? `${entry.subagentCallId ?? 'row'}-${index}`}
            data-testid="subagent-ledger-row"
            sx={{
              px: 0.75,
              py: 0.5,
              borderRadius: 2,
              border: `1px solid ${googleTokens.outline}`
            }}
          >
            <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Chip
                size="small"
                color={STATUS_COLOR[status] ?? 'default'}
                variant={STATUS_COLOR[status] ? 'filled' : 'outlined'}
                label={STATUS_KEY[status] ? t(STATUS_KEY[status]) : status || unreported}
              />
              <Typography variant="caption" sx={{ overflowWrap: 'anywhere' }}>
                {entry.purpose || t('subagentLedger.noPurpose')}
              </Typography>
              <Chip
                size="small"
                variant="outlined"
                label={t('subagentLedger.toolCalls', { count: entry.toolCalls ?? 0 })}
              />
              <Chip
                size="small"
                variant="outlined"
                label={t('subagentLedger.depth', { depth: entry.depth ?? 0 })}
              />
            </Stack>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.25 }}
            >
              {t('subagentLedger.parentSaved', {
                tokens: entry.parentSavedTokensEst == null ? unreported : entry.parentSavedTokensEst
              })}
              {' · '}
              {t('subagentLedger.childTokens', {
                input: entry.subagentInputTokens == null ? unreported : entry.subagentInputTokens,
                output: entry.subagentOutputTokens == null ? unreported : entry.subagentOutputTokens
              })}
              {' · '}
              {t('subagentLedger.cost', {
                micros: entry.subagentCostMicros == null ? unreported : entry.subagentCostMicros
              })}
            </Typography>
          </Box>
        );
      })}
    </Stack>
  );
}
