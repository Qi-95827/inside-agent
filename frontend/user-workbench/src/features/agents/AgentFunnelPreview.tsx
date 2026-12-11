import { Box, Chip, Divider, Stack, Typography } from '@mui/material';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';
import type { PrivateAgentView } from '../../types/studio';

/**
 * C2 运行期权限漏斗（4 层中性灰）。
 *
 * <p>只做可视化摘要：未授予工具绝不标红，也不计入安全拦截；真实授权仍以服务端预览为准。
 */
export default function AgentFunnelPreview({ agent }: { agent: PrivateAgentView | null }) {
  const { t } = useI18n();
  const tools = agent?.tools ?? [];
  const skills = agent?.skills ?? [];
  const layers = [
    { key: 'task', label: t('agents.funnel.role', { role: agent?.permissionRole ?? '—' }) },
    { key: 'skills', label: `Skills ${skills.length}` },
    { key: 'tools', label: `Tools ${tools.length}` },
    { key: 'final', label: agent?.definitionRef || t('agents.funnel.needPublish') }
  ];
  return (
    <Box
      data-testid="agent-floating-detail"
      sx={{
        position: { lg: 'sticky' },
        top: 16,
        p: 2,
        borderRadius: 4,
        border: `1px solid ${googleTokens.outline}`,
        bgcolor: 'var(--wb-surface)',
        boxShadow: 2
      }}
    >
      <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
        {t('agents.funnel.inlineTitle')}
      </Typography>
      <Typography variant="caption" color="text.secondary">
        {agent?.name || t('agents.noDescription')}
      </Typography>
      <Divider sx={{ my: 1.25 }} />
      <Stack spacing={0.8}>
        {layers.map((layer, index) => (
          <Box
            key={layer.key}
            data-testid={`agent-funnel-layer-${index + 1}`}
            sx={{
              px: 1.1,
              py: 0.8,
              borderRadius: 2.5,
              bgcolor: 'var(--wb-canvas)',
              border: `1px solid ${googleTokens.outline}`,
              color: 'text.secondary'
            }}
          >
            <Typography variant="caption" sx={{ fontFamily: googleTokens.mono }}>
              {index + 1} · {layer.label}
            </Typography>
          </Box>
        ))}
      </Stack>
      <Stack direction="row" spacing={0.6} sx={{ mt: 1.25, flexWrap: 'wrap' }}>
        <Chip size="small" label={`${t('agents.funnel.granted', { count: tools.length })}`} />
        <Chip size="small" variant="outlined" label={t('agents.funnel.inlineHint')} />
      </Stack>
    </Box>
  );
}
