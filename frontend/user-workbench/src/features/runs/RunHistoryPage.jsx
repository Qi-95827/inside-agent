import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography
} from '@mui/material';
import OpenInNewRounded from '@mui/icons-material/OpenInNewRounded';
import ArchiveOutlined from '@mui/icons-material/ArchiveOutlined';
import UnarchiveOutlined from '@mui/icons-material/UnarchiveOutlined';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import StatusChip from '../../components/StatusChip';
import EmptyState from '../../components/EmptyState';
import { useTasks } from '../../hooks/useTasks';
import { usePageChrome } from '../../layout/pageChrome';
import { useToast } from '../../components/ToastProvider';
import { tasksApi } from '../../api/tasks';
import { samplesApi } from '../../api/samples';
import { entryKindLabel, modelLabel, statusLabel } from '../../constants/labels';
import { dateTime, oneLine, shortId } from '../../utils/format';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import ExternalTraceSection from './ExternalTraceSection';

const historyStatuses = [
  'IN_PROGRESS',
  'AWAITING_REVIEW',
  'DELIVERED',
  'COMPLETED',
  'BLOCKED',
  'FAILED',
  'CANCELLED'
];

/** 运行历史：服务端任务列表，刷新后仍可按运行 ID 恢复视图。 */
export default function RunHistoryPage() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const tasks = useTasks();
  const [archived, setArchived] = useState(false);
  const [status, setStatus] = useState('ALL');
  const [keyword, setKeyword] = useState('');
  // 只读标本来源筛选：`sample` 时改用服务端录制目录，绝不伪造任务行。
  const [source, setSource] = useState('all');
  const samples = useQuery({
    queryKey: ['samples'],
    queryFn: samplesApi.list,
    staleTime: 60_000,
    enabled: source === 'sample'
  });

  usePageChrome({ trail: [{ label: t('nav.workspace') }, { label: t('nav.runs') }] });

  const rows = (tasks.data ?? [])
    .filter(task => task.archived === archived)
    .filter(
      task =>
        status === 'ALL' || (task.taskStatus || task.status) === status || task.status === status
    )
    .filter(task => {
      if (!keyword.trim()) return true;
      const query = keyword.trim().toLowerCase();
      return (
        String(task.goal ?? '')
          .toLowerCase()
          .includes(query) ||
        String(task.runId ?? '')
          .toLowerCase()
          .includes(query)
      );
    });

  const archive = async task => {
    try {
      await tasksApi.archive(task.id, !task.archived);
      await queryClient.invalidateQueries({ queryKey: ['tasks'] });
      toast.success(task.archived ? t('run.unarchived') : t('run.archived'));
    } catch (error) {
      toast.error(error.message);
    }
  };

  return (
    <Box sx={{ overflowY: 'auto', height: '100%' }}>
      <Box sx={{ maxWidth: 1100, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 3, md: 4 } }}>
        <ExternalTraceSection />
        <Stack
          direction={{ xs: 'column', sm: 'row' }}

          sx={{ mb: 2.5, justifyContent: 'space-between', gap: 1.5 }}
        >
          <Box>
            <Typography component="h1" sx={{ fontSize: 22, fontWeight: 500 }}>
              {t('history.title')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t('history.description')}
            </Typography>
          </Box>
          <Button variant="contained" onClick={() => navigate('/?new=1')}>
            {t('nav.newTask')}
          </Button>
        </Stack>

        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={1.5}

          sx={{
            mb: 2,
            p: 1.5,
            bgcolor: 'var(--wb-surface)',
            border: `1px solid ${googleTokens.outline}`,
            borderRadius: 3,
            alignItems: { md: 'center' }
          }}
        >
          <TextField
            size="small"
            placeholder={t('history.search')}
            value={keyword}
            onChange={event => setKeyword(event.target.value)}
            sx={{ flex: 1, minWidth: 220 }}
          />

          <TextField
            select
            size="small"
            label={t('common.status')}
            value={status}
            onChange={event => setStatus(event.target.value)}
            sx={{ minWidth: 150 }}
          >
            <MenuItem value="ALL">{t('history.allStatuses')}</MenuItem>
            {historyStatuses.map(key => (
              <MenuItem key={key} value={key}>
                {statusLabel(key, locale)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label={t('history.allSources')}
            value={source}
            onChange={event => setSource(event.target.value)}
            sx={{ minWidth: 160 }}
          >
            <MenuItem value="all">{t('history.allSources')}</MenuItem>
            <MenuItem value="sample">{t('history.samplesOnly')}</MenuItem>
          </TextField>
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={archived}
                onChange={event => setArchived(event.target.checked)}
              />
            }
            label={<Typography variant="body2">{t('history.archivedOnly')}</Typography>}
          />
        </Stack>

        {tasks.isError && <Alert severity="error">{tasks.error.message}</Alert>}
        {tasks.isLoading && (
          <Typography variant="body2" color="text.secondary">
            {t('history.loading')}
          </Typography>
        )}

        {source === 'sample' && (
          <Stack spacing={1.2}>
            {(samples.data ?? []).map(item => (
              <Box
                key={item.sampleId}
                sx={{
                  bgcolor: 'var(--wb-surface)',
                  border: `1px solid ${googleTokens.outline}`,
                  borderRadius: 4,
                  px: { xs: 1.75, sm: 2.25 },
                  py: 1.6,
                  display: 'flex',
                  gap: 1.5,
                  alignItems: { sm: 'center' },
                  flexDirection: { xs: 'column', sm: 'row' }
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack
                    direction="row"
                    spacing={0.9}
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <Chip
                      size="small"
                      label={t('samples.readOnly')}
                      sx={{
                        height: 20,
                        bgcolor: 'var(--ia-accent-soft)',
                        color: 'var(--ia-accent-main)'
                      }}
                    />
                    <Typography sx={{ fontSize: 14, fontWeight: 500 }}>
                      {item.title || item.sampleId}
                    </Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {item.summary}
                  </Typography>
                </Box>
                <Button
                  size="small"
                  startIcon={<OpenInNewRounded />}
                  onClick={() => navigate(`/runs/${item.sampleId}`)}
                >
                  {t('history.openRun')}
                </Button>
              </Box>
            ))}
          </Stack>
        )}

        {source !== 'sample' && (
          <Stack spacing={1.2}>
            {rows.map(task => (
              <Box
                key={task.id}
                sx={{
                  bgcolor: 'var(--wb-surface)',
                  border: `1px solid ${googleTokens.outline}`,
                  borderRadius: 4,
                  px: { xs: 1.75, sm: 2.25 },
                  py: 1.6,
                  display: 'flex',
                  gap: 1.5,
                  alignItems: { sm: 'center' },
                  flexDirection: { xs: 'column', sm: 'row' }
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack
                    direction="row"
                    spacing={0.9}
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <StatusChip value={task.taskStatus || task.status} />
                    <Typography sx={{ fontSize: 14, fontWeight: 500 }}>
                      {oneLine(task.goal, 90) || t('common.unnamedTask')}
                    </Typography>
                  </Stack>
                  <Stack direction="row" spacing={1.2} sx={{ mt: 0.6, flexWrap: 'wrap' }}>
                    <Typography
                      variant="caption"
                      sx={{ fontFamily: googleTokens.mono }}
                      color="text.secondary"
                    >
                      #{shortId(task.runId)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t('home.agentStatus', { status: statusLabel(task.status, locale) })}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {entryKindLabel(task.entryKind, locale)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {modelLabel(task.modelMode, undefined, locale)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {dateTime(task.createdAt, locale)}
                    </Typography>
                    {task.modelMode === 'mock' && (
                      <Chip
                        size="small"
                        label={t('run.historyMock')}
                        sx={{
                          height: 20,
                          bgcolor: 'var(--wb-neutral-bg)',
                          color: 'var(--wb-text-secondary)'
                        }}
                      />
                    )}
                    {task.archived && (
                      <Chip
                        size="small"
                        label={t('labels.status.ARCHIVED')}
                        sx={{ height: 20, bgcolor: 'var(--wb-neutral-bg)' }}
                      />
                    )}
                  </Stack>
                </Box>
                <Stack direction="row" spacing={0.75} sx={{ flexShrink: 0 }}>
                  <Button
                    size="small"
                    startIcon={<OpenInNewRounded />}
                    onClick={() => navigate(`/runs/${task.runId}`)}
                  >
                    {t('history.openRun')}
                  </Button>
                  <Button
                    size="small"
                    color="inherit"
                    startIcon={task.archived ? <UnarchiveOutlined /> : <ArchiveOutlined />}
                    onClick={() => archive(task)}
                  >
                    {task.archived ? t('history.unarchive') : t('history.archive')}
                  </Button>
                </Stack>
              </Box>
            ))}
          </Stack>
        )}

        {source !== 'sample' && !tasks.isLoading && rows.length === 0 && (
          <Box
            sx={{
              bgcolor: 'var(--wb-surface)',
              border: `1px solid ${googleTokens.outline}`,
              borderRadius: 4
            }}
          >
            <EmptyState
              title={archived ? t('history.emptyArchived') : t('history.empty')}
              description={
                archived ? t('history.emptyArchivedDescription') : t('history.emptyDescription')
              }
              action={{ label: t('nav.newTask'), onClick: () => navigate('/?new=1') }}
            />
          </Box>
        )}
      </Box>
    </Box>
  );
}
