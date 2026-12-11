import { useEffect, useMemo, useState } from 'react';
import { Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import CheckRounded from '@mui/icons-material/CheckRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import RemoveRounded from '@mui/icons-material/RemoveRounded';
import ErrorOutlineRounded from '@mui/icons-material/ErrorOutlineRounded';
import { googleTokens } from '../../../theme/googleTheme';
import { useI18n } from '../../../i18n/I18nProvider';
import { checkTitle, gatewayCheckRules } from './checkExplanations';
import { gatewayCheckProjection } from './gatewayCheckProjection';

/** 单道安检门的语义色。风险分级用 LOW/MEDIUM/HIGH 作为状态值，不能按 PASS/DENY 处理。 */
function tone(status) {
  switch (status) {
    case 'PASS':
    case 'LOW':
      return {
        bg: googleTokens.successBg,
        fg: googleTokens.successFg,
        border: 'var(--wb-success-border)',
        icon: <CheckRounded sx={{ fontSize: 14 }} />
      };
    case 'MEDIUM':
      return {
        bg: 'var(--wb-warning-bg)',
        fg: 'var(--wb-warning-fg)',
        border: 'var(--wb-warning-border-soft)',
        icon: <ErrorOutlineRounded sx={{ fontSize: 14 }} />
      };
    case 'SKIP_UPSTREAM':
    case 'NOT_ENABLED':
    case 'REQUIRE_APPROVAL':
      return {
        bg: 'var(--wb-warning-bg)',
        fg: 'var(--wb-warning-fg)',
        border: 'var(--wb-warning-border-soft)',
        icon: <ErrorOutlineRounded sx={{ fontSize: 14 }} />
      };
    case 'NOT_RECORDED':
    case 'NOT_APPLICABLE':
    case 'NOT_EXECUTED':
    case 'RECORDED_SUCCESS_ONLY':
    case 'SKIP':
      return {
        bg: 'var(--wb-surface-subtle)',
        fg: 'var(--wb-text-secondary)',
        border: googleTokens.outline,
        icon: <RemoveRounded sx={{ fontSize: 14 }} />
      };
    case 'DENY':
    case 'HIGH':
      return {
        bg: googleTokens.errorBg,
        fg: googleTokens.errorFg,
        border: 'var(--wb-error-border)',
        icon: <CloseRounded sx={{ fontSize: 14 }} />
      };
    default:
      return {
        bg: googleTokens.neutralBg,
        fg: googleTokens.neutralFg,
        border: googleTokens.outline,
        icon: <RemoveRounded sx={{ fontSize: 14 }} />
      };
  }
}

/**
 * 默认选中被拦截的那道门；没有拦截时选中最后一道。
 *
 * <p>用户最想知道的是「为什么停在这里」，而不是从头读一遍全部通过记录。
 */
export function defaultGateIndex(checks) {
  if (!checks || checks.length === 0) return -1;
  // 风险分级 HIGH 不是拒绝；默认只定位真实 DENY 的门，避免把已批准的高风险误标成被拦截。
  const denied = checks.findIndex(item => item.status === 'DENY');
  return denied >= 0 ? denied : checks.length - 1;
}

/**
 * 同一规范门内多个子检查的汇总：只有真实 DENY 才拒绝；否则优先取决策门的真实裁决。
 *
 * <p>`RISK_ASSESSMENT = HIGH` 只是风险等级，不等于拒绝。06 门必须优先读
 * `EDITED_ARGS_REVALIDATION` / `DYNAMIC_APPROVAL` 的实际裁决，让「高风险已批准」汇总为 PASS。
 */
function groupStatus(checks) {
  if (!checks || checks.length === 0) return 'NOT_RECORDED';
  if (checks.some(item => item.status === 'DENY')) return 'DENY';
  for (const gate of ['EDITED_ARGS_REVALIDATION', 'DYNAMIC_APPROVAL']) {
    const decision = checks.find(item => item.gate === gate);
    if (
      decision &&
      !['NOT_RECORDED', 'NOT_APPLICABLE', 'SKIP', 'SKIP_UPSTREAM'].includes(decision.status)
    ) {
      return decision.status;
    }
  }
  const real = checks.find(
    item => !['NOT_RECORDED', 'NOT_APPLICABLE', 'SKIP', 'SKIP_UPSTREAM'].includes(item.status)
  );
  return real?.status || checks[0].status;
}

function checkNumberLabel(group) {
  return group.number;
}

/**
 * ToolGateway 安检门流水线。
 *
 * <p>无投影上下文时保持历史行为：关卡顺序就是后端记录顺序，序号按数组下标显示。
 * 传入投影上下文时严格按权威规范门号渲染 01、02、H1、03…08：子检查归并进同一门号卡片，
 * 绝不占用新门号；前置系统守卫（预算/取消）单独成条，不计入 8 门分母。
 */
export default function GatePipeline({ checks = [], selected = -1, onSelect, context = null }) {
  const { t, locale } = useI18n();
  const rules = useMemo(() => gatewayCheckRules(locale), [locale]);
  const projection = useMemo(
    () => (context ? gatewayCheckProjection(checks, context) : null),
    [checks, context]
  );
  const [expanded, setExpanded] = useState(null);

  useEffect(() => {
    if (!projection) return;
    const denied = projection.gates.find(group => groupStatus(group.checks) === 'DENY');
    setExpanded(denied ? denied.number : null);
    // 仅随真实记录变化复位，避免点开后被无关重渲染折叠。
  }, [projection]);

  if (!projection) {
    const visibleChecks = checks;
    const active = visibleChecks[selected];
    const activeTone = active ? tone(active.status) : null;
    const activeRule = active ? rules[active.gate] : null;
    if (visibleChecks.length === 0) {
      return (
        <Typography variant="caption" color="text.secondary">
          {t('gateway.noChecks')}
        </Typography>
      );
    }
    return (
      <Box data-testid="gate-pipeline">
        <Stack
          direction="row"
          sx={{ alignItems: 'stretch', flexWrap: 'wrap', rowGap: 0.75, columnGap: 0 }}
        >
          {visibleChecks.map((check, index) => {
            const colors = tone(check.status);
            const isActive = index === selected;
            return (
              <Box key={`${check.gate}:${index}`} sx={{ display: 'flex', alignItems: 'center' }}>
                {index > 0 && (
                  <Box
                    aria-hidden
                    sx={{ width: 14, height: 2, bgcolor: colors.border, flexShrink: 0 }}
                  />
                )}
                <Tooltip title={check.detail || check.label || ''} enterDelay={350}>
                  <Box
                    component="button"
                    type="button"
                    data-testid={`gate-stage-${check.gate}`}
                    data-status={check.status}
                    aria-pressed={isActive}
                    onClick={() => onSelect?.(isActive ? -1 : index)}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 0.5,
                      px: 0.9,
                      py: 0.55,
                      borderRadius: 2,
                      cursor: 'pointer',
                      bgcolor: colors.bg,
                      border: `1px solid ${isActive ? colors.fg : colors.border}`,
                      boxShadow: isActive ? `0 0 0 2px ${colors.bg}` : 'none',
                      font: 'inherit',
                      maxWidth: 190
                    }}
                  >
                    <Box sx={{ color: colors.fg, display: 'flex' }}>{colors.icon}</Box>
                    <Typography
                      sx={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: colors.fg,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {index + 1}. {checkTitle(check.gate, 'gateway', locale) || check.label}
                    </Typography>
                  </Box>
                </Tooltip>
              </Box>
            );
          })}
        </Stack>

        {active && (
          <Box
            data-testid="gate-detail"
            sx={{
              mt: 0.9,
              p: 1.1,
              borderRadius: 2,
              bgcolor: 'var(--wb-surface-subtle)',
              border: `1px solid ${activeTone.border}`
            }}
          >
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.4 }}>
              <Chip
                size="small"
                label={active.status}
                sx={{ bgcolor: activeTone.bg, color: activeTone.fg, fontWeight: 700, height: 20 }}
              />
              <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>
                {checkTitle(active.gate, 'gateway', locale) || active.label}
              </Typography>
            </Stack>
            <Typography variant="caption" sx={{ display: 'block', lineHeight: 1.55 }}>
              {active.detail || t('gateway.checkDone')}
            </Typography>
            {activeRule && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.4, lineHeight: 1.55 }}
              >
                <strong>{t('gateway.why')}</strong>
                {activeRule.purpose}
              </Typography>
            )}
          </Box>
        )}
      </Box>
    );
  }

  return (
    <Box data-testid="gate-pipeline" data-mode="projected">
      <Stack
        direction="row"
        spacing={0.5}
        sx={{ mb: 0.65, flexWrap: 'wrap' }}
        data-testid="gate-pre-guards"
      >
        {projection.preGuards.map(item => {
          const colors = tone(item.status);
          return (
            <Chip
              key={item.gate}
              size="small"
              data-testid={`gate-pre-${item.gate}`}
              label={`${checkTitle(item.gate, 'gateway', locale) || item.label || item.gate} · ${item.status}`}
              sx={{ height: 20, bgcolor: colors.bg, color: colors.fg, fontWeight: 600 }}
            />
          );
        })}
      </Stack>

      <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', rowGap: 0.6 }}>
        {projection.gates.map(group => {
          const status = groupStatus(group.checks);
          const colors = tone(status);
          const isOpen = expanded === group.number;
          const title =
            checkTitle(group.checks[0]?.gate, 'gateway', locale) || group.title || group.number;
          return (
            <Box
              key={group.number}
              component="button"
              type="button"
              data-testid={`gate-group-${group.number}`}
              data-status={status}
              aria-pressed={isOpen}
              onClick={() => setExpanded(isOpen ? null : group.number)}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.6,
                px: 1,
                py: 0.55,
                borderRadius: 2,
                cursor: 'pointer',
                bgcolor: colors.bg,
                border: `1px solid ${isOpen ? colors.fg : colors.border}`,
                font: 'inherit',
                maxWidth: 220
              }}
            >
              <Typography
                data-testid={`gate-number-${group.number}`}
                sx={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: colors.fg,
                  fontVariantNumeric: 'tabular-nums'
                }}
              >
                {checkNumberLabel(group)}
              </Typography>
              <Box sx={{ color: colors.fg, display: 'flex' }}>{colors.icon}</Box>
              <Typography
                sx={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: colors.fg,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {title}
              </Typography>
            </Box>
          );
        })}
      </Stack>

      {expanded &&
        (() => {
          const group = projection.gates.find(item => item.number === expanded);
          if (!group) return null;
          return (
            <Box
              data-testid="gate-group-detail"
              sx={{
                mt: 0.9,
                p: 1.1,
                borderRadius: 2,
                bgcolor: 'var(--wb-surface-subtle)',
                border: `1px solid ${tone(groupStatus(group.checks)).border}`
              }}
            >
              <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.5 }}>
                <Chip
                  size="small"
                  label={groupStatus(group.checks)}
                  sx={{
                    bgcolor: tone(groupStatus(group.checks)).bg,
                    color: tone(groupStatus(group.checks)).fg,
                    fontWeight: 700,
                    height: 20
                  }}
                />
                <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>
                  {group.number} · {group.title}
                </Typography>
              </Stack>
              <Stack spacing={0.7}>
                {group.checks.map(item => (
                  <Box key={item.gate} data-testid={`gate-detail-${item.gate}`}>
                    <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center' }}>
                      <Typography sx={{ fontSize: 12, fontWeight: 600 }}>
                        {checkTitle(item.gate, 'gateway', locale) || item.label}
                      </Typography>
                      <Chip
                        size="small"
                        label={item.status}
                        sx={{
                          height: 18,
                          fontSize: 10.5,
                          bgcolor: tone(item.status).bg,
                          color: tone(item.status).fg,
                          fontWeight: 700
                        }}
                      />
                      {item.durationMs != null && (
                        <Typography variant="caption" color="text.secondary">
                          {item.durationMs} ms
                        </Typography>
                      )}
                    </Stack>
                    <Typography variant="caption" sx={{ display: 'block', lineHeight: 1.55 }}>
                      {item.detail || t('gateway.checkDone')}
                    </Typography>
                    {item.evidence && (
                      <Box
                        component="pre"
                        data-testid={`gate-evidence-${item.gate}`}
                        sx={{
                          m: 0,
                          mt: 0.35,
                          p: 0.7,
                          borderRadius: 1.5,
                          bgcolor: 'var(--wb-surface)',
                          border: '1px solid var(--wb-outline)',
                          fontSize: 10.5,
                          lineHeight: 1.45,
                          overflowX: 'auto',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-all'
                        }}
                      >
                        {JSON.stringify(item.evidence, null, 2)}
                      </Box>
                    )}
                    {item.gate === 'DECLARATIVE_SECURITY_HOOK' && (
                      <Box
                        data-testid="gate-hook-evidence"
                        sx={{
                          mt: 0.5,
                          p: 0.75,
                          borderRadius: 1.5,
                          bgcolor: 'var(--wb-surface)',
                          border: '1px solid var(--wb-outline)'
                        }}
                      >
                        <Typography variant="caption" sx={{ display: 'block' }}>
                          {t('gateway.hook.ruleId')}：
                          {item.evidence?.ruleId ?? t('gateway.hook.notRecorded')}
                        </Typography>
                        <Typography variant="caption" sx={{ display: 'block' }}>
                          {t('gateway.hook.stage')}：
                          {item.evidence?.shortCircuitStage ?? t('gateway.hook.notRecorded')}
                        </Typography>
                        <Typography variant="caption" sx={{ display: 'block' }}>
                          {t('gateway.hook.before')}：
                          {item.evidence?.beforeWorkspaceSha256 ?? t('gateway.hook.notRecorded')}
                        </Typography>
                        <Typography variant="caption" sx={{ display: 'block' }}>
                          {t('gateway.hook.after')}：
                          {item.evidence?.afterWorkspaceSha256 ?? t('gateway.hook.notRecorded')}
                        </Typography>
                        <Typography variant="caption" sx={{ display: 'block' }}>
                          {t('gateway.hook.workspaceMatch')}：
                          {item.evidence?.workspaceUnchanged === true
                            ? t('gateway.hook.matched')
                            : item.evidence?.workspaceUnchanged === false
                              ? t('gateway.hook.mismatched')
                              : t('gateway.hook.notRecorded')}
                        </Typography>
                      </Box>
                    )}
                  </Box>
                ))}
              </Stack>
            </Box>
          );
        })()}
    </Box>
  );
}
