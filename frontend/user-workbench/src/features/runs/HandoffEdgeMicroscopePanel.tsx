import { useMemo } from 'react';
import { Alert, Box, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '../../i18n/I18nProvider';
import { runsApi } from '../../api/runs';
import type { HandoffEdgeOccurrence } from '../../types/studio';
import HandoffEdgeColumnCard from './HandoffEdgeColumnCard';
import { occurrenceKey } from './handoffView';

type Props = {
  runId: string;
  fromNodeId: string | null;
  toNodeId: string | null;
  fromLabel: string;
  toLabel: string;
  receiverKind?: string | null;
  receiverId?: string | null;
};

/**
 * P5 浜ゆ帴瀵硅薄姝ｆ枃锛氱洿鎺ュ鐢ㄦ娊灞夊悓缁勭紦瀛樻煡璇紝缁戝畾鎵€鐐硅竟涓庢帴鏀惰€咃紝缁濅笉璇诲彇褰撳墠鏃犲叧鑺傜偣鐨?inbound銆? *
 * <p>鏌ヨ閿笌 {@code HandoffEdgeDrawer} 瀹屽叏涓€鑷达紝鍛戒腑鍚屼竴 React Query 缂撳瓨锛涜疆娆＄己澶辨椂鍙栨湇鍔＄ latest锛? * 涓嶇寽娴嬫帴鏀惰€呫€? */
export default function HandoffEdgeMicroscopePanel({
  runId,
  fromNodeId,
  toNodeId,
  fromLabel,
  toLabel,
  receiverKind = null,
  receiverId = null
}: Props) {
  const { t } = useI18n();
  const occurrencesQuery = useQuery({
    queryKey: ['handoff-edges', runId, fromNodeId, toNodeId],
    queryFn: () => runsApi.handoffEdges(runId, fromNodeId as string, toNodeId as string),
    enabled: Boolean(runId && fromNodeId && toNodeId)
  });
  const occurrences = useMemo<HandoffEdgeOccurrence[]>(
    () => occurrencesQuery.data?.occurrences ?? [],
    [occurrencesQuery.data]
  );
  const wantedKey = receiverKind && receiverId ? `${receiverKind}:${receiverId}` : '';
  const selected =
    occurrences.find(item => occurrenceKey(item) === wantedKey) ??
    (!wantedKey ? (occurrencesQuery.data?.latest ?? occurrences[0] ?? null) : null);

  const detailQuery = useQuery({
    queryKey: [
      'handoff-edge-detail',
      runId,
      fromNodeId,
      toNodeId,
      selected?.receiverKind ?? '',
      selected?.receiverId ?? ''
    ],
    queryFn: () =>
      runsApi.handoffEdgeDetail(
        runId,
        fromNodeId as string,
        toNodeId as string,
        selected?.receiverKind === 'SYSTEM_CHECK' ? 'SYSTEM_CHECK' : 'AGENT',
        selected?.receiverId as string
      ),
    enabled: Boolean(runId && fromNodeId && toNodeId && selected)
  });
  const detail = detailQuery.data ?? null;

  return (
    <Stack spacing={1.5} data-testid="microscope-handoff-edge">
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {fromLabel || fromNodeId || t('microPrimitive.notRecorded')} →{' '}
        {toLabel || toNodeId || t('microPrimitive.notRecorded')}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
        {fromNodeId ?? t('microPrimitive.notRecorded')} →{' '}
        {toNodeId ?? t('microPrimitive.notRecorded')}
      </Typography>

      {occurrencesQuery.error && <Alert severity="error">{occurrencesQuery.error.message}</Alert>}
      {occurrencesQuery.isLoading && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <CircularProgress size={16} />
          <Typography variant="body2" color="text.secondary">
            {t('handoff.loading')}
          </Typography>
        </Stack>
      )}
      {!occurrencesQuery.isLoading && occurrences.length === 0 && (
        <Alert severity="info">{t('handoff.noOccurrences')}</Alert>
      )}
      {wantedKey && !selected && occurrences.length > 0 && (
        <Alert severity="warning" data-testid="microscope-handoff-edge-missing">
          {t('handoff.noOccurrences')}
        </Alert>
      )}

      {selected && (
        <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Chip
            size="small"
            label={t('handoff.receiverChip', { kind: String(selected.receiverKind) })}
          />
          {selected.acceptedAt && (
            <Chip size="small" label={t('handoff.acceptedAt', { at: selected.acceptedAt })} />
          )}
        </Stack>
      )}

      {detailQuery.error && <Alert severity="error">{detailQuery.error.message}</Alert>}

      {detail && (
        <>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
              gap: 1.25
            }}
          >
            <HandoffEdgeColumnCard
              title={t('handoff.column.upstream')}
              subtitle={t('handoff.column.upstreamHint')}
              column={detail.upstream}
              testId="microscope-handoff-column-upstream"
            />
            <HandoffEdgeColumnCard
              title={t('handoff.column.platform')}
              subtitle={t('handoff.column.platformHint')}
              column={detail.platform}
              testId="microscope-handoff-column-platform"
            />
            <HandoffEdgeColumnCard
              title={t('handoff.column.receiver')}
              subtitle={t('handoff.column.receiverHint')}
              column={detail.receiver}
              testId="microscope-handoff-column-receiver"
            />
          </Box>
          {(detail.notes ?? []).length > 0 && (
            <Box data-testid="microscope-handoff-notes">
              {detail.notes.map(note => (
                <Typography key={note} variant="caption" color="text.secondary">
                  {note}
                </Typography>
              ))}
            </Box>
          )}
        </>
      )}
    </Stack>
  );
}
