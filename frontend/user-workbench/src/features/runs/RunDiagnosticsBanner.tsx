import { Alert, Button, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { useRunDiagnostics } from '../../hooks/useEvaluations';
import { useI18n } from '../../i18n/I18nProvider';

interface BannerBlocking {
  code?: string | null;
  nodeId?: string | null;
  message?: string | null;
}

interface BannerView {
  runStatus?: string | null;
  reason?: string | null;
}

/** 诊断接口返回里横幅关心的字段；其余结构化细节留给排查抽屉。 */
interface DiagnosticsStep {
  status?: string | null;
  actionLabel?: string | null;
  targetRoute?: string | null;
}

interface DiagnosticsView {
  healthLevel?: string | null;
  primaryIssue?: string | null;
  troubleshootingSteps?: DiagnosticsStep[] | null;
}

export interface RunDiagnosticsBannerProps {
  runId: string;
  view: BannerView | null;
  /** 已按交付语义过滤后的阻塞项（与画布下方告警同源）。 */
  blocking: BannerBlocking[];
  /** 工作区是否已交付；已交付时不得把历史 `view.reason` 当成当前故障。 */
  workspaceDelivered: boolean;
  /** 是否处于异常/阻塞态。 */
  isAbnormal: boolean;
  /** 仅管理员会话可调用 `/api/monitoring/runs/{id}/diagnostics`。 */
  canUseDiagnostics: boolean;
  onOpenDrawer: () => void;
  onSelectNode: (nodeId: string) => void;
}

/**
 * 运行顶部的失败/阻塞原因横幅。
 *
 * <p>严格按服务端权限分流：
 * - 管理员会话才请求诊断接口，拿到 `primaryIssue` 后展示一句话定位与首个可执行步骤；
 * - 普通用户**绝不**发诊断请求，只消费已授权的 `view.reason` 与过滤后的 `blocking`；
 * - 诊断请求失败（403/404/网络异常）时静默降级到普通用户分支，不抛未捕获错误；
 * - `workspaceDelivered === true` 时整条横幅不渲染，避免把历史原因误报为当前故障。
 */
export default function RunDiagnosticsBanner({
  runId,
  view,
  blocking,
  workspaceDelivered,
  isAbnormal,
  canUseDiagnostics,
  onOpenDrawer,
  onSelectNode
}: RunDiagnosticsBannerProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const enabled = canUseDiagnostics && isAbnormal && !workspaceDelivered;
  const diagnostics = useRunDiagnostics(runId, enabled);

  if (workspaceDelivered || !isAbnormal) return null;

  // 刷新或权限变更报错时即使 React Query 留有旧缓存，也必须立即降级到普通原因横幅。
  const data =
    enabled && !diagnostics.isError
      ? ((diagnostics.data as DiagnosticsView | null | undefined) ?? null)
      : null;
  if (data?.primaryIssue?.trim()) {
    const steps = data.troubleshootingSteps ?? [];
    const step =
      steps.find(item => item.status === 'ISSUE_FOUND') ??
      steps.find(item => item.status === 'CHECK_RECOMMENDED') ??
      null;
    const stepRoute = step?.targetRoute ?? null;
    return (
      <Alert
        severity={data.healthLevel === 'CRITICAL' ? 'error' : 'warning'}
        data-testid="run-diagnostics-banner"
        sx={{ borderRadius: 0, flexShrink: 0 }}
        action={
          <Button
            size="small"
            color="inherit"
            data-testid="banner-open-drawer"
            onClick={onOpenDrawer}
          >
            {t('run.diagnosticsBanner.openDrawer')}
          </Button>
        }
      >
        <Stack spacing={0.5}>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>
            {data.primaryIssue}
          </Typography>
          {step?.actionLabel && stepRoute && (
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              data-testid="banner-step-action"
              onClick={() => navigate(stepRoute)}
              sx={{ alignSelf: 'flex-start', py: 0 }}
            >
              {step.actionLabel}
            </Button>
          )}
        </Stack>
      </Alert>
    );
  }

  // 普通用户分支，或管理员会话诊断请求失败/归属校验失败时的降级分支。
  const reason = view?.reason ?? null;
  const firstBlocking = blocking[0] ?? null;
  if (!reason && !firstBlocking) return null;

  const locateNodeId = firstBlocking?.nodeId ?? null;
  return (
    <Alert
      severity="warning"
      data-testid="run-diagnostics-banner"
      sx={{ borderRadius: 0, flexShrink: 0 }}
      action={
        locateNodeId ? (
          <Button
            size="small"
            color="inherit"
            data-testid="banner-locate"
            onClick={() => onSelectNode(locateNodeId)}
          >
            {t('run.diagnosticsBanner.locate')}
          </Button>
        ) : undefined
      }
    >
      <Typography variant="body2" sx={{ fontWeight: 500 }}>
        {reason || firstBlocking?.message || firstBlocking?.code}
      </Typography>
      {reason && firstBlocking?.message && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {firstBlocking.message}
        </Typography>
      )}
    </Alert>
  );
}
