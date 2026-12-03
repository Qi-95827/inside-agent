import { useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Chip,
  CircularProgress,
  Stack,
  Typography
} from '@mui/material';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import RouteOutlined from '@mui/icons-material/RouteOutlined';
import { useQuery } from '@tanstack/react-query';
import { tasksApi } from '../../api/tasks';
import { useI18n } from '../../i18n/I18nProvider';
import { dateTime, parseJson } from '../../utils/format';
import { googleTokens } from '../../theme/googleTheme';

/** 后端 `EntryRouteService.find` 返回的行投影（全部为大写列名风格）。 */
export interface TaskEntryRouteView {
  TASK_ID: string;
  RULE_CODE?: string | null;
  REQUESTED_KIND?: string | null;
  ROUTED_KIND?: string | null;
  TEMPLATE_ID?: string | null;
  TEMPLATE_VERSION?: number | null;
  EXPLANATION_JSON?: string | null;
  DECISION_SHA256?: string | null;
  CREATED_AT?: string | null;
}

export interface TaskEntryRouteCardProps {
  taskId?: string | null;
}

/** 路由解释 JSON 中界面会用到的两个数组；解析失败或结构不符时按空数组处理。 */
function parseExplanation(raw?: string | null): { reasons: string[]; warnings: string[] } {
  const parsed = parseJson(raw ?? null, null) as
    { reasons?: unknown; warnings?: unknown } | null | undefined;
  const toStringList = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return {
    reasons: toStringList(parsed?.reasons),
    warnings: toStringList(parsed?.warnings)
  };
}

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
      <Typography variant="caption" sx={{ color: 'text.secondary', minWidth: 72 }}>
        {label}
      </Typography>
      <Typography variant="caption" sx={{ fontFamily: googleTokens.mono, wordBreak: 'break-all' }}>
        {children}
      </Typography>
    </Stack>
  );
}

/**
 * 任务入口路由决策回看卡片。
 *
 * <p>默认折叠；只有用户展开时才按需请求 `GET /api/tasks/{taskId}/entry-route`，
 * 不把低频的工程信息塞进运行页首屏。早期任务无记录时显式说明，而不是渲染空状态。
 */
export default function TaskEntryRouteCard({ taskId }: TaskEntryRouteCardProps) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const enabled = expanded && Boolean(taskId);

  const routeQuery = useQuery({
    queryKey: ['task-entry-route', taskId],
    queryFn: () => tasksApi.entryRoute(taskId as string) as Promise<TaskEntryRouteView | null>,
    enabled,
    retry: false
  });

  const route = routeQuery.data ?? null;
  const explanation = parseExplanation(route?.EXPLANATION_JSON);
  const template = route?.TEMPLATE_ID
    ? `${route.TEMPLATE_ID}${route.TEMPLATE_VERSION ? ` · v${route.TEMPLATE_VERSION}` : ''}`
    : t('run.entryRoute.noTemplate');

  return (
    <Accordion
      expanded={expanded}
      onChange={(_, next) => setExpanded(next)}
      disableGutters
      sx={{
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '10px',
        boxShadow: 'none',
        bgcolor: 'background.paper',
        '&:before': { display: 'none' }
      }}
    >
      <AccordionSummary
        expandIcon={<ExpandMoreRounded fontSize="small" />}
        aria-label={t('run.entryRoute.title')}
        sx={{ minHeight: 44, '& .MuiAccordionSummary-content': { my: 0.75 } }}
      >
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0 }}>
          <RouteOutlined sx={{ fontSize: 17, color: 'text.secondary' }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>
              {t('run.entryRoute.title')}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
              {t('run.entryRoute.subtitle')}
            </Typography>
          </Box>
        </Stack>
      </AccordionSummary>

      <AccordionDetails sx={{ pt: 0 }}>
        {routeQuery.isLoading && (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', py: 1 }}>
            <CircularProgress size={14} />
            <Typography variant="caption" color="text.secondary">
              {t('run.entryRoute.loading')}
            </Typography>
          </Stack>
        )}

        {routeQuery.isError && (
          <Alert severity="error">
            {t('run.entryRoute.loadError')}：{(routeQuery.error as Error).message}
          </Alert>
        )}

        {!routeQuery.isLoading && !routeQuery.isError && route === null && (
          <Typography variant="caption" color="text.secondary">
            {t('run.entryRoute.early')}
          </Typography>
        )}

        {route && (
          <Stack spacing={1}>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Chip
                size="small"
                variant="outlined"
                label={`${route.REQUESTED_KIND ?? '—'} → ${route.ROUTED_KIND ?? '—'}`}
              />
              <Chip size="small" label={route.RULE_CODE ?? '—'} />
            </Stack>

            <Box>
              <MetaRow label={t('run.entryRoute.template')}>{template}</MetaRow>
              <MetaRow label={t('run.entryRoute.createdAt')}>
                {route.CREATED_AT ? dateTime(route.CREATED_AT, locale) : '—'}
              </MetaRow>
              {route.DECISION_SHA256 && (
                <MetaRow label={t('run.entryRoute.digest')}>
                  {route.DECISION_SHA256.slice(0, 16)}
                </MetaRow>
              )}
            </Box>

            {explanation.reasons.length > 0 && (
              <Box>
                <Typography variant="caption" sx={{ fontWeight: 600 }}>
                  {t('run.entryRoute.reasons')}
                </Typography>
                {explanation.reasons.map(reason => (
                  <Typography
                    key={reason}
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block' }}
                  >
                    · {reason}
                  </Typography>
                ))}
              </Box>
            )}

            {explanation.warnings.length > 0 && (
              <Alert severity="warning" sx={{ py: 0.25 }}>
                <Typography variant="caption" sx={{ fontWeight: 600 }}>
                  {t('run.entryRoute.warnings')}
                </Typography>
                {explanation.warnings.map(warning => (
                  <Typography key={warning} variant="caption" sx={{ display: 'block' }}>
                    · {warning}
                  </Typography>
                ))}
              </Alert>
            )}
          </Stack>
        )}
      </AccordionDetails>
    </Accordion>
  );
}
