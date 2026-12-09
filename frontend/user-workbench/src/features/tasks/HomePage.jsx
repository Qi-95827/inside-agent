import { Box, Button, ButtonBase, Menu, MenuItem, Stack, Typography } from '@mui/material';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import PlayCircleOutlineRounded from '@mui/icons-material/PlayCircleOutlineRounded';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { samplesApi } from '../../api/samples';
import { useTasks } from '../../hooks/useTasks';
import { usePageChrome } from '../../layout/pageChrome';
import StatusChip from '../../components/StatusChip';
import EmptyState from '../../components/EmptyState';
import TaskComposer from './TaskComposer';
import TeachingPlaybooks from './TeachingPlaybooks';
import { entryKindLabel, statusLabel } from '../../constants/labels';
import { googleTokens } from '../../theme/googleTheme';
import { oneLine, timeAgo } from '../../utils/format';
import { useI18n } from '../../i18n/I18nProvider';

function RunRow({ task, t, locale }) {
  const navigate = useNavigate();
  return (
    <ButtonBase
      onClick={() => navigate(`/runs/${task.runId}`)}
      sx={{
        width: '100%',
        textAlign: 'left',
        px: 2,
        py: 1.4,
        borderRadius: 2.5,
        borderTop: `1px solid ${googleTokens.outline}`,
        '&:hover': { bgcolor: 'var(--wb-canvas)' }
      }}
    >
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ width: '100%', minWidth: 0, alignItems: 'center' }}
      >
        <StatusChip value={task.taskStatus || task.status} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography noWrap sx={{ fontSize: 13.5, fontWeight: 500 }}>
            {oneLine(task.goal, 96) || t('common.unnamedTask')}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ minWidth: 0, alignItems: 'center' }}>
            <Typography
              variant="caption"
              sx={{ fontFamily: googleTokens.mono, color: googleTokens.textSecondary }}
            >
              #{task.runId?.slice(0, 8)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t('home.agentStatus', { status: statusLabel(task.status, locale) })}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {entryKindLabel(task.entryKind, locale)}
            </Typography>
            {Number(task.runCount) > 1 && (
              <Typography variant="caption" color="primary">
                {t('home.iterationRounds', { count: task.runCount })}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              {timeAgo(task.createdAt, locale)}
            </Typography>
          </Stack>
        </Box>
        <ChevronRightRounded
          sx={{ fontSize: 18, color: 'var(--wb-text-disabled)', flexShrink: 0 }}
        />
      </Stack>
    </ButtonBase>
  );
}

/** 热态右上角「标本」菜单：只读标本始终可达，不因为已有运行而消失。 */
function SampleMenu() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState(null);
  const samples = useQuery({ queryKey: ['samples'], queryFn: samplesApi.list, staleTime: 60_000 });
  const items = samples.data ?? [];
  if (items.length === 0) return null;
  return (
    <>
      <Button size="small" onClick={event => setAnchor(event.currentTarget)}>
        {t('samples.menu')}
      </Button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        {items.map(item => (
          <MenuItem
            key={item.sampleId}
            onClick={() => {
              setAnchor(null);
              navigate(`/runs/${item.sampleId}`);
            }}
            sx={{ maxWidth: 360 }}
          >
            <Stack sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 13 }} noWrap>
                {item.title || item.sampleId}
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap>
                {t('samples.readOnly')}
              </Typography>
            </Stack>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

/** 工作台首页：渐进式披露的任务编写区 + 冷态标本起步 / 热态最近 3 条运行。 */
export default function HomePage() {
  const navigate = useNavigate();
  const { t, locale } = useI18n();
  const tasks = useTasks();
  const recent = (tasks.data ?? []).filter(task => !task.archived).slice(0, 3);
  const cold = !tasks.isLoading && recent.length === 0;

  usePageChrome({
    trail: [{ label: t('nav.workspace') }, { label: t('nav.home') }]
  });

  return (
    <Box sx={{ minHeight: '100%', overflowY: 'auto' }}>
      <Box sx={{ maxWidth: 920, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 3, md: 5 } }}>
        <Stack spacing={0.75} sx={{ mb: 3 }}>
          <Typography
            variant="caption"
            sx={{ color: 'primary.main', fontWeight: 600, letterSpacing: '0.06em' }}
          >
            {t('home.quickStart')}
          </Typography>
          <Typography
            component="h1"
            sx={{ fontSize: 24, fontWeight: 600, letterSpacing: '-0.01em' }}
          >
            {t('home.title')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 680 }}>
            {t('home.description')}
          </Typography>
        </Stack>

        <TaskComposer />

        {cold ? (
          <Stack spacing={1} sx={{ mt: 4 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 500 }}>{t('home.coldTitle')}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t('home.coldDescription')}
            </Typography>
            <TeachingPlaybooks />
          </Stack>
        ) : (
          <>
            <Stack
              direction="row"
              sx={{ mt: 4.5, mb: 1, alignItems: 'center', justifyContent: 'space-between' }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <PlayCircleOutlineRounded
                  sx={{ fontSize: 19, color: googleTokens.textSecondary }}
                />
                <Typography sx={{ fontSize: 15, fontWeight: 500 }}>
                  {t('home.recentThree')}
                </Typography>
              </Stack>
              <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                <SampleMenu />
                <Button
                  size="small"
                  endIcon={<ChevronRightRounded />}
                  onClick={() => navigate('/runs')}
                >
                  {t('common.viewAll')}
                </Button>
              </Stack>
            </Stack>

            <Box
              sx={{
                bgcolor: 'var(--wb-surface)',
                border: `1px solid ${googleTokens.outline}`,
                borderRadius: 4,
                overflow: 'hidden'
              }}
            >
              {tasks.isLoading && (
                <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
                  {t('home.loadingRuns')}
                </Typography>
              )}
              {!tasks.isLoading && recent.length === 0 && (
                <EmptyState
                  compact
                  title={t('home.emptyTitle')}
                  description={t('home.emptyDescription')}
                />
              )}
              {recent.map(task => (
                <RunRow key={task.id} task={task} t={t} locale={locale} />
              ))}
            </Box>
          </>
        )}

        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: 2, textAlign: 'center' }}
        >
          {t('home.footer')}
        </Typography>
      </Box>
    </Box>
  );
}
