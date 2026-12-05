import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Drawer,
  IconButton,
  Stack,
  Typography
} from '@mui/material';
import CloseRounded from '@mui/icons-material/CloseRounded';
import { useQuery } from '@tanstack/react-query';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import { runsApi } from '../../api/runs';
import type { HandoffEdgeColumn, HandoffEdgeOccurrence } from '../../types/studio';
import {
  attributionNoticeKey,
  columnLines,
  columnNotes,
  isColumnEmpty,
  isNotApplicable,
  occurrenceKey,
  occurrenceLabel,
  payloadAvailabilityKey
} from './handoffView';

/** 交接透视抽屉的输入。 */
export interface HandoffEdgeDrawerProps {
  open: boolean;
  runId: string;
  fromNodeId: string | null;
  toNodeId: string | null;
  fromLabel: string;
  toLabel: string;
  onClose: () => void;
}

function ColumnCard({
  title,
  subtitle,
  column,
  testId
}: {
  title: string;
  subtitle: string;
  column: HandoffEdgeColumn | null | undefined;
  testId: string;
}) {
  const { t } = useI18n();
  const lines = columnLines(column, t);
  const notes = columnNotes(column);
  return (
    <Box
      data-testid={testId}
      sx={{
        border: `1px solid ${googleTokens.outline}`,
        borderRadius: 3,
        bgcolor: 'var(--wb-surface)',
        p: 1.5,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 1
      }}
    >
      <Box>
        <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{title}</Typography>
        <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary }}>{subtitle}</Typography>
      </Box>
      {isColumnEmpty(column) ? (
        <Typography sx={{ fontSize: 11.5, color: googleTokens.textSecondary }}>
          {t('handoff.column.empty')}
        </Typography>
      ) : (
        <Stack spacing={0.75}>
          {lines.map(line => (
            <Box key={line.key}>
              <Typography
                sx={{ fontSize: 10.5, color: googleTokens.textSecondary, letterSpacing: '0.03em' }}
              >
                {line.label}
              </Typography>
              <Typography
                sx={{
                  fontSize: 12,
                  fontFamily: googleTokens.mono,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  color: line.notApplicable ? googleTokens.textSecondary : googleTokens.text
                }}
              >
                {line.text}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}
      {notes.length > 0 && (
        <Box
          sx={{
            bgcolor: googleTokens.warningBg,
            color: googleTokens.warningFg,
            borderRadius: 2,
            px: 1,
            py: 0.75
          }}
        >
          <Typography sx={{ fontSize: 10.5, fontWeight: 600, mb: 0.25 }}>
            {t('handoff.column.notes')}
          </Typography>
          {notes.map(note => (
            // 服务端备注原样展示：它们是这一列证据的一部分，改写会掩盖真实原因。
            <Typography key={note} sx={{ fontSize: 11.5, lineHeight: 1.5 }}>
              {note}
            </Typography>
          ))}
        </Box>
      )}
    </Box>
  );
}

/**
 * 运行交接透视：三列抽屉。
 *
 * <p>顶部按 `receiverKind + receiverId` 切换轮次（同一个接收方可能有多次尝试）。三列分别是上游真实交付、
 * 平台闸门与权限收窄、下游实际接收与上下文归因。降级状态（已认领未调模型 / 历史缺归因 / 载荷不可用 /
 * 不适用）全部按服务端枚举展示，不补造数值。
 */
export default function HandoffEdgeDrawer({
  open,
  runId,
  fromNodeId,
  toNodeId,
  fromLabel,
  toLabel,
  onClose
}: HandoffEdgeDrawerProps) {
  const { t } = useI18n();
  const [receiverKey, setReceiverKey] = useState('');

  const occurrencesQuery = useQuery({
    queryKey: ['handoff-edges', runId, fromNodeId, toNodeId],
    queryFn: () => runsApi.handoffEdges(runId, fromNodeId as string, toNodeId as string),
    enabled: open && Boolean(runId && fromNodeId && toNodeId)
  });
  const occurrences = useMemo<HandoffEdgeOccurrence[]>(
    () => occurrencesQuery.data?.occurrences ?? [],
    [occurrencesQuery.data]
  );

  useEffect(() => {
    if (!open) {
      setReceiverKey('');
      return;
    }
    if (!occurrences.length) {
      setReceiverKey('');
      return;
    }
    const exists = occurrences.some(item => occurrenceKey(item) === receiverKey);
    if (exists) return;
    setReceiverKey(occurrenceKey(occurrencesQuery.data?.latest ?? occurrences[0]));
  }, [open, occurrences, occurrencesQuery.data, receiverKey]);

  const selected = occurrences.find(item => occurrenceKey(item) === receiverKey) ?? null;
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
    enabled: open && Boolean(selected)
  });
  const detail = detailQuery.data ?? null;

  const attributionKey = attributionNoticeKey(detail?.receiver.values);
  const payloadKey = payloadAvailabilityKey(detail?.receiver.values);
  const modelNotApplicable = isNotApplicable(detail?.receiver.values, 'modelAttribution');

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      data-testid="handoff-drawer"
      slotProps={{
        paper: {
          sx: {
            width: { xs: '100%', md: 1040 },
            maxWidth: '100%',
            backgroundImage: 'none',
            p: 0
          }
        }
      }}
    >
      <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <Box
          sx={{
            px: 2.5,
            py: 1.75,
            borderBottom: `1px solid ${googleTokens.outline}`,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 1.5
          }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 17, fontWeight: 500 }}>{t('handoff.title')}</Typography>
            <Typography
              sx={{
                fontSize: 12,
                color: googleTokens.textSecondary,
                fontFamily: googleTokens.mono
              }}
            >
              {fromLabel || fromNodeId} → {toLabel || toNodeId}
            </Typography>
          </Box>
          <IconButton size="small" onClick={onClose} aria-label={t('handoff.close')}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Box>

        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2.5, py: 2 }}>
          <Stack spacing={1.5}>
            {occurrencesQuery.error && (
              <Alert severity="error">{(occurrencesQuery.error as Error).message}</Alert>
            )}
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

            {occurrences.length > 0 && (
              <Box>
                <Typography
                  sx={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: googleTokens.textSecondary,
                    mb: 0.75
                  }}
                >
                  {t('handoff.turns')}
                </Typography>
                <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  {occurrences.map(occurrence => {
                    const key = occurrenceKey(occurrence);
                    const active = key === receiverKey;
                    return (
                      <Button
                        key={key}
                        size="small"
                        variant={active ? 'contained' : 'outlined'}
                        aria-pressed={active}
                        onClick={() => setReceiverKey(key)}
                        sx={{ fontSize: 11.5 }}
                      >
                        {occurrenceLabel(occurrence, t)}
                      </Button>
                    );
                  })}
                </Stack>
              </Box>
            )}

            {detailQuery.error && (
              <Alert severity="error">{(detailQuery.error as Error).message}</Alert>
            )}

            {detail && (
              <>
                <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Chip
                    size="small"
                    label={t('handoff.receiverChip', {
                      kind: String(detail.occurrence.receiverKind)
                    })}
                  />
                  {detail.occurrence.acceptedAt && (
                    <Chip
                      size="small"
                      label={t('handoff.acceptedAt', { at: detail.occurrence.acceptedAt })}
                    />
                  )}
                  {payloadKey && (
                    <Chip
                      size="small"
                      label={t(payloadKey)}
                      sx={{ bgcolor: googleTokens.neutralBg, color: googleTokens.neutralFg }}
                    />
                  )}
                  {modelNotApplicable && (
                    <Chip
                      size="small"
                      label={t('handoff.modelNotApplicable')}
                      sx={{ bgcolor: googleTokens.infoBg, color: googleTokens.infoFg }}
                    />
                  )}
                </Stack>

                {attributionKey && (
                  <Alert
                    severity={attributionKey.endsWith('LEGACY_ESTIMATE_ONLY') ? 'warning' : 'info'}
                    data-testid="handoff-attribution-notice"
                  >
                    {t(attributionKey)}
                  </Alert>
                )}

                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' },
                    gap: 1.25
                  }}
                >
                  <ColumnCard
                    title={t('handoff.column.upstream')}
                    subtitle={t('handoff.column.upstreamHint')}
                    column={detail.upstream}
                    testId="handoff-column-upstream"
                  />
                  <ColumnCard
                    title={t('handoff.column.platform')}
                    subtitle={t('handoff.column.platformHint')}
                    column={detail.platform}
                    testId="handoff-column-platform"
                  />
                  <ColumnCard
                    title={t('handoff.column.receiver')}
                    subtitle={t('handoff.column.receiverHint')}
                    column={detail.receiver}
                    testId="handoff-column-receiver"
                  />
                </Box>

                {detail.notes.length > 0 && (
                  <Box
                    sx={{
                      border: `1px dashed ${googleTokens.outlineStrong}`,
                      borderRadius: 3,
                      px: 1.5,
                      py: 1
                    }}
                  >
                    <Typography sx={{ fontSize: 11, fontWeight: 600, mb: 0.4 }}>
                      {t('handoff.notes')}
                    </Typography>
                    {detail.notes.map(note => (
                      <Typography
                        key={note}
                        sx={{ fontSize: 11.5, color: googleTokens.textSecondary, lineHeight: 1.5 }}
                      >
                        {note}
                      </Typography>
                    ))}
                  </Box>
                )}

                <Divider />
                <Typography sx={{ fontSize: 11, color: googleTokens.textSecondary }}>
                  {t('handoff.footnote')}
                </Typography>
              </>
            )}
          </Stack>
        </Box>
      </Box>
    </Drawer>
  );
}
