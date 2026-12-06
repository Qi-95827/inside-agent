import { useEffect, useState } from 'react';
import {
  Alert,
  Checkbox,
  Chip,
  FormControlLabel,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import WorkbenchDialog from '../../components/WorkbenchDialog';
import { agentsApi } from '../../api/agents';
import { useToast } from '../../components/ToastProvider';
import { useQueryClient } from '@tanstack/react-query';
import AgentSpecSections from './AgentSpecSections';
import ToolSpecSections from './ToolSpecSections';

const empty = {
  skill: {
    name: '',
    summary: '',
    usageNotes: '',
    inputContract: '',
    outputContract: '',
    contentMd: ''
  },
  tool: {
    name: '',
    description: '',
    executorKind: 'SEARCH',
    fileExtensions: '.jsx, .tsx',
    specProtocol: 'private-tool-v1',
    riskLevel: 'LOW',
    configJson: '',
    secretJson: '',
    secretMaskedSummary: ''
  },
  agent: {
    name: '',
    description: '',
    responsibility: '',
    outputRequirements: '',
    permissionRole: 'ANALYST',
    recommendable: true,
    modelStrategy: 'INHERIT_TASK',
    modelMode: 'mock',
    skillIds: [],
    toolIds: [],
    skillPins: {},
    toolPins: {},
    // 新建默认 v2：按白名单精确授予；编辑历史 v1 Agent 时沿用其协议，避免一次编辑就静默降权。
    specProtocol: 'private-agent-v2',
    builtinTools: [],
    mcpTools: [],
    defaultBudget: null,
    promptSections: { context: '', method: '', constraints: '', output: '' }
  }
};

const titles = {
  skill: '私有 Skill',
  tool: '私有工具',
  agent: '私有 Agent'
};

const asString = (value, fallback = '') => (typeof value === 'string' ? value : fallback);
const asList = value => (Array.isArray(value) ? [...value] : []);
const asPins = value =>
  value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};

/**
 * 纯函数：按类型归一化全部可选字段，兼容历史缺字段记录。
 *
 * <p>对话框首帧可能仍持有上一类型（Skill/Tool）的表单；这里保证任何分支读到的数组与对象都真实存在，
 * 不靠给 `.length` 加 `?.` 掩盖问题。Agent 新建默认 v2，编辑历史记录沿用其协议。
 */
export function buildInitialForm(type, initial) {
  if (type === 'tool') {
    const source = initial ?? {};
    return {
      ...empty.tool,
      ...source,
      name: asString(source.name),
      description: asString(source.description),
      executorKind: source.executorKind || 'SEARCH',
      fileExtensions: Array.isArray(source.fileExtensions)
        ? source.fileExtensions.join(', ')
        : asString(source.fileExtensions, empty.tool.fileExtensions),
      specProtocol: source.specProtocol || 'private-tool-v1',
      riskLevel: source.riskLevel || 'LOW',
      configJson: asString(source.configJson),
      // 凭据明文永不回填：保存后服务端只返回掩码摘要与版本号。
      secretJson: '',
      secretMaskedSummary: ''
    };
  }
  if (type === 'agent') {
    const source = initial ?? {};
    const prompt = source.promptSections ?? {};
    const skillPins = Object.fromEntries(
      (Array.isArray(source.skills) ? source.skills : []).map(item => [item.id, item.version])
    );
    const toolPins = Object.fromEntries(
      (Array.isArray(source.tools) ? source.tools : []).map(item => [item.id, item.version])
    );
    return {
      ...empty.agent,
      ...source,
      name: asString(source.name),
      description: asString(source.description),
      responsibility: asString(source.responsibility),
      outputRequirements: asString(source.outputRequirements),
      permissionRole: source.permissionRole || 'ANALYST',
      recommendable: source.recommendable ?? true,
      modelStrategy: source.modelStrategy || 'INHERIT_TASK',
      modelMode: source.modelMode || 'mock',
      skillIds: asList(source.skillIds ?? (source.skills ?? []).map(item => item.id)),
      toolIds: asList(source.toolIds ?? (source.tools ?? []).map(item => item.id)),
      skillPins: { ...skillPins, ...asPins(source.skillPins) },
      toolPins: { ...toolPins, ...asPins(source.toolPins) },
      specProtocol: source.specProtocol || (initial ? 'private-agent-v1' : 'private-agent-v2'),
      builtinTools: asList(source.builtinTools),
      mcpTools: asList(source.mcpTools),
      defaultBudget: source.defaultBudget ?? null,
      promptSections: {
        context: asString(prompt.context),
        method: asString(prompt.method),
        constraints: asString(prompt.constraints),
        output: asString(prompt.output)
      }
    };
  }
  const source = initial ?? {};
  return {
    ...empty.skill,
    ...source,
    name: asString(source.name),
    summary: asString(source.summary),
    usageNotes: asString(source.usageNotes),
    inputContract: asString(source.inputContract),
    outputContract: asString(source.outputContract),
    contentMd: asString(source.contentMd)
  };
}

/** Skill / 工具 / Agent 的统一编辑弹窗，保存的是可编辑草稿。 */
export default function ComponentDialog({
  open,
  type,
  initial,
  skills = [],
  tools = [],
  onClose,
  onSaved,
  onRotateSecret
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(() => buildInitialForm(type, initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    // 类型或初始记录变化时同样走归一化，绝不保留上一类型的字段形状。
    setForm(buildInitialForm(type, initial));
  }, [open, type, initial]);

  const update = (field, value) => setForm(previous => ({ ...previous, [field]: value }));
  const updateMany = patch => setForm(previous => ({ ...previous, ...patch }));

  const save = async () => {
    if (!form.name?.trim()) {
      setError('请填写名称。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (type === 'skill') {
        const payload = {
          name: form.name,
          summary: form.summary,
          usageNotes: form.usageNotes,
          inputContract: form.inputContract,
          outputContract: form.outputContract,
          contentMd: form.contentMd
        };
        if (initial?.id) await agentsApi.updateSkill(initial.id, payload);
        else await agentsApi.createSkill(payload);
      } else if (type === 'tool') {
        const isHttp = form.executorKind === 'HTTP';
        const isWrite = form.executorKind === 'WRITE';
        const payload = {
          name: form.name,
          description: form.description,
          executorKind: form.executorKind,
          fileExtensions: String(form.fileExtensions)
            .split(',')
            .map(item => item.trim())
            .filter(Boolean),
          specProtocol: isHttp || isWrite ? 'private-tool-v2' : 'private-tool-v1',
          riskLevel: form.riskLevel || 'LOW',
          configJson: isHttp ? form.configJson : null,
          // 空字符串表示「这次不改凭据」：只在真正填写时提交一次明文。
          secretJson: form.secretJson?.trim() ? form.secretJson.trim() : null,
          secretMaskedSummary: form.secretMaskedSummary?.trim()
            ? form.secretMaskedSummary.trim()
            : null
        };
        if (initial?.id) await agentsApi.updateTool(initial.id, payload);
        else await agentsApi.createTool(payload);
      } else {
        const payload = {
          name: form.name,
          description: form.description,
          responsibility: form.responsibility,
          outputRequirements: form.outputRequirements,
          permissionRole: form.permissionRole,
          recommendable: form.recommendable,
          modelStrategy: form.modelStrategy,
          modelMode: form.modelMode,
          skills: form.skillIds.map(id => ({ id, version: form.skillPins?.[id] ?? null })),
          tools: form.toolIds.map(id => ({ id, version: form.toolPins?.[id] ?? null }))
        };
        // v1 只声明旧字段：任何非 null 的 v2 字段都会让服务端把该 Agent 升级成 v2，
        // 那会改变运行期的内置工具授予，因此必须在协议为 v1 时整段省略。
        const withSpec =
          form.specProtocol === 'private-agent-v2'
            ? {
                ...payload,
                specProtocol: 'private-agent-v2',
                builtinTools: form.builtinTools ?? [],
                mcpTools: form.mcpTools ?? [],
                defaultBudget: form.defaultBudget ?? null,
                promptSections: form.promptSections ?? null
              }
            : { ...payload, specProtocol: 'private-agent-v1' };
        if (initial?.id) await agentsApi.updateAgent(initial.id, withSpec);
        else await agentsApi.createAgent(withSpec);
      }
      queryClient.invalidateQueries({ queryKey: ['my-skills'] });
      queryClient.invalidateQueries({ queryKey: ['my-tools'] });
      queryClient.invalidateQueries({ queryKey: ['my-agents'] });
      toast.success(`${titles[type]}草稿已${initial?.id ? '更新' : '创建'}`);
      onSaved?.();
      onClose();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkbenchDialog
      open={open}
      onCancel={onClose}
      onOk={save}
      confirmLoading={busy}
      okText={initial?.id ? '保存草稿' : '创建草稿'}
      width={700}
      title={`${initial?.id ? '编辑' : '新建'}${titles[type]}`}
      subtitle="保存只创建草稿；发布后版本固定，旧运行继续使用发布时的组件。"
    >
      <Stack spacing={1.75} sx={{ pt: 0.5 }}>
        {error && <Alert severity="error">{error}</Alert>}
        <TextField
          label="名称"
          size="small"
          value={form.name}
          onChange={event => update('name', event.target.value)}
          autoFocus
          slotProps={{ htmlInput: { maxLength: 80 } }}
        />

        {type === 'skill' && (
          <>
            <TextField
              label="用途摘要"
              size="small"
              value={form.summary}
              onChange={event => update('summary', event.target.value)}
              slotProps={{ htmlInput: { maxLength: 300 } }}
            />

            <TextField
              label="输入约定（可选）"
              size="small"
              multiline
              minRows={2}
              value={form.inputContract}
              onChange={event => update('inputContract', event.target.value)}
            />

            <TextField
              label="预期输出（可选）"
              size="small"
              multiline
              minRows={2}
              value={form.outputContract}
              onChange={event => update('outputContract', event.target.value)}
            />

            <TextField
              label="Markdown 指导正文"
              multiline
              minRows={8}
              value={form.contentMd}
              onChange={event => update('contentMd', event.target.value)}
              helperText="可直接粘贴 .md 内容；发布后固定为不可变版本。"
            />
          </>
        )}

        {type === 'tool' && (
          <>
            <Alert severity="info">
              只读执行器（读取 / 搜索）沿用 v1；受控写入与受控 HTTP 使用
              v2，必须声明扩展名、风险等级与冻结配置。 任何执行器都不能扩大任务与节点的授权范围。
            </Alert>
            <TextField
              label="说明"
              size="small"
              value={form.description}
              onChange={event => update('description', event.target.value)}
            />
            <ToolSpecSections
              value={form}
              onChange={updateMany}
              existingSecretVersion={initial?.secretVersion ?? null}
              existingMaskedSummary={initial?.secretMaskedSummary ?? null}
              onRotateSecret={initial?.id ? () => onRotateSecret?.(initial) : undefined}
            />
            {form.executorKind !== 'HTTP' && (
              <TextField
                label="允许的扩展名"
                size="small"
                value={form.fileExtensions}
                onChange={event => update('fileExtensions', event.target.value)}
                helperText="逗号分隔，例如 .jsx, .tsx；留空表示服从授权范围。"
              />
            )}
          </>
        )}

        {type === 'agent' && (
          <>
            <TextField
              label="简介"
              size="small"
              value={form.description}
              onChange={event => update('description', event.target.value)}
            />

            <TextField
              label="职责"
              multiline
              minRows={3}
              value={form.responsibility}
              onChange={event => update('responsibility', event.target.value)}
              helperText="装配为系统职责，不会自动授予工具。"
            />

            <TextField
              label="输出要求"
              multiline
              minRows={2}
              value={form.outputRequirements}
              onChange={event => update('outputRequirements', event.target.value)}
            />

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
              <TextField
                select
                size="small"
                label="权限角色"
                value={form.permissionRole}
                onChange={event => update('permissionRole', event.target.value)}
                sx={{ flex: 1 }}
              >
                <MenuItem value="ANALYST">分析（只读）</MenuItem>
                <MenuItem value="REVIEWER">审查（无工具）</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="模型策略"
                value={form.modelStrategy}
                onChange={event => update('modelStrategy', event.target.value)}
                sx={{ flex: 1 }}
              >
                <MenuItem value="INHERIT_TASK">继承任务模型</MenuItem>
                <MenuItem value="FIXED">固定模型</MenuItem>
              </TextField>
              {form.modelStrategy === 'FIXED' && (
                <TextField
                  select
                  size="small"
                  label="模型"
                  value={form.modelMode}
                  onChange={event => update('modelMode', event.target.value)}
                  sx={{ flex: 1 }}
                >
                  <MenuItem value="mock">模拟模型</MenuItem>
                  <MenuItem value="deepseek">DeepSeek Flash</MenuItem>
                </TextField>
              )}
            </Stack>
            <FormControlLabel
              control={
                <Checkbox
                  size="small"
                  checked={form.recommendable}
                  onChange={event => update('recommendable', event.target.checked)}
                />
              }
              label={<Typography variant="body2">允许规划器在任务勾选后推荐</Typography>}
            />

            <TextField
              select
              size="small"
              label="Skill（发布时固定版本）"
              value={form.skillIds}
              onChange={event => {
                const value = event.target.value;
                update('skillIds', value);
                setForm(previous => ({
                  ...previous,
                  skillPins: Object.fromEntries(
                    value.map(id => [id, previous.skillPins?.[id] ?? null])
                  )
                }));
              }}
              slotProps={{
                select: {
                  multiple: true,
                  renderValue: value =>
                    value
                      .map(id => skills.find(item => item.id === id)?.name || id.slice(0, 6))
                      .join('、')
                }
              }}
            >
              {skills.map(row => (
                <MenuItem key={row.id} value={row.id}>
                  <Checkbox size="small" checked={form.skillIds.includes(row.id)} />
                  <ListItemText
                    primary={`${row.name} v${form.skillPins?.[row.id] ?? row.currentVersion}`}
                    secondary={row.status}
                  />
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="只读工具（发布时固定版本）"
              value={form.toolIds}
              onChange={event => {
                const value = event.target.value;
                update('toolIds', value);
                setForm(previous => ({
                  ...previous,
                  toolPins: Object.fromEntries(
                    value.map(id => [id, previous.toolPins?.[id] ?? null])
                  )
                }));
              }}
              slotProps={{
                select: {
                  multiple: true,
                  renderValue: value =>
                    value
                      .map(id => tools.find(item => item.id === id)?.name || id.slice(0, 6))
                      .join('、')
                }
              }}
            >
              {tools.map(row => (
                <MenuItem key={row.id} value={row.id}>
                  <Checkbox size="small" checked={form.toolIds.includes(row.id)} />
                  <ListItemText
                    primary={`${row.name} v${form.toolPins?.[row.id] ?? row.currentVersion}`}
                    secondary={row.executorLabel || row.executorKind}
                  />
                </MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap' }}>
              <Chip size="small" label={`Skill ${form.skillIds.length}`} />
              <Chip size="small" label={`工具 ${form.toolIds.length}`} />
              {form.modelStrategy === 'FIXED' && (
                <Chip size="small" label={`固定 ${form.modelMode}`} />
              )}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              未选择发布版本时，保存草稿会记录当时最新版本；发布后不可修改该版本。
            </Typography>

            <AgentSpecSections value={form} onChange={updateMany} />
          </>
        )}
      </Stack>
    </WorkbenchDialog>
  );
}
