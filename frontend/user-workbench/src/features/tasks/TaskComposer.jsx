import { useEffect, useReducer, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Box,
  Button,
  ButtonBase,
  Divider,
  Menu,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import BugReportOutlined from '@mui/icons-material/BugReportOutlined';
import AddRounded from '@mui/icons-material/AddRounded';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { tasksApi } from '../../api/tasks';
import { modelSelectionLabel, parseModelValue } from '../../api/modelConnections';
import { useModelConnections } from '../../hooks/useModelConnections';
import { useWorkspaces } from '../../hooks/useWorkspaces';
import { useEntryPolicies } from '../../hooks/useTasks';
import { useToast } from '../../components/ToastProvider';
import { numberOrNull, splitLines } from '../../utils/format';
import { entryKindLabel } from '../../constants/labels';
import { workflowCompatible } from '../bug/bugEntryDefaults';
import TaskIdeaDialog from './TaskIdeaDialog';
import InlineModelConnectPopover from './InlineModelConnectPopover';
import PlanCandidateDialog from './PlanCandidateDialog';
import AdvancedRunConfig from './AdvancedRunConfig';
import WorkspaceAuthorizationBar, {
  SCOPE_DIRECTORY,
  SCOPE_FILES,
  SCOPE_WORKSPACE
} from './WorkspaceAuthorizationBar';
import NewWorkspaceDialog from '../workspaces/NewWorkspaceDialog';
import BugVerifyDialog from '../bug/BugVerifyDialog';
import { googleTokens } from '../../theme/googleTheme';
import { useI18n } from '../../i18n/I18nProvider';
import {
  countCustomizedAdvancedFields,
  scopePayload,
  summarizeWorkspaceScope
} from './composerSummary';

export { scopePayload } from './composerSummary';

const entryOptions = ['GENERAL', 'REQUIREMENT', 'DESIGN', 'CODE', 'TEST', 'BUG'];

/** 代码与 Bug 入口默认允许修改；测试与通用入口保持只读，用户仍可随时切换。 */
const writeDefaultEntries = ['CODE', 'BUG'];

function writeDefaultFor(entryKind) {
  return writeDefaultEntries.includes(entryKind);
}

/** 服务端稳定错误码：费用硬预算归因，直接展开高级参数并定位到费用/Token 字段。 */
const ADVANCED_ERROR_CODES = new Set([
  'MODEL_REFERENCE_PRICE_REQUIRED',
  'INCONSISTENT_BUDGET_CURRENCY'
]);

/**
 * 把创建失败归因到可操作位置。
 *
 * <p>只按服务端稳定错误码与既有中文校验文案分支，不吞掉原始错误：无法归因时仍以 toast 呈现。
 * 返回 `{ field, scope }`；`field` 命中高级参数时就地展开并标红，`scope` 命中授权范围时聚焦对应输入。
 */
function classifyCreateError(error) {
  const code = error?.errorCode ?? null;
  const message = String(error?.message ?? '');
  if (ADVANCED_ERROR_CODES.has(code)) return { field: 'maxCost', scope: null };
  if (/Token|令牌/i.test(message)) return { field: 'tokenLimit', scope: null };
  if (/轮次/.test(message)) return { field: 'rounds', scope: null };
  if (/工具限额|重复工具/.test(message)) return { field: 'tools', scope: null };
  if (/预算|单价|币种|费用/.test(message)) return { field: 'maxCost', scope: null };
  if (/目录/.test(message) && /授权|范围/.test(message))
    return { field: null, scope: SCOPE_DIRECTORY };
  if (/文件/.test(message) && /授权|范围/.test(message)) return { field: null, scope: SCOPE_FILES };
  return { field: null, scope: null };
}

/** 位于内层「预算与上限」折叠区的高级字段；命中共错误时必须同时展开内外两层。 */
const BUDGET_LIMIT_FIELDS = new Set([
  'rounds',
  'tools',
  'perTool',
  'seconds',
  'tokenLimit',
  'identicalLimit',
  'maxAgentRounds',
  'maxAgentTools'
]);

const initialDraft = {
  entryKind: 'CODE',
  goal: '',
  model: '',
  scenario: 'normal',
  workflowTemplate: null,
  reviewPlan: true,
  workspaceId: '',
  authMode: SCOPE_WORKSPACE,
  fileScopes: '',
  directories: '',
  exclusions: '',
  writeEnabled: false,
  memoryEnabled: false,
  runtimeRagEnabled: false,
  bugId: 'MOCK-PY-001',
  rounds: '',
  tools: '',
  perTool: '',
  seconds: '',
  tokenLimit: '',
  identicalLimit: '',
  maxAgentRounds: '',
  maxAgentTools: '',
  maxCost: '',
  constraints: '',
  acceptance: '',
  roleBudgets: {},
  toolBudgets: {},
  nodeBudgets: {}
};

function draftReducer(state, action) {
  return { ...state, ...action };
}

function ConfigChip({ icon, label, onClick, strong }) {
  return (
    <ButtonBase
      onClick={onClick}
      sx={{
        height: 30,
        px: 1.25,
        borderRadius: 8,
        border: `1px solid ${strong ? googleTokens.primarySoft : googleTokens.outlineStrong}`,
        bgcolor: strong ? 'var(--wb-primary-tint)' : 'var(--wb-surface)',
        color: strong ? 'var(--wb-info-fg)' : 'var(--wb-text-secondary)',
        gap: 0.6,
        fontSize: 12.5,
        maxWidth: '100%'
      }}
    >
      {icon}
      <Box
        component="span"
        sx={{
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          maxWidth: 220
        }}
      >
        {label}
      </Box>
      <ExpandMoreRounded sx={{ fontSize: 16, color: googleTokens.textSecondary }} />
    </ButtonBase>
  );
}

export default function TaskComposer({ onCreated, onModelChange }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const workspaces = useWorkspaces();
  const policies = useEntryPolicies();
  const connections = useModelConnections();
  const goalRef = useRef(null);
  const directoriesRef = useRef(null);
  const fileScopesRef = useRef(null);
  const focusGoal = searchParams.get('new') === '1';
  const [draft, update] = useReducer(draftReducer, initialDraft);
  const [sending, setSending] = useState(false);
  const [ideaOpen, setIdeaOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [workspaceDialog, setWorkspaceDialog] = useState(false);
  const [bugOpen, setBugOpen] = useState(false);
  const [modelMenu, setModelMenu] = useState(null);
  const [connectOpen, setConnectOpen] = useState(false);
  // 打开意图只决定面板呈现哪些动作，不决定「仅保存连接」的行为。
  const [connectIntent, setConnectIntent] = useState('configure');
  const [workspaceMenu, setWorkspaceMenu] = useState(null);
  // 高级面板完全受控：折叠/展开只切换呈现，不触碰草稿与提交载荷。
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // 提交失败后按错误归因自动展开高级参数并就地呈现，草稿一字不丢。
  const [advancedError, setAdvancedError] = useState('');
  const [advancedErrorField, setAdvancedErrorField] = useState(null);
  // 连续两次同类错误也要触发一次新的「展开 + 聚焦」副作用，因此单独维护单调序号。
  const [advancedErrorSeq, setAdvancedErrorSeq] = useState(0);
  // 内层预算折叠区受控：错误归因到 limits 时由提交失败自动展开。
  const [budgetExpanded, setBudgetExpanded] = useState(false);
  const advancedErrorRef = useRef(null);
  // 最近一次提交失败的授权字段，用于就地标红并聚焦。
  const [scopeError, setScopeError] = useState(null);

  const workspaceList = workspaces.data ?? [];
  const connectionList = connections.data?.connections ?? [];
  const selection = parseModelValue(draft.model);
  const workspace = workspaceList.find(item => item.id === draft.workspaceId) ?? null;
  const policy = (policies.data ?? []).find(item => item.kind === draft.entryKind);
  const hasPlannableRoute =
    Boolean(draft.workflowTemplate) ||
    ['CODE', 'TEST', 'REQUIREMENT', 'DESIGN', 'BUG'].includes(draft.entryKind);
  const constraints = splitLines(draft.constraints);
  const acceptanceCriteria = splitLines(draft.acceptance);
  const scope = scopePayload(draft);
  // 直建与候选确认共用同一授权值：没有工作区时，任何残留勾选都不得变成外呼授权。
  const runtimeRagEnabled = Boolean(draft.workspaceId && draft.runtimeRagEnabled);
  // 常显摘要与「已调整项」计数都从同一份草稿推导，和下面的提交载荷同源。
  const summary = summarizeWorkspaceScope(draft, workspace);
  const customizedCount = countCustomizedAdvancedFields(draft);
  const workspaceState = {
    hasWorkspace: Boolean(draft.workspaceId),
    hasBug: Boolean(draft.bugId) || draft.entryKind === 'BUG',
    writeEnabled: Boolean(draft.writeEnabled),
    memoryEnabled: Boolean(draft.memoryEnabled)
  };
  const workflowMismatch =
    Boolean(draft.workflowTemplate) && !workflowCompatible(draft.workflowTemplate, workspaceState);

  const patch = value => update(value);

  useEffect(() => {
    // 顶栏只显示模型类别，不暴露具体连接标识。
    onModelChange?.(selection.modelConnectionId ? 'user' : draft.model);
  }, [draft.model, selection.modelConnectionId, onModelChange]);

  const create = async overrideConnectionId => {
    // 覆盖连接优先于闭包里的旧选择：保存并运行时连接是刚创建的，父级 reducer 尚未重渲染。
    const effective = overrideConnectionId
      ? { modelMode: 'user', modelConnectionId: overrideConnectionId }
      : selection;
    if (!effective.modelConnectionId) {
      toast.warning(t('composer.connectionRequired'));
      setConnectIntent('run');
      setConnectOpen(true);
      return;
    }
    if (!draft.goal.trim()) {
      toast.warning(t('composer.goalRequired'));
      goalRef.current?.focus();
      return;
    }
    if (draft.entryKind === 'BUG' && !draft.workspaceId) {
      toast.warning(t('composer.bugWorkspaceRequired'));
      return;
    }
    if (workflowMismatch) {
      toast.warning(t('composer.workflowMismatch'));
      return;
    }
    if (
      draft.workspaceId &&
      draft.authMode === SCOPE_DIRECTORY &&
      scope.directoryScopes.length === 0
    ) {
      toast.warning(t('composer.scopeDirectoryRequired'));
      setScopeError(SCOPE_DIRECTORY);
      directoriesRef.current?.focus();
      return;
    }
    if (draft.workspaceId && draft.authMode === SCOPE_FILES && scope.fileScopes.length === 0) {
      toast.warning(t('composer.scopeFilesRequired'));
      setScopeError(SCOPE_FILES);
      fileScopesRef.current?.focus();
      return;
    }
    setSending(true);
    setAdvancedError('');
    setAdvancedErrorField(null);
    setScopeError(null);
    try {
      const result = await tasksApi.create({
        goal: draft.goal.trim(),
        entryKind: draft.entryKind,
        workflowTemplate: draft.workflowTemplate,
        reviewPlan: hasPlannableRoute && draft.reviewPlan,
        modelMode: effective.modelMode,
        modelConnectionId: effective.modelConnectionId,
        scenario: draft.scenario,
        maxRounds: numberOrNull(draft.rounds),
        maxTools: numberOrNull(draft.tools),
        maxPerTool: numberOrNull(draft.perTool),
        maxReportedTokens: numberOrNull(draft.tokenLimit),
        maxIdenticalTools: numberOrNull(draft.identicalLimit),
        maxAgentRounds: numberOrNull(draft.maxAgentRounds),
        maxAgentTools: numberOrNull(draft.maxAgentTools),
        roleBudgets: draft.roleBudgets,
        toolBudgets: draft.toolBudgets,
        nodeBudgets: draft.nodeBudgets,
        maxSeconds: numberOrNull(draft.seconds),
        workspaceId: draft.workspaceId || null,
        fileScope: null,
        fileScopes: scope.fileScopes,
        directoryScopes: scope.directoryScopes,
        excludedPaths: scope.excludedPaths,
        maxCostMicros: numberOrNull(draft.maxCost),
        writeEnabled: Boolean(draft.workspaceId && draft.writeEnabled),
        bugId: draft.entryKind === 'BUG' ? draft.bugId : null,
        memoryEnabled: Boolean(draft.workspaceId && draft.memoryEnabled),
        runtimeRagEnabled,
        constraints,
        acceptanceCriteria,
        locale
      });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      toast.success(draft.reviewPlan ? t('composer.createdReview') : t('composer.createdRun'));
      if (onCreated) onCreated(result.runId);
      else navigate(`/runs/${result.runId}`);
    } catch (error) {
      // 原始报错始终呈现；能归因到高级参数/授权范围时额外就地展开、标红并聚焦，草稿保持原样。
      toast.error(error.message);
      const reason = classifyCreateError(error);
      if (reason.field) {
        setAdvancedError(error.message);
        setAdvancedErrorField(reason.field);
        setAdvancedErrorSeq(sequence => sequence + 1);
        setAdvancedOpen(true);
        if (BUDGET_LIMIT_FIELDS.has(reason.field)) setBudgetExpanded(true);
      } else if (reason.scope) {
        setScopeError(reason.scope);
        if (reason.scope === SCOPE_DIRECTORY) directoriesRef.current?.focus();
        else fileScopesRef.current?.focus();
      }
    } finally {
      setSending(false);
    }
  };

  // 无法归因到具体字段时聚焦错误提示；能归因时由 AdvancedRunConfig 聚焦真实输入框。
  useEffect(() => {
    if (advancedOpen && advancedError && !advancedErrorField) advancedErrorRef.current?.focus();
  }, [advancedOpen, advancedError, advancedErrorField]);

  const applyManualDraft = value => {
    if (!value) return;
    patch({
      goal: value.goal ?? draft.goal,
      entryKind: value.entryKind ?? draft.entryKind,
      constraints: (value.constraints ?? []).join('\n'),
      acceptance: (value.acceptanceCriteria ?? []).join('\n'),
      reviewPlan: value.reviewPlan ?? draft.reviewPlan,
      model: value.modelConnectionId
        ? `user:${value.modelConnectionId}`
        : (value.modelMode ?? draft.model),
      workflowTemplate: value.entryKind === 'GENERAL' && value.reviewPlan ? 'dual-analysis' : null,
      workspaceId: '',
      fileScopes: '',
      writeEnabled: false,
      memoryEnabled: false,
      runtimeRagEnabled: false,
      bugId: null
    });
  };

  return (
    <Box>
      <Box sx={{ mb: 2 }}>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={draft.entryKind}
          onChange={(_, value) =>
            value &&
            patch({
              entryKind: value,
              // 入口切换后按新入口重置写入默认值：CODE/BUG 允许修改，其余保持只读。
              writeEnabled: draft.workspaceId ? writeDefaultFor(value) : false
            })
          }
          aria-label={t('composer.entryAria')}
          sx={{ flexWrap: 'wrap', rowGap: 0.5 }}
        >
          {entryOptions.map(value => (
            <ToggleButton key={value} value={value} sx={{ px: 1.6 }}>
              {entryKindLabel(value, locale)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Box>

      <Box
        sx={{
          bgcolor: 'var(--wb-surface)',
          border: `1px solid ${googleTokens.outline}`,
          borderRadius: 6,
          p: { xs: 1.5, sm: 2 },
          boxShadow: '0 1px 2px rgba(var(--wb-shadow-rgb), 0.06)'
        }}
      >
        <TextField
          inputRef={goalRef}
          autoFocus={focusGoal}
          fullWidth
          multiline
          minRows={4}
          maxRows={12}
          placeholder={t('composer.goalPlaceholder')}
          value={draft.goal}
          onChange={event => patch({ goal: event.target.value })}
          variant="standard"
          slotProps={{
            input: { disableUnderline: true, sx: { fontSize: 15.5, lineHeight: 1.7 } },
            htmlInput: { maxLength: 2500 }
          }}
        />

        <Divider sx={{ my: 1.5 }} />
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}
        >
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <ConfigChip
              icon={<AutoAwesomeRounded sx={{ fontSize: 16, color: 'var(--wb-primary)' }} />}
              label={
                selection.modelConnectionId
                  ? modelSelectionLabel(connections.data, draft.model, locale)
                  : t('composer.noConnection')
              }
              strong={Boolean(selection.modelConnectionId)}
              onClick={event => {
                setConnectIntent('configure');
                setModelMenu(event.currentTarget);
              }}
            />

            <ConfigChip
              icon={<FolderOpenOutlined sx={{ fontSize: 16, color: 'var(--wb-text-secondary)' }} />}
              label={workspace ? workspace.branchName : t('composer.chooseWorkspace')}
              strong={Boolean(workspace)}
              onClick={event => setWorkspaceMenu(event.currentTarget)}
            />

            {draft.entryKind === 'BUG' && (
              <ConfigChip
                icon={<BugReportOutlined sx={{ fontSize: 16, color: 'var(--wb-warning-fg)' }} />}
                label={draft.bugId}
                onClick={() => setBugOpen(true)}
              />
            )}
          </Stack>
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0, pt: { xs: 0.5, sm: 0 } }}>
            <Button
              variant="outlined"
              startIcon={<AutoAwesomeRounded />}
              onClick={() => setIdeaOpen(true)}
              sx={{ whiteSpace: 'nowrap' }}
            >
              {t('composer.organizeIdea')}
            </Button>
            <Button
              variant="contained"
              onClick={() => create()}
              loading={sending}
              endIcon={<ChevronRightRounded />}
            >
              {hasPlannableRoute && draft.reviewPlan
                ? t('composer.generatePlan')
                : t('composer.startRun')}
            </Button>
          </Stack>
        </Stack>

        {draft.workspaceId && (
          <WorkspaceAuthorizationBar
            draft={draft}
            patch={patch}
            summary={summary}
            scopeError={scopeError}
            directoriesRef={directoriesRef}
            fileScopesRef={fileScopesRef}
            onScopeChange={() => setScopeError(null)}
          />
        )}

        {advancedOpen && (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
              gap: 1,
              mt: 1.5
            }}
          >
            <Box className="ia-glass-subtle" sx={{ p: 1.25, borderRadius: 3, minHeight: 92 }}>
              <Typography variant="caption" sx={{ fontWeight: 600 }}>
                {t('composer.columnConnections')}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.5 }}
              >
                {t('idea.localRules')}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                {selection.modelConnectionId
                  ? modelSelectionLabel(connections.data, draft.model, locale)
                  : t('composer.noConnection')}
              </Typography>
            </Box>
            <Box className="ia-glass-subtle" sx={{ p: 1.25, borderRadius: 3, minHeight: 92 }}>
              <Typography variant="caption" sx={{ fontWeight: 600 }}>
                {t('composer.columnWriteSet')}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.5 }}
              >
                {t(summary.scopeKey, summary.scopeParams)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                {(scope.fileScopes ?? []).length} ·{' '}
                {draft.writeEnabled
                  ? t('composer.authMode.writeOn')
                  : t('composer.authMode.writeOff')}
              </Typography>
            </Box>
            <Box className="ia-glass-subtle" sx={{ p: 1.25, borderRadius: 3, minHeight: 92 }}>
              <Typography variant="caption" sx={{ fontWeight: 600 }}>
                {t('composer.columnHardLimits')}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.5 }}
              >
                {t('composer.hardLimitSummary', {
                  tokens: draft.tokenLimit || t('composer.notSet'),
                  cost: draft.maxCost || t('composer.notSet')
                })}
              </Typography>
            </Box>
          </Box>
        )}
      </Box>

      <Menu
        anchorEl={modelMenu}
        open={Boolean(modelMenu)}
        onClose={() => setModelMenu(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Divider />
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', px: 2, py: 0.5 }}
        >
          {t('composer.myModels')}
        </Typography>
        {connectionList.length === 0 && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', px: 2, py: 0.5 }}
          >
            {t('composer.noConnections')}
          </Typography>
        )}
        {connectionList.map(connection => (
          <MenuItem
            key={connection.id}
            disabled={!connection.enabled}
            selected={selection.modelConnectionId === connection.id}
            onClick={() => {
              patch({ model: `user:${connection.id}` });
              setModelMenu(null);
            }}
            sx={{ maxWidth: 380 }}
          >
            <Stack sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 13 }} noWrap>
                {connection.displayName}
                {connection.isDefault ? ` · ${t('common.default')}` : ''}
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap>
                {connection.modelName} · {connection.keyMasked}
              </Typography>
            </Stack>
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          onClick={() => {
            setModelMenu(null);
            setConnectIntent('configure');
            setConnectOpen(true);
          }}
        >
          <AddRounded fontSize="small" sx={{ mr: 1 }} /> {t('composer.configureKey')}
        </MenuItem>
      </Menu>

      <Menu
        anchorEl={workspaceMenu}
        open={Boolean(workspaceMenu)}
        onClose={() => setWorkspaceMenu(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        {workspaceList.map(item => (
          <MenuItem
            key={item.id}
            selected={draft.workspaceId === item.id}
            onClick={() => {
              patch({
                workspaceId: item.id,
                // 选定工作区即默认启用「整个工作区」授权，按入口决定是否允许修改。
                authMode: SCOPE_WORKSPACE,
                writeEnabled: writeDefaultFor(draft.entryKind),
                memoryEnabled: false,
                runtimeRagEnabled: false,
                bugId: null
              });
              setWorkspaceMenu(null);
            }}
            sx={{ maxWidth: 360 }}
          >
            <Stack sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 13 }} noWrap>
                {item.branchName}
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap>
                {item.repositoryPath}
              </Typography>
            </Stack>
          </MenuItem>
        ))}
        {workspaceList.length > 0 && <Divider />}
        <MenuItem
          onClick={() => {
            setWorkspaceMenu(null);
            setWorkspaceDialog(true);
          }}
        >
          <AddRounded fontSize="small" sx={{ mr: 1 }} /> {t('composer.newWorkspace')}
        </MenuItem>
        {draft.workspaceId && (
          <MenuItem
            onClick={() => {
              patch({
                workspaceId: '',
                writeEnabled: false,
                memoryEnabled: false,
                runtimeRagEnabled: false,
                bugId: null
              });
              setWorkspaceMenu(null);
            }}
          >
            {t('composer.noWorkspace')}
          </MenuItem>
        )}
      </Menu>

      <AdvancedRunConfig
        draft={draft}
        patch={patch}
        policy={policy}
        onOpenBug={() => setBugOpen(true)}
        onOpenPlan={() => setPlanOpen(true)}
        expanded={advancedOpen}
        onExpandedChange={setAdvancedOpen}
        customizedCount={customizedCount}
        error={advancedError}
        errorField={advancedErrorField}
        errorRef={advancedErrorRef}
        errorSeq={advancedErrorSeq}
        budgetExpanded={budgetExpanded}
        onBudgetExpandedChange={setBudgetExpanded}
      />

      <InlineModelConnectPopover
        open={connectOpen}
        intent={connectIntent}
        onClose={() => setConnectOpen(false)}
        onSaved={created => patch({ model: `user:${created.id}` })}
        onRun={created => {
          patch({ model: `user:${created.id}` });
          setConnectOpen(false);
          // 用刚创建的连接直接提交，避免父级 reducer 尚未重渲染时读到旧选择。
          create(created.id);
        }}
      />

      <TaskIdeaDialog
        open={ideaOpen}
        initialIdea={draft.goal}
        initialModelMode={selection.modelMode}
        initialModelConnectionId={selection.modelConnectionId}
        onClose={() => setIdeaOpen(false)}
        onManual={value => {
          applyManualDraft(value);
          setIdeaOpen(false);
        }}
        onCreated={runId => {
          queryClient.invalidateQueries({ queryKey: ['tasks'] });
          if (onCreated) onCreated(runId);
          else navigate(`/runs/${runId}`);
        }}
      />

      <PlanCandidateDialog
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        maxCostMicros={numberOrNull(draft.maxCost)}
        maxReportedTokens={numberOrNull(draft.tokenLimit)}
        initialRunModel={draft.model}
        onRun={runId => {
          setPlanOpen(false);
          queryClient.invalidateQueries({ queryKey: ['tasks'] });
          if (onCreated) onCreated(runId);
          else navigate(`/runs/${runId}`);
        }}
        input={{
          goal: draft.goal.trim(),
          entryKind: 'CODE',
          workspaceId: draft.workspaceId,
          runtimeRagEnabled,
          writeEnabled: draft.writeEnabled,
          readOnly: !draft.writeEnabled,
          agentMode: 'BUILTIN',
          candidateAgentIds: [],
          manualAgentId: null,
          manualAgentVersion: null,
          fileScopes: scope.fileScopes ?? [],
          directoryScopes: scope.directoryScopes ?? [],
          excludedPaths: scope.excludedPaths ?? [],
          constraints,
          acceptanceCriteria,
          deliverable: null,
          modelConnectionId: null,
          planningModelMode: 'LOCAL',
          locale
        }}
      />

      <NewWorkspaceDialog
        open={workspaceDialog}
        onClose={() => setWorkspaceDialog(false)}
        onCreated={created =>
          patch({
            workspaceId: created.id,
            authMode: SCOPE_WORKSPACE,
            writeEnabled: writeDefaultFor(draft.entryKind),
            memoryEnabled: false,
            runtimeRagEnabled: false
          })
        }
      />

      <BugVerifyDialog
        open={bugOpen}
        onClose={() => setBugOpen(false)}
        initialWorkspaceId={draft.workspaceId}
        onCreateTask={value =>
          patch({
            entryKind: 'BUG',
            workspaceId: value.workspaceId,
            bugId: value.bugId,
            goal: value.goal,
            workflowTemplate: 'bug-fix',
            reviewPlan: true,
            writeEnabled: false,
            memoryEnabled: false,
            runtimeRagEnabled: false
          })
        }
      />
    </Box>
  );
}
