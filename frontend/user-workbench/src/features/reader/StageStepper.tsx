import { Box, Button, ButtonBase, Chip, Stack, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import type { PlanStageSummary } from '../../api/reader';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';

interface Props {
  stages: PlanStageSummary[];
  activeNodeId?: string | null;
  runPhase: string;
  mode: 'FOLLOW' | 'PIN';
  unseenStepsSincePin: number;
  stackLength: number;
  streamConnected?: boolean;
  onSelectStage?: (nodeId: string) => void;
  onSelectOutcome?: () => void;
  onFollowLive: () => void;
  onPopBack: () => void;
}

/**
 * 连线式 4 步阶段步进条 + 阅读固定/回到现场条（对齐 Figma F03）。
 *
 * <p>左侧为 `01 分析 — 02 修改 — 03 审查 — 04 交付结果` 连线式编号步进条；
 * 右侧展示 `阅读已固定 · 现场新增 N 步 · 回到现场 →` 与返回定位栈。
 */
export default function StageStepper({
  stages,
  activeNodeId,
  runPhase,
  mode,
  unseenStepsSincePin,
  stackLength,
  streamConnected = true,
  onSelectStage,
  onSelectOutcome,
  onFollowLive,
  onPopBack
}: Props) {
  const { t } = useI18n();

  const isTerminal = [
    'COMPLETED',
    'FAILED',
    'LIMITED',
    'CANCELLED',
    'INTERRUPTED',
    'BLOCKED'
  ].includes(runPhase);

  return (
    <Box
      data-testid="reader-stage-stepper"
      sx={{
        display: 'flex',
        flexDirection: { xs: 'column', md: 'row' },
        alignItems: { xs: 'stretch', md: 'center' },
        justifyContent: 'space-between',
        gap: 1.5,
        px: 0.5
      }}
    >
      {/* 连线式阶段步进条 */}
      <Box
        component="details"
        sx={{
          minWidth: 0,
          maxWidth: '100%',
          '& summary': { cursor: 'pointer', color: 'primary.main' }
        }}
      >
        <summary>{t('learn.deps')}</summary>
        <Stack
          direction="row"
          spacing={0}
          sx={{
            alignItems: 'center',
            overflowX: 'auto',
            py: 0.25,
            minWidth: 0
          }}
        >
          {stages.map((stage, idx) => {
            const active = stage.nodeId === activeNodeId;
            const seqText = String(stage.sequence ?? idx + 1).padStart(2, '0');
            const label = stage.label || stage.key || stage.nodeId;
            return (
              <Box key={stage.nodeId} sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                <ButtonBase
                  onClick={() => onSelectStage?.(stage.nodeId)}
                  sx={{
                    px: 1.5,
                    py: 0.5,
                    borderRadius: '9999px',
                    fontSize: 12.5,
                    fontWeight: active ? 600 : 500,
                    bgcolor: active ? 'var(--ia-accent-soft)' : 'var(--ia-surface-card)',
                    color: active ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
                    border: `1px solid ${active ? 'var(--ia-accent-main)' : googleTokens.outline}`,
                    fontVariantNumeric: 'tabular-nums',
                    transition: 'background-color 120ms ease'
                  }}
                >
                  {seqText} {label}
                </ButtonBase>
                <Box
                  aria-hidden
                  sx={{
                    width: { xs: 14, sm: 24 },
                    height: 1,
                    bgcolor: googleTokens.outline,
                    flexShrink: 0
                  }}
                />
              </Box>
            );
          })}

          {/* 第 4 步聚合节点：交付结果 */}
          <ButtonBase
            onClick={onSelectOutcome}
            data-testid="stepper-outcome-node"
            sx={{
              px: 1.5,
              py: 0.5,
              borderRadius: '9999px',
              fontSize: 12.5,
              fontWeight: isTerminal ? 600 : 500,
              bgcolor: isTerminal ? 'var(--ia-surface-muted)' : 'var(--ia-surface-card)',
              color: isTerminal ? 'var(--ia-text-primary)' : 'var(--ia-text-secondary)',
              border: `1px solid ${googleTokens.outline}`,
              fontVariantNumeric: 'tabular-nums',
              flexShrink: 0
            }}
          >
            {String(stages.length + 1).padStart(2, '0')} {t('reader.stepperOutcome')}
          </ButtonBase>
        </Stack>
      </Box>

      {/* 右侧：阅读固定与回到现场 */}
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: 'center',
          justifyContent: { xs: 'flex-start', md: 'flex-end' },
          flexWrap: 'wrap',
          flexShrink: 0
        }}
      >
        {!streamConnected && !isTerminal && (
          <Chip
            size="small"
            icon={<RefreshCw size={12} />}
            label={t('reader.streamPollingFallback')}
            sx={{ height: 24, fontSize: 11 }}
          />
        )}

        {stackLength > 0 && (
          <Button
            size="small"
            variant="text"
            startIcon={<ArrowLeft size={13} />}
            onClick={onPopBack}
            data-testid="reader-back-btn"
            sx={{ fontSize: 12.5, borderRadius: '10px' }}
          >
            {t('reader.popBack', { count: stackLength })}
          </Button>
        )}

        <Typography
          variant="caption"
          data-testid="reader-mode-chip"
          sx={{
            color: mode === 'PIN' ? 'var(--ia-accent-main)' : 'var(--ia-text-secondary)',
            fontWeight: 500
          }}
        >
          {mode === 'PIN' ? t('reader.modePin') : t('reader.modeFollow')}
          {mode === 'PIN' && unseenStepsSincePin > 0
            ? ` · ${t('reader.newStepsNotice', { count: unseenStepsSincePin })}`
            : ''}
        </Typography>

        {mode === 'PIN' && (
          <Button
            size="small"
            variant="text"
            endIcon={<ArrowRight size={13} />}
            onClick={onFollowLive}
            data-testid="reader-follow-live"
            sx={{ fontSize: 12.5, fontWeight: 600, borderRadius: '10px' }}
          >
            {t('reader.backToLive')}
          </Button>
        )}
      </Stack>
    </Box>
  );
}
