import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Divider,
  FormControlLabel,
  ListSubheader,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import AddRounded from '@mui/icons-material/AddRounded';
import { useNavigate } from 'react-router-dom';
import WorkbenchDialog from '../../components/WorkbenchDialog';
import { tasksApi } from '../../api/tasks';
import { workspacesApi } from '../../api/workspaces';
import { modelSelectionLabel, parseModelValue } from '../../api/modelConnections';
import { useModelConnections } from '../../hooks/useModelConnections';
import { entryKindLabel } from '../../constants/labels';
import { splitLines } from '../../utils/format';
import PlanCandidateDialog from './PlanCandidateDialog';
import { useI18n } from '../../i18n/I18nProvider';

const entries = ['GENERAL', 'REQUIREMENT', 'DESIGN', 'CODE', 'TEST'];

/** 从一句想法整理成可编辑任务草稿；不会直接调用工具或创建运行。 */
export default function TaskIdeaDialog({
  open,
  initialIdea = '',
  initialModelMode = 'mock',
  initialModelConnectionId = null,
  onClose,
  onCreated,
  onManual
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const connections = useModelConnections(open);
  const [idea, setIdea] = useState('');
  const [mode, setMode] = useState('LOCAL');
  const [form, setForm] = useState(null);
  const [modelValue, setModelValue] = useState('mock');
  const connectionList = connections.data?.connections ?? [];
  const legacyDeepSeek = (connections.data?.builtIns ?? []).some(
    item => item.id === 'legacy-deepseek'
  );
  const [reviewPlan, setReviewPlan] = useState(true);
  const [draftStatus, setDraftStatus] = useState({ phase: null, error: '' });
  const [draftMeta, setDraftMeta] = useState({ prepared: null, idea: null });
  const [planOpen, setPlanOpen] = useState(false);
  const lastAutoIdeaRef = useRef('');
  const openedRef = useRef(false);
  /** 每次关闭弹窗递增，阻断旧会话在途创建/整理回调污染下一次打开。 */
  const openEpochRef = useRef(0);
  /** 单调递增的整理纪元：只允许最新一次整理回写草稿与状态。 */
  const draftSeqRef = useRef(0);

  const phase = draftStatus.phase;
  const error = draftStatus.error;
  const setPhase = value => setDraftStatus(previous => ({ ...previous, phase: value }));
  const setError = value => setDraftStatus(previous => ({ ...previous, error: value }));
  const prepared = draftMeta.prepared;
  const draftIdea = draftMeta.idea;
  const setPrepared = value => setDraftMeta(previous => ({ ...previous, prepared: value }));
  const setDraftIdea = value => setDraftMeta(previous => ({ ...previous, idea: value }));

  const stale = form && idea.trim() !== draftIdea;
  const busy = phase != null;
  const files = form?.entryKind === 'CODE' ? splitLines(form.files) : [];
  const needsExistingWorkspace =
    form?.entryKind === 'TEST' || (form?.entryKind === 'CODE' && !files.length);

  const change = (field, value) => {
    setForm(previous => ({ ...previous, [field]: value }));
    setError('');
  };

  const generate = useCallback(
    async (overrideIdea, overrideMode) => {
      // 只接受显式字符串；绝不用 String() 把点击事件等对象转成 "[object Object]"。
      if (overrideIdea !== undefined && typeof overrideIdea !== 'string') return;
      const targetIdea = (typeof overrideIdea === 'string' ? overrideIdea : idea).trim();
      const selected = overrideMode ?? mode;
      if (!targetIdea) return;
      const seq = ++draftSeqRef.current;
      const targetMode = selected === 'LOCAL' ? 'LOCAL' : 'DEEPSEEK';
      const selectedConnection = parseModelValue(selected);
      setPhase('draft');
      setError('');
      try {
        const draft = await tasksApi.draftIdea({
          idea: targetIdea,
          mode: targetMode,
          modelConnectionId: selectedConnection.modelConnectionId,
          locale
        });
        // 迟到响应：弹窗已关闭、文本已改或已重新发起整理时，不得覆盖当前草稿与状态。
        if (seq !== draftSeqRef.current) return;
        setForm({
          entryKind: draft.entryKind,
          goal: draft.goal,
          deliverable: draft.deliverable,
          constraints: draft.constraints.join('\n'),
          acceptance: draft.acceptanceCriteria.join('\n'),
          files: draft.suggestedFiles.join('\n'),
          assumptions: draft.assumptions,
          questions: draft.questions
        });
        setDraftIdea(targetIdea);
      } catch (failure) {
        if (seq !== draftSeqRef.current) return;
        setError(failure.message);
      } finally {
        if (seq === draftSeqRef.current) setPhase(null);
      }
    },
    [idea, mode, locale]
  );

  useEffect(
    () => () => {
      openedRef.current = false;
      lastAutoIdeaRef.current = '';
      openEpochRef.current += 1;
      draftSeqRef.current += 1;
    },
    []
  );

  useEffect(() => {
    if (!open) {
      if (openedRef.current) openEpochRef.current += 1;
      openedRef.current = false;
      lastAutoIdeaRef.current = '';
      setPlanOpen(false);
      // 关闭弹窗后任何仍在途的整理响应都必须作废，不能回写下一次打开的草稿。
      draftSeqRef.current += 1;
      return;
    }
    const value = initialModelConnectionId
      ? `user:${initialModelConnectionId}`
      : initialModelMode === 'deepseek'
        ? 'deepseek'
        : 'mock';
    if (!openedRef.current) {
      openedRef.current = true;
      // 父级执行连接只初始化执行模型；整理方式每次新开一律回到本地规则（零外呼），
      // 付费整理必须由用户在弹窗内显式选择并触发。
      setModelValue(value);
      setMode('LOCAL');
    }
    const incoming = initialIdea.trim();
    if (!incoming || incoming === lastAutoIdeaRef.current) return;
    lastAutoIdeaRef.current = incoming;
    setIdea(incoming);
    generate(incoming, 'LOCAL');
  }, [open, initialIdea, initialModelMode, initialModelConnectionId, generate]);

  function taskInput() {
    if (!form) throw new Error('请先整理想法或手动填写。');
    const constraints = splitLines(form.constraints);
    const deliverable = form.deliverable.trim();
    const acceptanceCriteria = splitLines(form.acceptance);
    if (!form.goal.trim() || !deliverable || !acceptanceCriteria.length) {
      throw new Error('请填写目标、交付物和至少一条验收条件。');
    }
    constraints.push(`交付物：${deliverable}`);
    if (
      constraints.length > 10 ||
      acceptanceCriteria.length > 10 ||
      [...constraints, ...acceptanceCriteria].some(line => line.length > 300)
    ) {
      throw new Error('约束（含交付物）及验收条件各最多 10 条，每条最多 300 字。');
    }
    const selection = parseModelValue(modelValue);
    return {
      goal: form.goal.trim(),
      entryKind: form.entryKind,
      constraints,
      acceptanceCriteria,
      modelMode: selection.modelMode,
      modelConnectionId: selection.modelConnectionId,
      reviewPlan,
      locale
    };
  }

  function fillManual() {
    try {
      onManual?.(form ? taskInput() : null);
      onClose();
    } catch (failure) {
      setError(failure.message);
    }
  }

  async function create() {
    const epoch = openEpochRef.current;
    setError('');
    setPhase('create');
    try {
      const input = taskInput();
      if (form.entryKind === 'CODE') {
        const fileSet = JSON.stringify(files);
        let workspace = prepared?.fileSet === fileSet ? prepared.workspace : null;
        if (!workspace) {
          workspace = await workspacesApi.fromIdea(files);
          if (epoch !== openEpochRef.current) return;
          setPrepared({ fileSet, workspace });
        }
        Object.assign(input, { workspaceId: workspace.id, fileScopes: files, writeEnabled: true });
      }
      if (form.entryKind === 'GENERAL') input.workflowTemplate = 'dual-analysis';
      const task = await tasksApi.create(input);
      if (epoch !== openEpochRef.current) return;
      onCreated?.(task.runId);
    } catch (failure) {
      if (epoch !== openEpochRef.current) return;
      setError(failure.message);
    } finally {
      if (epoch === openEpochRef.current) setPhase(null);
    }
  }

  return (
    <WorkbenchDialog
      open={open}
      title={t('idea.title')}
      subtitle={t('idea.subtitle')}
      width={720}
      footer={null}
      onCancel={() => !busy && onClose()}
    >
      <Stack spacing={2} sx={{ pt: 0.5 }}>
        <TextField
          label={t('idea.prompt')}
          placeholder={t('idea.placeholder')}
          multiline
          minRows={3}
          fullWidth
          value={idea}
          disabled={busy}
          onChange={event => {
            // 编辑文本即刻作废在途整理，迟到响应不得把新文本变回旧草稿。
            draftSeqRef.current += 1;
            setPhase(null);
            setIdea(event.target.value);
            setError('');
          }}
          slotProps={{ htmlInput: { maxLength: 2500 } }}
        />

        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ alignItems: { sm: 'center' } }}
        >
          <TextField
            select
            size="small"
            label={t('idea.mode')}
            value={mode}
            onChange={event => {
              if (event.target.value === '__configure') {
                onClose?.();
                navigate('/settings');
                return;
              }
              setMode(event.target.value);
            }}
            disabled={busy}
            sx={{ minWidth: 220 }}
          >
            <ListSubheader>{t('idea.builtInNoKey')}</ListSubheader>
            <MenuItem value="LOCAL">{t('idea.localRules')}</MenuItem>
            {legacyDeepSeek && <MenuItem value="deepseek">{t('idea.deepseekFile')}</MenuItem>}
            <ListSubheader>{t('composer.myModels')}</ListSubheader>
            {connectionList.map(connection => (
              <MenuItem key={connection.id} value={`user:${connection.id}`}>
                {connection.displayName} · {connection.modelName}
              </MenuItem>
            ))}
            <Divider />
            <MenuItem value="__configure">
              <AddRounded fontSize="small" sx={{ mr: 1 }} /> + {t('composer.configureKey')}
            </MenuItem>
          </TextField>
          <Button
            variant={form ? 'outlined' : 'contained'}
            startIcon={<AutoAwesomeOutlined />}
            loading={phase === 'draft'}
            disabled={busy || !idea.trim()}
            onClick={() => generate()}
          >
            {form ? t('idea.regenerate') : t('idea.generate')}
          </Button>
          <Button disabled={busy || stale} onClick={fillManual}>
            {form ? t('idea.fillForm') : t('idea.manual')}
          </Button>
        </Stack>
        {mode !== 'LOCAL' && (
          <Typography variant="caption" color="text.secondary">
            {t('idea.sendNote', { model: modelSelectionLabel(connections.data, mode) })}
          </Typography>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        {form && (
          <>
            <Divider />
            <Typography component="h3" sx={{ fontSize: 16, fontWeight: 500 }}>
              {t('idea.draftTitle')}
            </Typography>
            {stale && <Alert severity="info">{t('idea.stale')}</Alert>}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
              <TextField
                select
                fullWidth
                size="small"
                label={t('advanced.entry')}
                value={form.entryKind}
                disabled={busy}
                onChange={event => change('entryKind', event.target.value)}
              >
                {entries.map(value => (
                  <MenuItem key={value} value={value}>
                    {entryKindLabel(value, locale)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                fullWidth
                size="small"
                label={t('idea.executionModel')}
                value={modelValue}
                disabled={busy}
                onChange={event => {
                  if (event.target.value === '__configure') {
                    onClose?.();
                    navigate('/settings');
                    return;
                  }
                  setModelValue(event.target.value);
                }}
              >
                <ListSubheader>{t('idea.builtInModels')}</ListSubheader>
                <MenuItem value="mock">{t('composer.mockModel')}</MenuItem>
                {legacyDeepSeek && <MenuItem value="deepseek">{t('idea.deepseekFile')}</MenuItem>}
                <ListSubheader>{t('composer.myModels')}</ListSubheader>
                {connectionList.map(connection => (
                  <MenuItem key={connection.id} value={`user:${connection.id}`}>
                    {connection.displayName} · {connection.modelName}
                  </MenuItem>
                ))}
                <Divider />
                <MenuItem value="__configure">
                  <AddRounded fontSize="small" sx={{ mr: 1 }} /> + {t('composer.configureKey')}
                </MenuItem>
              </TextField>
            </Stack>
            <TextField
              label={t('idea.goal')}
              multiline
              minRows={2}
              value={form.goal}
              disabled={busy}
              slotProps={{ htmlInput: { maxLength: 500 } }}
              onChange={event => change('goal', event.target.value)}
            />

            <TextField
              label="交付物"
              value={form.deliverable}
              disabled={busy}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              onChange={event => change('deliverable', event.target.value)}
            />

            <TextField
              label="任务约束（每行一条）"
              multiline
              minRows={2}
              value={form.constraints}
              disabled={busy}
              onChange={event => change('constraints', event.target.value)}
            />

            <TextField
              label="验收条件（每行一条）"
              multiline
              minRows={3}
              value={form.acceptance}
              disabled={busy}
              onChange={event => change('acceptance', event.target.value)}
            />

            {form.assumptions.length > 0 && (
              <Box>
                <Typography variant="subtitle2">草稿假设</Typography>
                {form.assumptions.map(text => (
                  <Typography variant="body2" color="text.secondary" key={text}>
                    · {text}
                  </Typography>
                ))}
              </Box>
            )}
            {form.questions.length > 0 && (
              <Alert severity="info">
                <Typography variant="subtitle2">待确认</Typography>
                {form.questions.map(text => (
                  <Typography variant="body2" key={text}>
                    · {text}
                  </Typography>
                ))}
                <Typography variant="caption">可以补充到上方想法，重新整理。</Typography>
              </Alert>
            )}
            {form.entryKind === 'CODE' && (
              <TextField
                label="独立交付文件（每行一个）"
                multiline
                value={form.files}
                disabled={busy}
                onChange={event => change('files', event.target.value)}
                helperText="仅在从零制作时填写简单文件名。已有项目请进入完整表单选择工作区。"
              />
            )}
            {needsExistingWorkspace ? (
              <Alert severity="info">请点「填入完整表单」，选择已有工作区和授权文件。</Alert>
            ) : (
              <>
                {files.length > 0 && (
                  <Box>
                    <Typography variant="body2" sx={{ mb: 0.6 }}>
                      确认后新建独立本地工作区，并允许 Agent 写入这些文件。
                    </Typography>
                    <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5 }}>
                      {files.map((path, index) => (
                        <Chip size="small" key={`${path}:${index}`} label={path} />
                      ))}
                    </Stack>
                  </Box>
                )}
                <FormControlLabel
                  label="先审阅执行计划"
                  control={
                    <Checkbox
                      size="small"
                      checked={reviewPlan}
                      disabled={busy}
                      onChange={event => setReviewPlan(event.target.checked)}
                    />
                  }
                />

                {files.length > 0 && (
                  <Button
                    variant="outlined"
                    disabled={busy || stale}
                    onClick={() => setPlanOpen(true)}
                    sx={{ alignSelf: 'flex-start' }}
                  >
                    生成执行计划草稿
                  </Button>
                )}
                <Button
                  variant="contained"
                  sx={{ alignSelf: 'flex-start' }}
                  loading={phase === 'create'}
                  disabled={busy || stale}
                  onClick={create}
                >
                  {files.length
                    ? reviewPlan
                      ? '创建工作区并生成计划'
                      : '创建工作区并开始运行'
                    : reviewPlan
                      ? '确认并创建计划'
                      : '确认并开始运行'}
                </Button>
              </>
            )}
          </>
        )}
      </Stack>
      {planOpen && form && (
        <PlanCandidateDialog
          open
          onClose={() => setPlanOpen(false)}
          onRun={runId => onCreated?.(runId)}
          initialRunModel={modelValue}
          input={{
            goal: form.goal.trim(),
            entryKind: 'CODE',
            workspaceId: null,
            writeEnabled: true,
            readOnly: false,
            fileScopes: files,
            constraints: splitLines(form.constraints),
            acceptanceCriteria: splitLines(form.acceptance),
            deliverable: form.deliverable.trim() || null,
            modelConnectionId: null,
            planningModelMode: 'MOCK',
            locale
          }}
        />
      )}
    </WorkbenchDialog>
  );
}
