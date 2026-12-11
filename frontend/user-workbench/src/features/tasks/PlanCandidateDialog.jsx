import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  ListSubheader,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import StopCircleOutlined from '@mui/icons-material/StopCircleOutlined';
import { useQuery } from '@tanstack/react-query';
import WorkbenchDialog from '../../components/WorkbenchDialog';
import StatusChip from '../../components/StatusChip';
import RunFlowGraph from '../workflows/RunFlowGraph';
import PlanComposerCanvas from './PlanComposerCanvas';
import { usePlanCandidate } from '../../hooks/usePlanCandidate';
import { agentsApi } from '../../api/agents';
import { parseModelValue, modelSelectionLabel } from '../../api/modelConnections';
import { useModelConnections } from '../../hooks/useModelConnections';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';

const roleLabels = { ANALYZE: '分析', IMPLEMENT: '开发', REVIEW: '审查' };

/** 规划模型选择值 → 显式后端模式；未选连接时只走 0 外呼本地规则。 */
function planSelection(value) {
  const selection = parseModelValue(value);
  return selection.modelConnectionId
    ? { planningModelMode: 'USER', modelConnectionId: selection.modelConnectionId }
    : { planningModelMode: 'LOCAL', modelConnectionId: null };
}

/** 规范化父表单传入的执行模型选择；没有连接时保持空，交由确认前校验拦截。 */
function normalizeRunModel(value) {
  const selection = parseModelValue(value);
  return selection.modelConnectionId ? `user:${selection.modelConnectionId}` : '';
}

function requestId() {
  return (
    globalThis.crypto?.randomUUID?.().replace(/-/g, '') ??
    `req${Date.now()}${Math.random().toString(16).slice(2)}`
  );
}

function graphModel(candidate) {
  const nodes = (candidate?.nodes ?? []).map(node => ({
    id: node.key,
    key: node.key,
    label: node.title,
    status: 'PENDING',
    kind: 'AGENT',
    attemptCount: 0
  }));
  const edges = (candidate?.nodes ?? []).flatMap(node =>
    (node.dependsOn ?? []).map(dependency => ({ fromNodeId: dependency, toNodeId: node.key }))
  );
  return { nodes, edges };
}

function NodeDetail({ node, binding }) {
  const { t, locale } = useI18n();
  if (!node) {
    return (
      <Typography variant="body2" color="text.secondary">
        {t('plan.selectNode')}
      </Typography>
    );
  }
  const values = (list, empty = t('common.none')) =>
    list?.length ? (
      <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        {list.map(value => (
          <Chip size="small" key={value} label={value} />
        ))}
      </Stack>
    ) : (
      <Typography variant="body2" color="text.secondary">
        {empty}
      </Typography>
    );

  return (
    <Stack spacing={1.1}>
      <Stack direction="row" sx={{ gap: 0.75, alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography sx={{ fontSize: 15, fontWeight: 500 }}>{node.title}</Typography>
        <Chip size="small" label={roleLabels[node.role] ?? node.role} />
        <Typography variant="caption" color="text.secondary">
          {t('plan.key', { key: node.key })}
        </Typography>
      </Stack>
      {binding && (
        <Box sx={{ bgcolor: 'var(--wb-canvas)', borderRadius: 2, p: 1.25 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {binding.name || binding.definitionId} v
            {binding.definitionVersion ?? binding.definition_version ?? '—'}
          </Typography>
          <Typography variant="body2">{binding.reason || t('plan.noBindingReason')}</Typography>
          <Typography variant="caption" color="text.secondary">
            {t('plan.bindingLine', {
              model:
                binding.modelStrategy === 'FIXED'
                  ? t('plan.fixedModel', { mode: binding.modelMode })
                  : t('plan.inheritModel'),
              skills:
                (binding.skills || [])
                  .map(item => item.name)
                  .join(locale === 'en-US' ? ', ' : '、') || t('common.none'),
              tools:
                (binding.tools || [])
                  .map(item => item.name)
                  .join(locale === 'en-US' ? ', ' : '、') || t('common.none')
            })}
          </Typography>
        </Box>
      )}
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
        {node.objective}
      </Typography>
      <Box>
        <Typography variant="caption" color="text.secondary">
          {t('plan.dependsOn')}
        </Typography>
        {values(node.dependsOn)}
      </Box>
      <Box>
        <Typography variant="caption" color="text.secondary">
          {t('plan.readFiles')}
        </Typography>
        {values(node.readFiles)}
      </Box>
      <Box>
        <Typography variant="caption" color="text.secondary">
          {t('plan.writeFiles')}
        </Typography>
        {values(node.writeFiles)}
      </Box>
      <Box>
        <Typography variant="caption" color="text.secondary">
          {t('plan.acceptance')}
        </Typography>
        {(node.acceptanceCriteria ?? []).map(item => (
          <Typography variant="body2" key={item}>
            · {item}
          </Typography>
        ))}
      </Box>
    </Stack>
  );
}

const DEFENSE_CODES = [
  { code: 'JSON_FENCE_STRIP', label: 'plan.defense.fence' },
  { code: 'DAG_ACYCLIC_CHECK', label: 'plan.defense.dag' },
  { code: 'WRITESET_DISJOINT_CHECK', label: 'plan.defense.writeset' }
];

const DEFENSE_STATUS_COLOR = {
  PASS: 'success',
  FAIL: 'error',
  NOT_APPLICABLE: 'default',
  NOT_RECORDED: 'default'
};

/**
 * 计划生成三道防线的顶条：三条结论始终可见，逐项证据按需展开。
 *
 * <p>旧候选没有 planDefenseChecks 字段、或服务重启后没有解析细节时按「未记录」降级呈现：
 * 缺失只说明不知道，绝不当作通过。
 */
function PlanDefenseStrip({ checks }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const byCode = useMemo(() => {
    const value = {};
    for (const check of checks ?? []) {
      if (check?.code && !value[check.code]) value[check.code] = check;
    }
    return value;
  }, [checks]);

  return (
    <Box data-testid="plan-defense-strip">
      <Stack direction="row" sx={{ gap: 0.75, alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="caption" color="text.secondary">
          {t('plan.defense.title')}
        </Typography>
        {DEFENSE_CODES.map(item => {
          const status = byCode[item.code]?.status ?? 'NOT_RECORDED';
          return (
            <Chip
              key={item.code}
              size="small"
              variant="outlined"
              color={DEFENSE_STATUS_COLOR[status] ?? 'default'}
              data-testid={`plan-defense-${item.code}`}
              data-status={status}
              label={`${t(item.label)} · ${t(`plan.defense.status.${status}`)}`}
            />
          );
        })}
        <Button
          size="small"
          onClick={() => setExpanded(previous => !previous)}
          data-testid="plan-defense-evidence-toggle"
        >
          {expanded ? t('plan.defense.hideEvidence') : t('plan.defense.showEvidence')}
        </Button>
      </Stack>
      {expanded && (
        <Stack spacing={0.5} sx={{ mt: 0.75 }} data-testid="plan-defense-evidence">
          {DEFENSE_CODES.map(item => {
            const check = byCode[item.code];
            const evidence = check?.evidence ?? [];
            return (
              <Box key={item.code} data-testid={`plan-defense-evidence-${item.code}`}>
                <Typography variant="caption" sx={{ fontWeight: 600 }}>
                  {t(item.label)}
                  {check?.repairAttempts > 0
                    ? ` · ${t('plan.defense.repairAttempts', { count: check.repairAttempts })}`
                    : ''}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {check?.detail || t('plan.defense.legacyDetail')}
                </Typography>
                {evidence.length === 0 ? (
                  <Typography variant="caption" color="text.secondary">
                    {t('plan.defense.evidenceEmpty')}
                  </Typography>
                ) : (
                  evidence.map(line => (
                    <Typography
                      key={`${item.code}-${line}`}
                      variant="caption"
                      sx={{ display: 'block', fontFamily: 'monospace', wordBreak: 'break-all' }}
                    >
                      {line}
                    </Typography>
                  ))
                )}
              </Box>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}

/**
 * 候选计划草稿：只保存候选，不创建任务、运行或写入授权。
 * 「确认并创建运行」会提交候选摘要、输入版本与预算，服务端再次校验。
 */
export default function PlanCandidateDialog({
  open,
  input,
  initialRunModel = '',
  onClose,
  onRun,
  maxCostMicros,
  maxReportedTokens
}) {
  const { t } = useI18n();
  const plan = usePlanCandidate(open);
  const [selected, setSelected] = useState(null);
  const [planView, setPlanView] = useState('graph');
  const [mode, setMode] = useState(input.agentMode || 'BUILTIN');
  const [manualId, setManualId] = useState(input.manualAgentId || null);
  const [candidateIds, setCandidateIds] = useState(input.candidateAgentIds || []);
  const [runModel, setRunModel] = useState(() => normalizeRunModel(initialRunModel));
  // 首次打开候选弹窗始终默认本地规则规划（零外呼），只有用户在弹窗内显式选择付费规划并重新生成才会外呼。
  const [planModel, setPlanModel] = useState('LOCAL');
  const [maxCost, setMaxCost] = useState(maxCostMicros ?? null);
  const [tokenLimit, setTokenLimit] = useState(maxReportedTokens ?? null);
  const [error, setError] = useState('');
  const draftKey = useRef(requestId());
  const inputRef = useRef(input);
  inputRef.current = input;
  const initialRunModelRef = useRef(initialRunModel);
  initialRunModelRef.current = initialRunModel;
  const maxCostMicrosRef = useRef(maxCostMicros);
  maxCostMicrosRef.current = maxCostMicros;
  const maxReportedTokensRef = useRef(maxReportedTokens);
  maxReportedTokensRef.current = maxReportedTokens;
  const agents = useQuery({ queryKey: ['my-agents'], queryFn: agentsApi.myAgents, enabled: open });
  const connections = useModelConnections(open);
  const connectionList = connections.data?.connections ?? [];

  /** 依据当前选择构造请求载荷；规划模式与连接一起显式发送，绝不留给服务端猜默认。 */
  const buildInput = state => {
    const source = inputRef.current;
    return {
      ...source,
      // 与直建入口使用完全相同的归一化规则：无工作区时绝不放行运行期向量外呼。
      runtimeRagEnabled: Boolean(source.workspaceId && source.runtimeRagEnabled),
      agentMode: state.mode,
      manualAgentId: state.mode === 'MANUAL' ? state.manualId : null,
      manualAgentVersion: null,
      candidateAgentIds: state.mode === 'RECOMMEND' ? state.candidateIds : [],
      readOnly: Boolean(source.readOnly),
      locale: source.locale,
      writeEnabled: source.readOnly ? false : Boolean(source.writeEnabled),
      ...planSelection(state.planModel)
    };
  };

  const generate = (previousId, overrides) => {
    setError('');
    const state = overrides ?? { mode, manualId, candidateIds, planModel };
    plan.generate({
      requestId: requestId(),
      input: buildInput(state),
      previousCandidateId: previousId ?? null,
      draftKey: draftKey.current
    });
  };

  useEffect(() => {
    if (!open) return undefined;
    // 常驻挂载的对话框每次打开都按最新输入复位：规划模型归零到本地规则（零外呼），
    // 执行模型严格保留父表单的选择，草稿键重新生成。
    const fresh = {
      mode: inputRef.current.agentMode || 'BUILTIN',
      manualId: inputRef.current.manualAgentId || null,
      candidateIds: inputRef.current.candidateAgentIds || [],
      planModel: 'LOCAL',
      runModel: normalizeRunModel(initialRunModelRef.current)
    };
    setSelected(null);
    setPlanView('graph');
    setMode(fresh.mode);
    setManualId(fresh.manualId);
    setCandidateIds(fresh.candidateIds);
    setPlanModel(fresh.planModel);
    setRunModel(fresh.runModel);
    setMaxCost(maxCostMicrosRef.current ?? null);
    setTokenLimit(maxReportedTokensRef.current ?? null);
    setError('');
    plan.reset();
    draftKey.current = requestId();
    // 打开即生成的是「本地规则草案」（0 外呼、0 任务创建）；任何付费模型规划都必须由用户显式点击触发。
    generate(null, fresh);
    // 无论常驻弹窗关闭（open: true → false）还是条件挂载直接卸载，cleanup 均同步作废本次会话。
    return () => {
      plan.reset();
    };
    // 只在对话框打开时生成，后续输入变化由按钮显式触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const current = plan.current;
  const published = (agents.data ?? []).filter(
    agent => agent.status === 'PUBLISHED' && agent.currentVersion > 0
  );
  const graph = useMemo(() => graphModel(current?.candidate), [current?.candidate]);
  const selectedNode = current?.candidate?.nodes?.find(node => node.key === selected) ?? null;
  const busy = plan.isLoading || current?.status === 'GENERATING';
  const finalError = error || plan.error?.message;
  const runtimeRagEnabled = Boolean(input.workspaceId && input.runtimeRagEnabled);
  // 已结算候选回传服务端归一化后的模式与连接；生成中先展示本次选择，避免下拉改动但未重新生成时误导用户。
  const effectiveMode =
    current?.input?.planningModelMode ?? planSelection(planModel).planningModelMode;
  const effectiveConnectionId =
    current?.input?.planningModelMode != null
      ? current.input.modelConnectionId
      : planSelection(planModel).modelConnectionId;
  const effectivePlanLabel =
    effectiveMode === 'MOCK' || effectiveMode === 'LOCAL'
      ? t('plan.localRulesShort')
      : effectiveMode === 'DEEPSEEK'
        ? t('plan.hostDeepSeek')
        : modelSelectionLabel(
            connections.data,
            effectiveConnectionId ? `user:${effectiveConnectionId}` : planModel
          );

  const startRun = async () => {
    const targetCandidateId = current?.id ?? null;
    if (!targetCandidateId) return;
    const epoch = plan.sessionEpoch();
    setError('');
    try {
      const selection = parseModelValue(runModel);
      if (!selection.modelConnectionId) throw new Error(t('composer.connectionRequired'));
      const created = await plan.createRun({
        expectedCandidateSha256: current.candidateSha256,
        expectedInputSha256: current.inputSha256,
        expectedInputVersion: current.inputVersion,
        modelMode: selection.modelMode,
        modelConnectionId: selection.modelConnectionId,
        maxCostMicros: maxCost == null || maxCost === '' ? null : Number(maxCost),
        maxReportedTokens: tokenLimit == null || tokenLimit === '' ? null : Number(tokenLimit)
      });
      // 若确认在途期间弹窗已关闭、重开或切换到其他候选，丢弃前端关闭/跳转副作用（服务端已创建的运行不受影响）。
      if (!plan.isCurrentSession(epoch, targetCandidateId)) return;
      onRun?.(created.runId, created.workspaceId);
    } catch (failure) {
      if (!plan.isCurrentSession(epoch, targetCandidateId)) return;
      setError(failure.message);
    }
  };

  return (
    <WorkbenchDialog
      open={open}
      onCancel={onClose}
      footer={null}
      width={880}
      title={t('plan.title')}
      subtitle={t('plan.subtitle')}
    >
      <Stack spacing={1.6}>
        <Alert severity="info">{t('plan.info')}</Alert>

        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 3, p: 1.5 }}>
          <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
            {t('plan.agentSelection')}
          </Typography>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            sx={{ gap: 1, alignItems: { sm: 'center' } }}
          >
            <TextField
              select
              size="small"
              label={t('plan.selectionMode')}
              value={mode}
              disabled={busy}
              onChange={event => setMode(event.target.value)}
              sx={{ minWidth: 190 }}
            >
              <MenuItem value="BUILTIN">{t('plan.mode.BUILTIN')}</MenuItem>
              <MenuItem value="MANUAL">{t('plan.mode.MANUAL')}</MenuItem>
              <MenuItem value="RECOMMEND">{t('plan.mode.RECOMMEND')}</MenuItem>
            </TextField>
            <TextField
              select
              size="small"
              label={t('plan.planningModel')}
              value={planModel}
              onChange={event => setPlanModel(event.target.value)}
              sx={{ minWidth: 210 }}
            >
              <ListSubheader>{t('plan.localRules')}</ListSubheader>
              <MenuItem value="LOCAL">{t('plan.localRules')}</MenuItem>
              <ListSubheader>{t('composer.myModels')}</ListSubheader>
              {connectionList.map(connection => (
                <MenuItem key={connection.id} value={`user:${connection.id}`}>
                  {connection.displayName} · {connection.modelName}
                </MenuItem>
              ))}
            </TextField>
            {mode === 'MANUAL' && (
              <TextField
                select
                size="small"
                label={t('plan.privateAgent')}
                value={manualId ?? ''}
                onChange={event => setManualId(event.target.value)}
                sx={{ minWidth: 250 }}
              >
                {published.map(agent => (
                  <MenuItem key={agent.id} value={agent.id}>
                    {agent.name} · v{agent.currentVersion} · {agent.permissionRole}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <Button
              size="small"
              variant="outlined"
              disabled={busy}
              onClick={() => generate(current?.id ?? null)}
            >
              {t('plan.applySelection')}
            </Button>
          </Stack>
          {mode === 'RECOMMEND' && (
            <Stack sx={{ mt: 1 }} spacing={0.25}>
              <Typography variant="caption" color="text.secondary">
                {t('plan.recommendHint')}
              </Typography>
              {published
                .filter(agent => agent.recommendable)
                .map(agent => (
                  <FormControlLabel
                    key={agent.id}
                    control={
                      <Checkbox
                        size="small"
                        checked={candidateIds.includes(agent.id)}
                        onChange={event =>
                          setCandidateIds(previous =>
                            event.target.checked
                              ? [...previous, agent.id]
                              : previous.filter(id => id !== agent.id)
                          )
                        }
                      />
                    }
                    label={
                      <Typography variant="body2">
                        {agent.name} v{agent.currentVersion} · {agent.permissionRole}
                      </Typography>
                    }
                  />
                ))}
              {published.filter(agent => agent.recommendable).length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  {t('plan.noRecommendable')}
                </Typography>
              )}
            </Stack>
          )}
          {input.readOnly && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.75 }}
            >
              {t('plan.readOnlyNote')}
            </Typography>
          )}
        </Box>

        {finalError && (
          <Alert severity="error">
            {finalError}
            <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
              {t('plan.agentErrorHint')}
            </Typography>
          </Alert>
        )}

        {current && <PlanDefenseStrip checks={current.planDefenseChecks} />}

        <Stack direction="row" sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <StatusChip value={current?.status ?? 'GENERATING'} />
          <Chip
            size="small"
            variant="outlined"
            data-testid="plan-effective-mode"
            label={t('plan.effectiveMode', { model: effectivePlanLabel })}
          />
          {current && (
            <Typography variant="caption" color="text.secondary">
              版本 {current.inputVersion} · 输入摘要 {current.inputSha256?.slice(0, 12)}…
              {current.candidateSha256 && ` · 候选摘要 ${current.candidateSha256.slice(0, 12)}…`}
            </Typography>
          )}
          {busy && <CircularProgress size={15} />}
          <Box sx={{ flex: 1 }} />
          {current?.status === 'GENERATING' && (
            <Button size="small" startIcon={<StopCircleOutlined />} onClick={() => plan.cancel()}>
              {t('plan.cancelGenerate')}
            </Button>
          )}
          <Button
            size="small"
            startIcon={<RefreshOutlined />}
            disabled={busy}
            onClick={() => generate(current?.id ?? null)}
          >
            {t('plan.regenerate')}
          </Button>
        </Stack>

        {current?.modelName && (
          <Typography variant="caption" color="text.secondary" data-testid="plan-usage">
            {effectiveMode === 'MOCK' || effectiveMode === 'LOCAL'
              ? t('plan.usageLocal', { model: current.modelName })
              : t('plan.usageModel', {
                  model: current.modelName,
                  input: current.inputTokens == null ? t('plan.unknownUsage') : current.inputTokens,
                  output:
                    current.outputTokens == null ? t('plan.unknownUsage') : current.outputTokens
                })}
          </Typography>
        )}

        {current?.errors?.length > 0 && (
          <Alert severity="warning">
            <Typography variant="subtitle2">{t('plan.invalid')}</Typography>
            {current.errors.map(reason => (
              <Typography variant="body2" key={reason}>
                · {reason}
              </Typography>
            ))}
          </Alert>
        )}

        {current?.candidate && (
          <>
            <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={planView}
                onChange={(_, value) => value && setPlanView(value)}
              >
                <ToggleButton value="graph" data-testid="plan-view-graph">
                  {t('composer.viewGraph')}
                </ToggleButton>
                <ToggleButton value="composer" data-testid="plan-view-composer">
                  {t('composer.viewComposer')}
                </ToggleButton>
              </ToggleButtonGroup>
              <Typography variant="caption" color="text.secondary">
                {planView === 'composer' ? t('composer.viewHint') : ''}
              </Typography>
            </Stack>

            {planView === 'composer' ? (
              <PlanComposerCanvas
                candidate={current.candidate}
                onApply={draft =>
                  plan.reviseDraft({
                    expectedCandidateSha256: current.candidateSha256,
                    draft
                  })
                }
              />
            ) : (
              <>
                {!selected && (
                  <Box
                    sx={{
                      height: 320,
                      border: '1px solid',
                      borderColor: 'divider',
                      borderRadius: 3,
                      overflow: 'hidden',
                      bgcolor: googleTokens.canvas
                    }}
                  >
                    <RunFlowGraph
                      nodes={graph.nodes}
                      edges={graph.edges}
                      selectedId={selected}
                      onSelectNode={setSelected}
                      onSelectEdge={edge => setSelected(edge.toNodeId)}
                    />
                  </Box>
                )}
              </>
            )}
            <Box>
              <Typography component="h3" sx={{ fontSize: 15, fontWeight: 500, mb: 0.75 }}>
                {selectedNode ? selectedNode.title : t('plan.nodeDetail')}
              </Typography>
              <NodeDetail node={selectedNode} binding={current?.agentBindings?.[selected]} />
            </Box>
            {selected && (
              <Button
                size="small"
                onClick={() => setSelected(null)}
                sx={{ alignSelf: 'flex-start' }}
              >
                {t('plan.backToGraph')}
              </Button>
            )}
            {current.candidate.assumptions?.length > 0 && (
              <Box>
                <Typography variant="caption" color="text.secondary">
                  {t('plan.assumptions')}
                </Typography>
                {current.candidate.assumptions.map(item => (
                  <Typography variant="body2" key={item}>
                    · {item}
                  </Typography>
                ))}
              </Box>
            )}
            {current.candidate.openQuestions?.length > 0 && (
              <Alert severity="info">
                <Typography variant="subtitle2">{t('plan.openQuestions')}</Typography>
                {current.candidate.openQuestions.map(item => (
                  <Typography variant="body2" key={item}>
                    · {item}
                  </Typography>
                ))}
              </Alert>
            )}
            {current.status === 'READY' && (
              <Alert severity="success">
                <Stack spacing={1.1}>
                  <Typography>{t('plan.ready')}</Typography>
                  <Chip
                    size="small"
                    variant="outlined"
                    data-testid="plan-runtime-rag"
                    color={runtimeRagEnabled ? 'warning' : 'default'}
                    label={t(runtimeRagEnabled ? 'plan.runtimeRagOn' : 'plan.runtimeRagOff')}
                    sx={{ alignSelf: 'flex-start' }}
                  />
                  <Stack direction="row" sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    <TextField
                      select
                      size="small"
                      label={t('plan.runModel')}
                      value={runModel}
                      onChange={event => setRunModel(event.target.value)}
                      sx={{ minWidth: 230 }}
                    >
                      <ListSubheader>{t('composer.myModels')}</ListSubheader>
                      {connectionList.length === 0 && (
                        <MenuItem value="" disabled>
                          {t('composer.noConnection')}
                        </MenuItem>
                      )}
                      {connectionList.map(connection => (
                        <MenuItem key={connection.id} value={`user:${connection.id}`}>
                          {connection.displayName} · {connection.modelName}
                        </MenuItem>
                      ))}
                    </TextField>
                    {parseModelValue(runModel).modelConnectionId && (
                      <TextField
                        size="small"
                        type="number"
                        label={t('advanced.maxCost')}
                        value={maxCost ?? ''}
                        onChange={event =>
                          setMaxCost(event.target.value === '' ? null : Number(event.target.value))
                        }
                        slotProps={{ htmlInput: { min: 1, max: 1000000000 } }}
                        sx={{ minWidth: 210 }}
                      />
                    )}
                    {/* Token 硬停上限与费用预算相互独立：BYOK 无参考单价时也能单独启用。 */}
                    <TextField
                      size="small"
                      type="number"
                      label={t('advanced.limit.tokenLimit')}
                      value={tokenLimit ?? ''}
                      onChange={event =>
                        setTokenLimit(event.target.value === '' ? null : Number(event.target.value))
                      }
                      slotProps={{ htmlInput: { min: 1, max: 1000000 } }}
                      sx={{ minWidth: 190 }}
                      data-testid="plan-token-limit"
                    />

                    <Button
                      variant="contained"
                      loading={plan.isLoading}
                      disabled={busy}
                      onClick={startRun}
                    >
                      确认并创建运行
                    </Button>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {t('plan.byokBudgetHint')}
                  </Typography>
                </Stack>
              </Alert>
            )}
            {current.runId && (
              <Alert
                severity="info"
                action={
                  <Button size="small" onClick={() => onRun?.(current.runId)}>
                    打开运行
                  </Button>
                }
              >
                该候选已用于运行 {current.runId}。
              </Alert>
            )}
          </>
        )}

        {!current && busy && (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <CircularProgress size={18} />
            <Typography variant="body2">正在保存候选并等待规划模型…</Typography>
          </Stack>
        )}

        <Divider />
        <Typography variant="caption" color="text.secondary">
          模型提出的只是建议：工具、根目录、模型凭据、检查命令和审批结果都由服务端决定；校验未通过的候选不能创建运行。
        </Typography>
      </Stack>
    </WorkbenchDialog>
  );
}
