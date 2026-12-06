import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  LinearProgress,
  MenuItem,
  Slider,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { runsApi } from '../../api/runs';
import { tasksApi } from '../../api/tasks';
import { useI18n } from '../../i18n/I18nProvider';
import { googleTokens } from '../../theme/googleTheme';

/** 模块 id → 展示名；与后端 ArchitectureXrayService 的模块列表一一对应。 */
const MODULE_LABEL = {
  'run-lifecycle': 'xray.module.runLifecycle',
  'agent-assembly': 'xray.module.agentAssembly',
  'tool-gateway': 'xray.module.toolGateway',
  'handoff-envelope': 'xray.module.handoff',
  'model-byok': 'xray.module.model',
  'delivery-monitoring': 'xray.module.observability'
};

/** 模块 id → 运行详情里对应的玻璃盒 Tab；点击模块锚点时按模块精准落点。 */
const MODULE_TAB = {
  'run-lifecycle': 'result',
  'agent-assembly': 'assembly',
  'tool-gateway': 'gateway',
  'handoff-envelope': 'handoff',
  'model-byok': 'llm',
  'delivery-monitoring': 'result'
};

function ModuleCard({ module, t, onOpen }) {
  const active = module.status === 'ACTIVE';
  return (
    <Box
      data-testid={`xray-module-${module.id}`}
      data-status={module.status}
      sx={{
        border: '1px solid',
        borderColor: active ? googleTokens.primary : 'divider',
        borderLeft: `4px solid ${active ? googleTokens.primary : 'var(--wb-outline-strong)'}`,
        borderRadius: 2,
        p: 1.25,
        bgcolor: active ? 'var(--wb-primary-tint)' : 'var(--wb-surface)',
        flex: '1 1 240px',
        minWidth: 240
      }}
    >
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
        <Typography variant="subtitle2">{t(MODULE_LABEL[module.id] ?? module.id)}</Typography>
        <Chip
          size="small"
          color={active ? 'primary' : 'default'}
          label={active ? t('xray.active') : t('xray.idle')}
        />
      </Stack>
      <Typography variant="caption" color="text.secondary" data-testid="xray-calls">
        {t('xray.calls', { count: module.callCount })} ·{' '}
        {t('xray.duration', { ms: module.durationMs })}
      </Typography>
      {module.compactionSavedPercent != null && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {t('xray.compaction', { percent: module.compactionSavedPercent })}
        </Typography>
      )}
      {module.id === 'tool-gateway' && (
        <Typography
          variant="caption"
          color={module.gateBlocks > 0 ? 'error' : 'text.secondary'}
          sx={{ display: 'block' }}
          data-testid="xray-blocks"
        >
          {t('xray.blocks', { count: module.gateBlocks })}
        </Typography>
      )}
      {active && module.anchorNodes?.length > 0 && (
        <Box
          component="button"
          type="button"
          data-testid={`xray-anchor-${module.id}`}
          onClick={() => onOpen(module.anchorNodes[0], module.id, `xray-anchor-${module.id}`)}
          sx={{
            display: 'block',
            mt: 0.5,
            p: 0,
            border: 0,
            background: 'none',
            color: 'primary.main',
            fontSize: '0.75rem',
            fontFamily: 'inherit',
            cursor: 'pointer',
            textAlign: 'left'
          }}
        >
          {t('xray.jump', { node: module.anchorNodes[0].slice(0, 8) })}
        </Box>
      )}
    </Box>
  );
}

/**
 * 实时架构 X 光：按一次真实运行的实际轨迹点亮模块。
 *
 * <p>面板不模拟、不预判：模块指标全部来自后端对已落库记录的统计；没被走到的模块显示为空闲。
 * 底部步进回放只裁剪「已发生的步骤」，不会改变模块的累计指标口径。
 */
export default function ArchitectureXrayPanel({
  initialRunId = '',
  initialStep = null,
  initialFocus = '',
  onOpenRun,
  onStateChange
}) {
  const { t } = useI18n();
  const [runId, setRunId] = useState(initialRunId);
  const [loaded, setLoaded] = useState(initialRunId);
  const [step, setStep] = useState(initialStep);
  const [stepReset, setStepReset] = useState(false);
  const restoredFocusKeyRef = useRef('');

  // 浏览器后退/前进只改变 URL：已加载运行与步数必须跟随 URL 恢复，不能停留在旧内存状态。
  useEffect(() => {
    setRunId(initialRunId);
    setLoaded(initialRunId);
  }, [initialRunId]);
  useEffect(() => {
    setStep(initialStep);
  }, [initialStep]);

  const xray = useQuery({
    queryKey: ['architecture-xray', loaded],
    queryFn: () => runsApi.architectureXray(loaded),
    enabled: Boolean(loaded)
  });

  // 最近运行：直接复用既有任务列表里的 runId，让 X 光模式开箱即用；手输仍是主路径。
  const recent = useQuery({ queryKey: ['xray-recent-runs'], queryFn: () => tasksApi.list() });
  const recentRuns = useMemo(
    () =>
      (recent.data ?? [])
        .filter(task => task.runId)
        .slice(0, 12)
        .map(task => ({ runId: task.runId, label: `${task.goal ?? task.runId}`.slice(0, 48) })),
    [recent.data]
  );

  const data = xray.data;
  const steps = useMemo(() => data?.steps ?? [], [data]);

  // 深链步号可能因证据更新而失效：安全回退到最新步骤并给出提示，绝不越界渲染空回放。
  useEffect(() => {
    if (!data || step == null) return;
    if (step > steps.length) {
      setStep(null);
      setStepReset(true);
      onStateChange?.({ runId: loaded, step: null, focus: 'xray-step-slider' });
    }
  }, [data, step, steps.length, loaded, onStateChange]);

  const current = step == null ? steps.length : step;
  const visible = steps.slice(0, current);

  const touched = useMemo(() => {
    const set = new Set(visible.map(item => item.moduleId));
    return set;
  }, [visible]);

  const latestStep = visible[visible.length - 1] ?? null;

  // 异步回焦：后退回到 X 光时轨迹请求可能尚未落地，待目标控件真实挂载后再一次性还焦，
  // 绝不因首帧节点尚未出现而丢焦点，也不在后续交互中反复抢焦。
  useEffect(() => {
    if (!initialFocus || !/^xray-[A-Za-z0-9_-]+$/.test(initialFocus)) return;
    const focusKey = `${loaded}|${initialStep ?? ''}|${initialFocus}`;
    if (restoredFocusKeyRef.current === focusKey) return;
    const target = document.querySelector(`[data-testid="${initialFocus}"]`);
    if (target && typeof target.focus === 'function') {
      restoredFocusKeyRef.current = focusKey;
      target.focus();
    }
  }, [initialFocus, initialStep, loaded, data, steps.length]);

  const open = (nodeId, moduleId, triggerFocus = 'xray-open-step') => {
    if (!nodeId) return;
    onStateChange?.({ runId: loaded, step: current, focus: triggerFocus });
    onOpenRun?.(loaded, nodeId, MODULE_TAB[moduleId] ?? 'result', moduleId);
  };

  return (
    <Box data-testid="architecture-xray">
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1.5, flexWrap: 'wrap' }}>
        <TextField
          size="small"
          label={t('xray.runId')}
          value={runId}
          onChange={event => setRunId(event.target.value)}
          sx={{ minWidth: 320 }}
          data-testid="xray-run-input"
        />
        <Button
          variant="contained"
          size="small"
          data-testid="xray-load"
          onClick={() => {
            const next = runId.trim();
            setLoaded(next);
            setStep(null);
            setStepReset(false);
            onStateChange?.({ runId: next, step: null, focus: 'xray-load' });
          }}
          disabled={!runId.trim()}
        >
          {t('xray.load')}
        </Button>
        {recentRuns.length > 0 && (
          <TextField
            select
            size="small"
            label={t('xray.recentRuns')}
            value=""
            onChange={event => {
              const picked = event.target.value;
              setRunId(picked);
              setLoaded(picked);
              setStep(null);
              setStepReset(false);
              onStateChange?.({ runId: picked, step: null, focus: 'xray-recent-runs' });
            }}
            sx={{ minWidth: 240 }}
            data-testid="xray-recent-runs"
          >
            {recentRuns.map(item => (
              <MenuItem key={item.runId} value={item.runId}>
                {item.label}
              </MenuItem>
            ))}
          </TextField>
        )}
        {data && (
          <Chip
            size="small"
            label={t('xray.summary', {
              active: data.summary.activeModules,
              modules: data.modules.length
            })}
          />
        )}
      </Stack>

      {xray.error && <Alert severity="error">{xray.error.message}</Alert>}
      {xray.isLoading && <LinearProgress />}

      {data && (
        <>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            {data.modules.map(module => {
              const dimmed = step != null && !touched.has(module.id) && module.status === 'ACTIVE';
              return (
                <Box key={module.id} sx={{ opacity: dimmed ? 0.45 : 1, flex: '1 1 240px' }}>
                  <ModuleCard module={module} t={t} onOpen={open} />
                </Box>
              );
            })}
          </Stack>

          {steps.length > 0 && (
            <Box sx={{ mt: 2 }} data-testid="xray-replay">
              {stepReset && (
                <Alert severity="info" sx={{ mb: 1 }} data-testid="xray-step-reset">
                  {t('xray.stepReset')}
                </Alert>
              )}
              <Typography variant="caption" color="text.secondary">
                {t('xray.step', { index: current, total: steps.length })}
                {latestStep ? ` · ${latestStep.kind} · ${latestStep.label ?? ''}` : ''}
              </Typography>
              <Slider
                size="small"
                min={0}
                max={steps.length}
                value={current}
                onChange={(_, value) => {
                  setStep(value);
                  setStepReset(false);
                  // 每一步都写回当前历史项：后退回来仍停在第 N 步。
                  onStateChange?.({ runId: loaded, step: value, focus: 'xray-step-slider' });
                }}
                data-testid="xray-step-slider"
              />
              {latestStep?.nodeId && (
                <Button
                  size="small"
                  onClick={() => open(latestStep.nodeId, latestStep.moduleId)}
                  data-testid="xray-open-step"
                >
                  {t('xray.openStep')}
                </Button>
              )}
            </Box>
          )}

          {(data.limitations ?? []).map(item => (
            <Typography
              key={item}
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.5 }}
            >
              · {item}
            </Typography>
          ))}
        </>
      )}
    </Box>
  );
}
