import { Alert, Box, Button, Chip, Stack, Typography } from '@mui/material';
import { ArrowRight, BookOpen, History, PlugZap } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/I18nProvider';
import { usePageChrome } from '../../layout/pageChrome';
import { googleTokens } from '../../theme/googleTheme';

interface Props {
  sampleId: string;
}

/**
 * InsideAgent 2.0 旧 1.x 教学标本深链（`#/runs/sample_*`）安全下线提示页。
 *
 * <p>严格遵守 PRD §3.3 与 A15 验收契约：
 * - 不请求 `/api/samples`，不轮询，不建立 SSE，不自动跳转至其他运行，不触发重跑；
 * - 清晰告知 1.x 离线录制标本已下线，并提供三条明确路径：连接真实模型、选择本人历史、查阅原理图谱。
 */
export default function LegacySampleRetiredView({ sampleId }: Props) {
  const { t } = useI18n();
  const navigate = useNavigate();

  usePageChrome({
    trail: [
      { label: t('nav.workspace'), to: '/' },
      { label: t('nav.runs'), to: '/runs' },
      { label: t('legacySample.breadcrumb') }
    ]
  });

  return (
    <Box
      data-testid="legacy-sample-retired-view"
      sx={{
        minHeight: '100%',
        overflowY: 'auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        px: { xs: 2, sm: 3 },
        py: { xs: 3, md: 5 }
      }}
    >
      <Box
        sx={{
          width: '100%',
          maxWidth: 640,
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          borderRadius: '16px',
          p: { xs: 2.5, sm: 3.5 },
          boxShadow: 'var(--wb-shadow-sm)'
        }}
      >
        <Stack spacing={2.25}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Chip size="small" color="warning" variant="outlined" label={t('legacySample.badge')} />
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontFamily: googleTokens.mono }}
              data-testid="legacy-sample-id"
            >
              {sampleId}
            </Typography>
          </Stack>

          <Box>
            <Typography component="h1" sx={{ fontSize: 22, fontWeight: 600, mb: 0.75 }}>
              {t('legacySample.title')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>
              {t('legacySample.description')}
            </Typography>
          </Box>

          <Alert severity="info" variant="outlined">
            {t('legacySample.historySafeNotice')}
          </Alert>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ pt: 0.5 }}>
            <Button
              variant="contained"
              startIcon={<PlugZap size={16} />}
              endIcon={<ArrowRight size={15} />}
              onClick={() => navigate('/')}
              data-testid="legacy-sample-connect"
            >
              {t('legacySample.actionConnect')}
            </Button>
            <Button
              variant="outlined"
              startIcon={<History size={16} />}
              onClick={() => navigate('/runs')}
              data-testid="legacy-sample-history"
            >
              {t('legacySample.actionHistory')}
            </Button>
            <Button
              variant="outlined"
              startIcon={<BookOpen size={16} />}
              onClick={() => navigate('/architecture')}
              data-testid="legacy-sample-principles"
            >
              {t('legacySample.actionPrinciples')}
            </Button>
          </Stack>
        </Stack>
      </Box>
    </Box>
  );
}
