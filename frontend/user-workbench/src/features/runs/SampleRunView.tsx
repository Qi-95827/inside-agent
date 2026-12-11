import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Chip, Stack, Typography } from '@mui/material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { samplesApi } from '../../api/samples';
import DynamicIslandHeader, { type IslandTab } from '../../layout/DynamicIslandHeader';
import { useI18n } from '../../i18n/I18nProvider';

interface Props {
  sampleId: string;
}

interface SampleNode {
  nodeId: string;
  role: string;
  title: string;
  objective?: string;
  status?: string;
  attempts?: number;
  modelMode?: string;
}

interface GateItem {
  gate: string;
  status: string;
  detail?: string;
}

interface GateCheck {
  callId: string;
  toolName: string;
  resultStatus: string;
  actionStarted?: boolean;
  checks?: GateItem[];
}

interface TimelineEvent {
  seq: number;
  atMs: number;
  kind: string;
  label: string;
}

/**
 * `/runs/sample_*` 统一只读视图。
 *
 * <p>标本来自 `GET /api/samples/{id}`：不轮询运行、不建立 SSE、不显示任何写操作（重试/分叉/审批/取消）。
 * 生命周期为 `COMPLETED` 时默认定焦「交付」，其余定焦「空间」，与真实运行的主轴口径一致。
 */
export default function SampleRunView({ sampleId }: Props) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<IslandTab>('delivery');
  const [kernelAnchor, setKernelAnchor] = useState('');
  const [kernelRingNotice, setKernelRingNotice] = useState('');
  const focusedSampleRef = useRef('');
  const consumedKernelRingRef = useRef('');
  const rawKernelRing = searchParams.get('kernelRing');
  const requestedKernelRing = /^0[1-6]$/.test(rawKernelRing ?? '') ? rawKernelRing : null;
  const sample = useQuery({
    queryKey: ['samples', sampleId],
    queryFn: () => samplesApi.get(sampleId),
    staleTime: 60_000,
    retry: false
  });

  useEffect(() => {
    // 切换标本时允许重新定焦一次；同标本的 refetch/重渲染绝不夺回用户选择。
    focusedSampleRef.current = '';
    consumedKernelRingRef.current = '';
    setKernelAnchor('');
    setKernelRingNotice('');
  }, [sampleId]);

  // L1 六环深链按 sampleId|kernelRing 单次消费；无参数时保持 M1 生命周期首焦。
  useEffect(() => {
    const loaded = sample.data;
    if (!requestedKernelRing || !loaded || loaded.sampleId !== sampleId) return;
    const key = `${sampleId}|${requestedKernelRing}`;
    if (consumedKernelRingRef.current === key) return;
    consumedKernelRingRef.current = key;
    setKernelRingNotice('');
    const nodes = loaded.plan?.nodes ?? [];
    const checks = loaded.gatewayChecks ?? [];
    const timeline = loaded.timeline ?? [];
    if (requestedKernelRing === '01') {
      if (nodes.length === 0) {
        setKernelRingNotice(t('run.kernelRing.sampleMissing.01'));
      } else {
        setTab('space');
        setKernelAnchor('nodes');
      }
      return;
    }
    if (requestedKernelRing === '05') {
      if (checks.length === 0) {
        setKernelRingNotice(t('run.kernelRing.sampleMissing.05'));
      } else {
        setTab('space');
        setKernelAnchor('gates');
      }
      return;
    }
    if (requestedKernelRing === '06') {
      if (timeline.length === 0) {
        setKernelRingNotice(t('run.kernelRing.sampleMissing.06'));
      } else {
        setTab('timeline');
        setKernelAnchor('timeline');
      }
      return;
    }
    // 02/03/04 在标本契约中没有对应录制字段：明确提示缺失，绝不伪造。
    setKernelRingNotice(t(`run.kernelRing.sampleMissing.${requestedKernelRing}`));
  }, [requestedKernelRing, sample.data, sampleId, t]);

  const sampleStatus = sample.data?.run?.status;
  useEffect(() => {
    // 只处理确属当前 sampleId 的数据，避免切标本时旧缓存把焦点提前占掉。
    if (!sample.data || sample.data.sampleId !== sampleId || !sampleStatus) return;
    if (focusedSampleRef.current === sampleId) return;
    focusedSampleRef.current = sampleId;
    // 六环深链拥有本次首焦；无 kernelRing 时才沿用 M1 生命周期定焦。
    if (requestedKernelRing) return;
    const terminalStatuses = ['COMPLETED', 'FAILED', 'CANCELLED', 'INTERRUPTED', 'LIMITED'];
    setTab(terminalStatuses.includes(sampleStatus) ? 'delivery' : 'space');
  }, [requestedKernelRing, sample.data, sampleId, sampleStatus]);

  if (sample.isError) {
    return (
      <Box sx={{ maxWidth: 960, mx: 'auto', p: 4 }}>
        <Alert severity="warning">{t('run.sampleUnavailable')}</Alert>
      </Box>
    );
  }
  if (!sample.data) {
    return (
      <Box sx={{ maxWidth: 960, mx: 'auto', p: 4 }}>
        <Typography variant="body2" color="text.secondary">
          {t('run.loading')}
        </Typography>
      </Box>
    );
  }

  const data = sample.data;
  const run = data.run ?? {};
  const nodes: SampleNode[] = data.plan?.nodes ?? [];
  const checks: GateCheck[] = data.gatewayChecks ?? [];
  const timeline: TimelineEvent[] = data.timeline ?? [];
  const acceptance: string[] = data.delivery?.acceptance ?? [];
  const files: string[] = data.delivery?.files ?? [];

  return (
    <Box sx={{ minHeight: '100%', overflowY: 'auto' }}>
      <Box sx={{ maxWidth: 980, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 2.5, md: 4 } }}>
        <Stack spacing={1.5}>
          <DynamicIslandHeader
            active={tab}
            onChange={setTab}
            badge={t('island.sampleBadge')}
            primaryAction={{ label: t('run.sampleBack'), onClick: () => navigate('/runs') }}
          />

          <Alert severity="info">{t('run.sampleReadOnly')}</Alert>
          {kernelRingNotice && (
            <Alert severity="info" data-testid="sample-kernel-ring-notice">
              {kernelRingNotice}
            </Alert>
          )}

          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <Typography sx={{ fontSize: 20, fontWeight: 600 }}>
              {data.title || data.sampleId}
            </Typography>
            <Chip
              size="small"
              label={
                data.kind === 'PATH_WHITELIST_BLOCKED'
                  ? t('samples.blockedTag')
                  : t('samples.completedTag')
              }
              sx={{ bgcolor: 'var(--ia-accent-soft)', color: 'var(--ia-accent-main)' }}
            />
            <Typography variant="caption" color="text.secondary">
              {run.status} · {run.modelMode} · {t('samples.readOnly')}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {data.summary}
          </Typography>

          {tab === 'delivery' && (
            <Box className="ia-glass-subtle" sx={{ p: 2, borderRadius: 3 }}>
              <Typography sx={{ fontSize: 15, fontWeight: 600, mb: 1 }}>
                {t('run.sampleDelivery')}
              </Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                {data.delivery?.result || ''}
              </Typography>
              <Stack spacing={0.5} sx={{ mt: 1.5 }}>
                {acceptance.map((item: string) => (
                  <Typography key={item} variant="caption" color="text.secondary">
                    · {item}
                  </Typography>
                ))}
              </Stack>
              <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap' }}>
                {files.map((file: string) => (
                  <Chip key={file} size="small" label={file} />
                ))}
              </Stack>
            </Box>
          )}

          {tab === 'space' && (
            <Stack spacing={1.5}>
              <Typography
                id="sample-nodes"
                data-testid="sample-nodes-section"
                data-highlighted={kernelAnchor === 'nodes' ? 'true' : 'false'}
                sx={{ fontSize: 15, fontWeight: 600 }}
              >
                {t('run.sampleNodes')}
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' },
                  gap: 1.25
                }}
              >
                {nodes.map((node: SampleNode) => (
                  <Box
                    key={node.nodeId}
                    className="ia-glass-subtle"
                    sx={{ p: 1.5, borderRadius: 3 }}
                  >
                    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mb: 0.5 }}>
                      <Chip size="small" label={node.role} sx={{ height: 20 }} />
                      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>{node.title}</Typography>
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {node.objective}
                    </Typography>
                    <Typography
                      variant="caption"
                      sx={{ display: 'block', mt: 0.5, color: 'var(--ia-text-disabled)' }}
                    >
                      {node.status} · {node.attempts ?? 0} attempts · {node.modelMode}
                    </Typography>
                  </Box>
                ))}
              </Box>
              <Typography
                id="sample-gates"
                data-testid="sample-evidence-gates"
                data-highlighted={kernelAnchor === 'gates' ? 'true' : 'false'}
                sx={{ fontSize: 15, fontWeight: 600, mt: 1 }}
              >
                {t('run.sampleGates')}
              </Typography>
              {checks.map((check: GateCheck) => (
                <Box
                  key={check.callId}
                  className="ia-glass-subtle"
                  sx={{ p: 1.5, borderRadius: 3 }}
                >
                  <Stack
                    direction="row"
                    spacing={0.75}
                    sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>
                      {check.toolName}
                    </Typography>
                    <Chip size="small" label={check.resultStatus} sx={{ height: 20 }} />
                    <Typography variant="caption" color="text.secondary">
                      actionStarted={String(Boolean(check.actionStarted))}
                    </Typography>
                  </Stack>
                  <Stack spacing={0.4} sx={{ mt: 1 }}>
                    {(check.checks ?? []).map((item: GateItem) => (
                      <Typography
                        key={`${check.callId}-${item.gate}`}
                        variant="caption"
                        color="text.secondary"
                      >
                        {item.gate} · {item.status} — {item.detail}
                      </Typography>
                    ))}
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}

          {tab === 'timeline' && (
            <Box
              id="sample-timeline"
              data-testid="sample-evidence-timeline"
              data-highlighted={kernelAnchor === 'timeline' ? 'true' : 'false'}
              className="ia-glass-subtle"
              sx={{ p: 2, borderRadius: 3 }}
            >
              <Typography sx={{ fontSize: 15, fontWeight: 600, mb: 1 }}>
                {t('island.timeline')}
              </Typography>
              <Stack spacing={0.6}>
                {timeline.map((event: TimelineEvent) => (
                  <Stack key={event.seq} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Typography
                      variant="caption"
                      sx={{ width: 64, color: 'var(--ia-text-disabled)' }}
                    >
                      +{event.atMs}ms
                    </Typography>
                    <Typography variant="caption" sx={{ color: 'var(--ia-text-secondary)' }}>
                      {event.kind}
                    </Typography>
                    <Typography variant="caption">{event.label}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      </Box>
    </Box>
  );
}
