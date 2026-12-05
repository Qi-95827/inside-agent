/**
 * 6 道安检门状态灯条（V9 Phase 3C，闭环 M2）。
 *
 * <p>与逐调用证据面板严格分工：
 * - 本组件是**概要槽位**，固定 6 个核心主关 + 后端实际落库出现的附加关，供快速扫视；
 * - 后端数组里**没有**某关记录时（如前置拒审提前返回、根本没执行到 `CANCEL_STATE`），
 *   必须显示中性的「未记录（未执行）」，**绝不冒充后端显式写入的 `SKIP`**；
 * - 顺序不是本组件的职责：附加关按后端 `gatewayChecks` 数组原序追加；
 *   逐调用面板 `GatePipeline` 100% 保留后端原序，不做任何静态表重排。
 */

import { Box, Chip, Stack, Tooltip, Typography } from '@mui/material';
import { googleTokens } from '../../../theme/googleTheme';
import { useI18n } from '../../../i18n/I18nProvider';
import { checkTitle } from './checkExplanations';

/** 6 个核心主关：概要槽位固定展示，缺失即「未记录」。 */
export const CORE_GATE_SLOTS = [
  'OWNERSHIP_AND_SCOPE',
  'TOOL_REGISTRY_GRANT',
  'BUDGET_AND_LOOP',
  'ARGUMENT_SCHEMA',
  'PATH_WHITELIST',
  'CANCEL_STATE'
] as const;

/** 单个槽位的语义状态；`unrecorded` 与后端显式 `skip` 必须严格区分。 */
export type GateSlotState =
  'pass' | 'deny' | 'skip' | 'risk-low' | 'risk-medium' | 'risk-high' | 'unrecorded';

/** 后端 `gatewayChecks[].status` → 槽位状态。 */
export function gateSlotState(status: string | null | undefined): GateSlotState {
  switch (status) {
    case 'PASS':
      return 'pass';
    case 'DENY':
      return 'deny';
    case 'SKIP':
      return 'skip';
    case 'LOW':
      return 'risk-low';
    case 'MEDIUM':
      return 'risk-medium';
    case 'HIGH':
      return 'risk-high';
    default:
      return 'unrecorded';
  }
}

interface SlotTone {
  bg: string;
  fg: string;
  border: string;
  labelKey: string;
}

/** 状态色调与文案：全部走语义令牌，未记录态保持中性灰。 */
const SLOT_TONES: Record<GateSlotState, SlotTone> = {
  pass: {
    bg: 'var(--wb-success-bg)',
    fg: 'var(--wb-success-fg)',
    border: 'var(--wb-success-border)',
    labelKey: 'gateway.lights.pass'
  },
  deny: {
    bg: 'var(--wb-error-bg)',
    fg: 'var(--wb-error-fg)',
    border: 'var(--wb-error-border)',
    labelKey: 'gateway.lights.deny'
  },
  skip: {
    bg: 'var(--wb-neutral-bg)',
    fg: 'var(--wb-neutral-fg)',
    border: 'var(--wb-outline)',
    labelKey: 'gateway.lights.skip'
  },
  'risk-low': {
    bg: 'var(--wb-success-bg)',
    fg: 'var(--wb-success-fg)',
    border: 'var(--wb-success-border)',
    labelKey: 'gateway.lights.low'
  },
  'risk-medium': {
    bg: 'var(--wb-warning-bg)',
    fg: 'var(--wb-warning-fg)',
    border: 'var(--wb-warning-border)',
    labelKey: 'gateway.lights.medium'
  },
  'risk-high': {
    bg: 'var(--wb-error-bg)',
    fg: 'var(--wb-error-fg)',
    border: 'var(--wb-error-border)',
    labelKey: 'gateway.lights.high'
  },
  unrecorded: {
    bg: 'transparent',
    fg: 'var(--wb-text-disabled)',
    border: 'var(--wb-outline)',
    labelKey: 'gateway.lights.unrecorded'
  }
};

interface GatewayCheckLike {
  gate?: string;
  status?: string;
  detail?: string;
  label?: string;
}

export interface GatewayLightsBarProps {
  /** 某一次已落库工具调用对应的 `gatewayChecks`（默认最新一次；绝不跨调用合并）。 */
  checks?: GatewayCheckLike[];
  /** 调用序号（从 1 开始）；与 `callCount` 一起标注「#k / 共 n 次」。 */
  callIndex?: number;
  callCount?: number;
  /** 该次调用的工具名。 */
  toolName?: string | null;
  /** 打开「全部逐次调用」玻璃盒；缺省时不渲染跳转按钮。 */
  onOpenAllCalls?: (() => void) | null;
}

/**
 * 概要灯条：6 个核心主关 + 后端实际出现的附加关。
 *
 * <p>数据只来自**当前这一次**调用的 `gatewayChecks`，不跨调用拼装，也不向其它节点扇出请求。
 */
export default function GatewayLightsBar({
  checks = [],
  callIndex,
  callCount,
  toolName,
  onOpenAllCalls
}: GatewayLightsBarProps) {
  const { t, locale } = useI18n();
  const recordedGates = new Set((checks ?? []).map(check => check?.gate));
  const extraChecks = (checks ?? []).filter(
    check => check?.gate && !(CORE_GATE_SLOTS as readonly string[]).includes(check.gate)
  );

  const renderSlot = (gate: string, check?: GatewayCheckLike) => {
    const state = gateSlotState(check?.status);
    const tone = SLOT_TONES[state];
    const title = checkTitle(gate, 'gateway', locale) || gate;
    return (
      <Tooltip
        key={gate}
        title={check?.detail || check?.label || t(tone.labelKey)}
        enterDelay={350}
      >
        <Box
          data-testid={`gateway-light-${gate}`}
          data-status={state}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.6,
            px: 0.85,
            py: 0.45,
            borderRadius: 1.5,
            bgcolor: tone.bg,
            border: `1px ${state === 'unrecorded' ? 'dashed' : 'solid'} ${tone.border}`,
            minWidth: 0,
            maxWidth: 210
          }}
        >
          <Box
            aria-hidden
            sx={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              flexShrink: 0,
              bgcolor: tone.fg,
              opacity: state === 'unrecorded' ? 0.45 : 1
            }}
          />
          <Typography
            sx={{
              fontSize: 11.5,
              fontWeight: 600,
              color: tone.fg,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}
          >
            {title}
          </Typography>
          <Typography sx={{ fontSize: 10.5, color: tone.fg, opacity: 0.85, flexShrink: 0 }}>
            {t(tone.labelKey)}
          </Typography>
        </Box>
      </Tooltip>
    );
  };

  return (
    <Box data-testid="gateway-lights" sx={{ minWidth: 0 }}>
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 0.6, gap: 1 }}
      >
        <Typography sx={{ fontSize: 12, fontWeight: 600, color: googleTokens.textSecondary }}>
          {t('gateway.lights.title')}
        </Typography>
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
          {callIndex != null && (
            <Typography
              data-testid="gateway-lights-call-seq"
              variant="caption"
              color="text.secondary"
              noWrap
            >
              {t('gateway.lights.callSeq', {
                index: callIndex,
                count: callCount ?? callIndex,
                tool: toolName || '—'
              })}
            </Typography>
          )}
          {onOpenAllCalls && (
            <Chip
              component="button"
              type="button"
              size="small"
              label={t('gateway.lights.viewAll')}
              onClick={onOpenAllCalls}
              sx={{
                height: 20,
                fontSize: 10.5,
                bgcolor: 'var(--wb-primary-softer)',
                color: 'var(--wb-info-fg)'
              }}
            />
          )}
        </Stack>
      </Stack>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.6 }}>
        {CORE_GATE_SLOTS.map(gate =>
          renderSlot(
            gate,
            (checks ?? []).find(check => check?.gate === gate)
          )
        )}
        {extraChecks.map(check => renderSlot(check.gate as string, check))}
      </Box>
      {recordedGates.size === 0 && (
        <Typography
          data-testid="gateway-lights-empty"
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: 0.6 }}
        >
          {t('gateway.lights.noEvidence')}
        </Typography>
      )}
    </Box>
  );
}
