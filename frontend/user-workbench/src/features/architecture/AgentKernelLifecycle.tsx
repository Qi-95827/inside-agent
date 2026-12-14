import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Chip, Stack, Typography } from '@mui/material';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import { Link as RouterLink } from 'react-router-dom';
import { tasksApi } from '../../api/tasks';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';

export const AGENT_KERNEL_RINGS = [
  {
    id: '01',
    titleKey: 'architecture.kernel.ring.01',
    detailKey: 'architecture.kernel.detail.01'
  },
  {
    id: '02',
    titleKey: 'architecture.kernel.ring.02',
    detailKey: 'architecture.kernel.detail.02'
  },
  {
    id: '03',
    titleKey: 'architecture.kernel.ring.03',
    detailKey: 'architecture.kernel.detail.03'
  },
  {
    id: '04',
    titleKey: 'architecture.kernel.ring.04',
    detailKey: 'architecture.kernel.detail.04'
  },
  {
    id: '05',
    titleKey: 'architecture.kernel.ring.05',
    detailKey: 'architecture.kernel.detail.05'
  },
  {
    id: '06',
    titleKey: 'architecture.kernel.ring.06',
    detailKey: 'architecture.kernel.detail.06'
  }
] as const;

/**
 * L1：单 Agent 六环节内核解剖。
 *
 * <p>2.0 正式退出了 1.x 离线录制标本体系：
 * - 存在本人真实运行时，默认绑定最近一次真实运行，点击「打开证据」直接定位对应内核环；
 * - 尚无真实运行时，仅展示六环原理说明并引导前往首页启动首课，不再绑定或回落至离线标本。
 * 本组件只读任务列表与运行深链，绝不创建任务、绝不外呼模型。
 */
export default function AgentKernelLifecycle() {
  const { t } = useI18n();
  const [activeRing, setActiveRing] = useState<string>('01');
  const [taskRows, setTaskRows] = useState<Record<string, unknown>[]>([]);
  useEffect(() => {
    let active = true;
    tasksApi
      .list()
      .then(rows => {
        if (active) setTaskRows(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        // 读取失败时降级为纯原理模式；绝不因此创建任务或发起模型外呼。
        if (active) setTaskRows([]);
      });
    return () => {
      active = false;
    };
  }, []);
  const latestRun = useMemo(
    () =>
      taskRows.find(row => {
        const id = String(row?.runId ?? row?.RUN_ID ?? '');
        return id && !id.startsWith('sample_') && !id.startsWith('sample-');
      }) ?? null,
    [taskRows]
  );
  const sourceId = String(latestRun?.runId ?? latestRun?.RUN_ID ?? '');
  const hasRealRun = Boolean(sourceId);
  const active = AGENT_KERNEL_RINGS.find(ring => ring.id === activeRing) ?? AGENT_KERNEL_RINGS[0];
  const evidenceHref = hasRealRun
    ? `/runs/${encodeURIComponent(sourceId)}?kernelRing=${active.id}`
    : '/';

  return (
    <Stack spacing={2} data-testid="agent-kernel-lifecycle">
      <Box>
        <Typography sx={{ fontSize: 17, fontWeight: 600 }}>
          {t('architecture.kernel.title')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.35 }}>
          {t('architecture.kernel.subtitle')}
        </Typography>
      </Box>

      <Alert severity={hasRealRun ? 'success' : 'info'} data-testid="kernel-source-banner">
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Chip
            size="small"
            label={
              hasRealRun
                ? t('architecture.kernel.latestRun')
                : t('architecture.kernel.principleOnly')
            }
          />
          {hasRealRun ? (
            <Typography variant="caption" sx={{ fontFamily: googleTokens.mono }}>
              {sourceId}
            </Typography>
          ) : (
            <Typography variant="caption" color="text.secondary">
              {t('architecture.kernel.noRun')}
            </Typography>
          )}
        </Stack>
      </Alert>

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
          gap: 1.25
        }}
      >
        {AGENT_KERNEL_RINGS.map(ring => {
          const selected = ring.id === activeRing;
          return (
            <Box
              key={ring.id}
              component="button"
              type="button"
              data-testid={`kernel-ring-${ring.id}`}
              data-selected={selected ? 'true' : 'false'}
              onClick={() => setActiveRing(ring.id)}
              sx={{
                textAlign: 'left',
                p: 1.5,
                borderRadius: 3,
                border: `1px solid ${selected ? 'var(--wb-info-fg)' : googleTokens.outline}`,
                bgcolor: selected ? 'var(--wb-primary-softer)' : 'var(--wb-surface)',
                color: 'inherit',
                cursor: 'pointer'
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Box
                  sx={{
                    width: 30,
                    height: 30,
                    borderRadius: '50%',
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: 'var(--wb-canvas)',
                    fontFamily: googleTokens.mono,
                    fontSize: 12,
                    fontWeight: 700
                  }}
                >
                  {ring.id}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                    {t(ring.titleKey)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t(ring.detailKey)}
                  </Typography>
                </Box>
              </Stack>
            </Box>
          );
        })}
      </Box>

      <Box
        data-testid="kernel-ring-detail"
        sx={{
          p: 1.75,
          borderRadius: 3,
          border: `1px solid ${googleTokens.outline}`,
          bgcolor: 'var(--wb-surface-subtle)'
        }}
      >
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ alignItems: { sm: 'center' } }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 600 }}>
              {(() => {
                const label = t(active.titleKey);
                const stripped = label.startsWith(`${active.id} `)
                  ? label.slice(active.id.length + 1)
                  : label;
                return `${active.id} · ${stripped}`;
              })()}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t(active.detailKey)} ·{' '}
              {hasRealRun
                ? t('architecture.kernel.openEvidence')
                : t('architecture.kernel.startFirstLesson')}
            </Typography>
          </Box>
          <Button
            component={RouterLink}
            to={evidenceHref}
            size="small"
            variant="outlined"
            endIcon={<ArrowForwardRounded />}
            data-testid="kernel-open-evidence"
          >
            {hasRealRun
              ? t('architecture.kernel.openEvidence')
              : t('architecture.kernel.startFirstLesson')}
          </Button>
        </Stack>
      </Box>
    </Stack>
  );
}
