import { Typography } from '@mui/material';
import { useI18n } from '../../../i18n/I18nProvider';
import { jitEvidence } from './skillJit';

/**
 * P5 的 JIT 一行账：只有服务端真的记录过索引与翻阅时才展示数字。
 *
 * <p>没有记录（旧快照）或本节点没翻过书时明确说明，绝不把「未记录」显示成 0 本翻阅。
 */
export default function SkillJitLedger({ attempts, openedSkillIds = null }) {
  const { t } = useI18n();
  const jit = jitEvidence(attempts, openedSkillIds);
  const openedCount = jit.opened ? jit.opened.length : 0;
  if (!jit.recorded || openedCount === 0) {
    return (
      <Typography variant="caption" color="text.secondary" data-testid="microscope-p5-jit-none">
        {t('microPrimitive.jitNone')}
      </Typography>
    );
  }
  return (
    <Typography variant="caption" color="text.secondary" data-testid="microscope-p5-jit">
      {t('microPrimitive.jitLedger', {
        count: openedCount,
        ms: jit.durationMs ?? 0,
        tokens: jit.savedTokens ?? 0
      })}
    </Typography>
  );
}
