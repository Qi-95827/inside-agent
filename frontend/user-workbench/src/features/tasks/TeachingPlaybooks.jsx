import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import { FlaskConical } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { samplesApi } from '../../api/samples';
import { useI18n } from '../../i18n/I18nProvider';

/**
 * 首页冷态起步区：2 张真实只读标本 + 1 张 0-Key 架构解剖卡。
 *
 * <p>全部来自 `GET /api/samples` 的服务端录制件；这里不创建任务、不选择模型、不产生任何外呼。
 * 卡片只消费主题令牌，玻璃质感来自 `.ia-glass` 类。
 */
export default function TeachingPlaybooks() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const samples = useQuery({ queryKey: ['samples'], queryFn: samplesApi.list, staleTime: 60_000 });
  const items = samples.data ?? [];

  return (
    <Box sx={{ mt: 4 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1.25 }}>
        <FlaskConical size={18} color="var(--ia-accent-main)" aria-hidden />
        <Typography sx={{ fontSize: 15, fontWeight: 500 }}>{t('samples.title')}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ minWidth: 0 }} noWrap>
          {t('samples.description')}
        </Typography>
      </Stack>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
          gap: 1.5
        }}
      >
        {items.map(item => (
          <Stack
            key={item.sampleId}
            className="ia-glass"
            spacing={1}
            sx={{ p: 2, borderRadius: 4, justifyContent: 'space-between' }}
          >
            <Box>
              <Stack
                direction="row"
                spacing={0.75}
                sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 0.75 }}
              >
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                  {item.title || item.sampleId}
                </Typography>
                <Chip
                  size="small"
                  label={
                    item.kind === 'PATH_WHITELIST_BLOCKED'
                      ? t('samples.blockedTag')
                      : t('samples.completedTag')
                  }
                  sx={{
                    bgcolor: 'var(--ia-accent-soft)',
                    color: 'var(--ia-accent-main)',
                    fontSize: 11
                  }}
                />
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.55 }}>
                {item.summary}
              </Typography>
              <Typography
                variant="caption"
                sx={{ display: 'block', mt: 0.75, color: 'var(--ia-text-disabled)' }}
              >
                {t('samples.readOnly')}
                {item.provenance?.recordedAt
                  ? ` · ${t('samples.recordedAt', { time: item.provenance.recordedAt })}`
                  : ''}
              </Typography>
            </Box>
            <Button
              size="small"
              variant="outlined"
              endIcon={<ChevronRightRounded />}
              onClick={() => navigate(`/runs/${item.sampleId}`)}
              sx={{ alignSelf: 'flex-start' }}
            >
              {t('home.openSample')}
            </Button>
          </Stack>
        ))}

        {items.length === 0 && !samples.isLoading && (
          <Typography variant="body2" color="text.secondary">
            {samples.isError ? t('samples.loadFailed') : ''}
          </Typography>
        )}

        <Stack
          className="ia-glass"
          spacing={1}
          sx={{ p: 2, borderRadius: 4, justifyContent: 'space-between' }}
        >
          <Box>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.75 }}>
              <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
                {t('samples.architectureCard')}
              </Typography>
              <Chip
                size="small"
                label="0-Key"
                sx={{
                  bgcolor: 'var(--ia-accent-soft)',
                  color: 'var(--ia-accent-main)',
                  fontSize: 11
                }}
              />
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.55 }}>
              {t('samples.architectureCardDescription')}
            </Typography>
          </Box>
          <Button
            size="small"
            variant="outlined"
            endIcon={<ChevronRightRounded />}
            onClick={() => navigate('/architecture')}
            sx={{ alignSelf: 'flex-start', borderColor: 'var(--ia-accent-main)' }}
          >
            {t('samples.architectureCard')}
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}
