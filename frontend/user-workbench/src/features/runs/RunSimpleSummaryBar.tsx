import { Box, Button, Chip, LinearProgress, Stack, Typography } from '@mui/material';
import TaskAltRounded from '@mui/icons-material/TaskAltRounded';
import { useI18n } from '../../i18n/I18nProvider';

interface SummaryNode {
  id: string;
  label?: string | null;
  status?: string | null;
}

interface SummaryFocusItem {
  nodeId: string;
  nodeLabel?: string | null;
  activityKind?: string | null;
  activityLabel?: string | null;
}

interface SummaryView {
  nodes?: SummaryNode[] | null;
  focus?: { active?: SummaryFocusItem[] | null } | null;
}

export interface RunSimpleSummaryBarProps {
  view: SummaryView | null;
  /** 未交付的阻塞/异常条目数量；>0 时提示「待处理」。 */
  blockingCount?: number;
  onSelectNode: (nodeId: string) => void;
  onOpenOutput: () => void;
}

const DONE_STATUSES = new Set(['COMPLETED', 'SKIPPED', 'REUSED']);

function chipColor(status?: string | null) {
  if (status && DONE_STATUSES.has(status)) return 'success' as const;
  if (status === 'RUNNING') return 'info' as const;
  if (status === 'FAILED') return 'error' as const;
  if (status === 'BLOCKED' || status === 'LIMITED' || status === 'INTERRUPTED') {
    return 'warning' as const;
  }
  return 'default' as const;
}

/**
 * L1「简洁使用」首屏摘要条。
 *
 * <p>不读 DAG 图也能看清：线性步骤进度、当前活跃行动、待处理提醒、以及一键直达交付。
 * 步骤胶囊本身就是最近一层的导航入口，单击即定位到对应节点。
 */
export default function RunSimpleSummaryBar({
  view,
  blockingCount = 0,
  onSelectNode,
  onOpenOutput
}: RunSimpleSummaryBarProps) {
  const { t } = useI18n();
  const nodes = view?.nodes ?? [];
  const total = nodes.length;
  const done = nodes.filter(node => node.status && DONE_STATUSES.has(node.status)).length;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const active = view?.focus?.active?.[0] ?? null;
  const currentLabel = active
    ? [active.nodeLabel || t('run.node'), active.activityLabel || active.activityKind]
        .filter(Boolean)
        .join(' · ')
    : t('run.simpleSummary.noActive');

  return (
    <Box
      data-testid="run-simple-summary"
      sx={{
        flexShrink: 0,
        px: { xs: 1.5, sm: 2 },
        py: 1.1,
        bgcolor: 'background.paper',
        borderBottom: '1px solid',
        borderColor: 'divider'
      }}
    >
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={{ xs: 1, md: 2 }}
        sx={{ alignItems: { md: 'center' } }}
      >
        <Box sx={{ minWidth: { md: 186 } }}>
          <Typography variant="caption" color="text.secondary">
            {t('run.simpleSummary.progress', { done, total })}
          </Typography>
          <LinearProgress
            variant="determinate"
            value={percent}
            sx={{ mt: 0.5, height: 5, borderRadius: 3 }}
            aria-label={t('run.simpleSummary.progress', { done, total })}
          />
        </Box>

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="caption" sx={{ display: 'block' }} noWrap title={currentLabel}>
            {t('run.simpleSummary.current', { label: currentLabel })}
          </Typography>
          {total > 0 && (
            <Stack
              direction="row"
              spacing={0.5}
              sx={{ mt: 0.5, overflowX: 'auto', pb: 0.25, '&::-webkit-scrollbar': { height: 6 } }}
            >
              {nodes.map((node, index) => (
                <Chip
                  key={node.id}
                  size="small"
                  clickable
                  color={chipColor(node.status)}
                  variant={node.id === active?.nodeId ? 'filled' : 'outlined'}
                  onClick={() => onSelectNode(node.id)}
                  label={`${index + 1}. ${node.label || node.id}`}
                  sx={{ flexShrink: 0, maxWidth: 220 }}
                />
              ))}
            </Stack>
          )}
        </Box>

        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexShrink: 0 }}>
          {blockingCount > 0 && (
            <Chip
              size="small"
              color="warning"
              label={t('run.simpleSummary.pending', { count: blockingCount })}
            />
          )}
          <Button
            size="small"
            variant="contained"
            startIcon={<TaskAltRounded fontSize="small" />}
            onClick={onOpenOutput}
            sx={{ whiteSpace: 'nowrap' }}
          >
            {t('run.simpleSummary.openOutput')}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}
