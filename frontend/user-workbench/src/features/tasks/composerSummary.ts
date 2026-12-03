/**
 * 首页任务编写区的纯展示推导逻辑。
 *
 * <p>这里刻意不引入 React 与 MUI：授权摘要与「已调整项」计数都必须能脱离组件单测，
 * 且摘要只能来自真正会提交给服务端的那份载荷，避免界面承诺与实际写入范围不一致。
 */

import { splitLines } from '../../utils/format';

/** 三档授权模式；与 `WorkspaceAuthorizationBar` 的 ToggleButton 取值完全一致。 */
export const SCOPE_WORKSPACE = 'WORKSPACE';
export const SCOPE_DIRECTORY = 'DIRECTORY';
export const SCOPE_FILES = 'FILES';
export type ScopeMode = typeof SCOPE_WORKSPACE | typeof SCOPE_DIRECTORY | typeof SCOPE_FILES;

/** 后端 Bug 模拟入口的默认样例编号；用户未改动时不计入「高级已调整项」。 */
export const DEFAULT_BUG_ID = 'MOCK-PY-001';

/** 高级面板里可计数的 8 个数值限额。 */
export const ADVANCED_LIMIT_KEYS = [
  'rounds',
  'tools',
  'perTool',
  'seconds',
  'maxAgentRounds',
  'maxAgentTools',
  'tokenLimit',
  'identicalLimit'
] as const;

/** 只声明推导需要的字段，避免把整个草稿类型硬绑到跨模块契约上。 */
export interface ComposerDraftLike {
  entryKind?: string;
  workspaceId?: string;
  writeEnabled?: boolean;
  memoryEnabled?: boolean;
  authMode?: string;
  directories?: string;
  exclusions?: string;
  fileScopes?: string;
  workflowTemplate?: string | null;
  scenario?: string;
  reviewPlan?: boolean;
  maxCost?: string;
  constraints?: string;
  acceptance?: string;
  bugId?: string | null;
  roleBudgets?: Record<string, unknown>;
  toolBudgets?: Record<string, unknown>;
  nodeBudgets?: Record<string, unknown>;
  rounds?: string;
  tools?: string;
  perTool?: string;
  seconds?: string;
  maxAgentRounds?: string;
  maxAgentTools?: string;
  tokenLimit?: string;
  identicalLimit?: string;
}

export interface WorkspaceSummaryInput {
  branchName?: string | null;
  repositoryPath?: string | null;
}

export interface ScopePayload {
  fileScopes: string[] | null;
  directoryScopes: string[] | null;
  excludedPaths: string[] | null;
}

/**
 * 把三档授权模式翻译成创建任务请求体（与 `POST /api/tasks` 字段一一对应）。
 *
 * <p>整个工作区固定发送 `directoryScopes: ['.']` 与空文件列表，由服务端展开并排除噪音目录；
 * 未选工作区时三项都发 `null`，不制造“授权了空范围”的假象。
 */
export function scopePayload(draft: ComposerDraftLike): ScopePayload {
  if (!draft.workspaceId) return { fileScopes: null, directoryScopes: null, excludedPaths: null };
  if (draft.authMode === SCOPE_DIRECTORY) {
    return {
      fileScopes: [],
      directoryScopes: splitLines(draft.directories ?? ''),
      excludedPaths: splitLines(draft.exclusions ?? '')
    };
  }
  if (draft.authMode === SCOPE_FILES) {
    return {
      fileScopes: splitLines(draft.fileScopes ?? ''),
      directoryScopes: [],
      excludedPaths: []
    };
  }
  return { fileScopes: [], directoryScopes: ['.'], excludedPaths: [] };
}

export interface WorkspaceScopeSummary {
  hasWorkspace: boolean;
  workspaceId: string;
  workspaceName: string;
  /** 与提交体同源的写权限：`Boolean(draft.workspaceId && draft.writeEnabled)`。 */
  writeEnabled: boolean;
  mode: ScopeMode;
  directoryCount: number;
  exclusionCount: number;
  fileCount: number;
  /** 目录/文件模式但清单为空：此时提交会被拒绝。 */
  pending: boolean;
  /** 供界面直接取用的语义键与参数（纯函数不做翻译，保证中英一致）。 */
  scopeKey: string;
  scopeParams: { count: number; excluded: number };
  writeModeKey: string;
}

function normalizeMode(mode: string | undefined): ScopeMode {
  if (mode === SCOPE_DIRECTORY || mode === SCOPE_FILES) return mode;
  return SCOPE_WORKSPACE;
}

/**
 * 由真实提交值推导当前授权边界。
 *
 * <p>禁止按入口类型写死文案：`CODE` 默认可写被手动关掉、`GENERAL` 手动打开写入，
 * 摘要都必须立刻反映；目录/文件数量直接来自 `scopePayload` 同源的 `splitLines` 结果。
 */
export function summarizeWorkspaceScope(
  draft: ComposerDraftLike,
  workspace?: WorkspaceSummaryInput | null
): WorkspaceScopeSummary {
  const hasWorkspace = Boolean(draft.workspaceId);
  const writeEnabled = Boolean(draft.workspaceId && draft.writeEnabled);
  const mode = normalizeMode(draft.authMode);
  const payload = scopePayload(draft);

  const directoryCount = mode === SCOPE_DIRECTORY ? (payload.directoryScopes?.length ?? 0) : 0;
  const exclusionCount = mode === SCOPE_DIRECTORY ? (payload.excludedPaths?.length ?? 0) : 0;
  const fileCount = mode === SCOPE_FILES ? (payload.fileScopes?.length ?? 0) : 0;

  let scopeKey = 'composer.scopeSummary.noWorkspace';
  let pending = false;
  if (hasWorkspace) {
    if (mode === SCOPE_DIRECTORY) {
      pending = directoryCount === 0;
      if (pending) scopeKey = 'composer.scopeSummary.directoriesPending';
      else if (exclusionCount > 0) scopeKey = 'composer.scopeSummary.directoriesWithExclusions';
      else scopeKey = 'composer.scopeSummary.directories';
    } else if (mode === SCOPE_FILES) {
      pending = fileCount === 0;
      scopeKey = pending ? 'composer.scopeSummary.filesPending' : 'composer.scopeSummary.files';
    } else {
      scopeKey = 'composer.scopeSummary.workspace';
    }
  }

  return {
    hasWorkspace,
    workspaceId: draft.workspaceId ?? '',
    workspaceName: workspace?.branchName ?? '',
    writeEnabled,
    mode,
    directoryCount,
    exclusionCount,
    fileCount,
    pending,
    scopeKey,
    scopeParams: {
      count: mode === SCOPE_FILES ? fileCount : directoryCount,
      excluded: exclusionCount
    },
    writeModeKey: writeEnabled ? 'composer.scopeSummary.writeOn' : 'composer.scopeSummary.writeOff'
  };
}

function isFilled(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasEntries(value: Record<string, unknown> | undefined): boolean {
  return Boolean(value && Object.keys(value).length > 0);
}

/**
 * 统计高级面板里被用户改动过的字段数量，用于「已调整 N 项」徽标。
 *
 * <p>只统计与默认值不同的字段；折叠/展开本身不是改动，不会影响计数。
 */
export function countCustomizedAdvancedFields(draft: ComposerDraftLike): number {
  let count = 0;
  if (draft.workflowTemplate) count += 1;
  if (draft.scenario && draft.scenario !== 'normal') count += 1;
  if (draft.reviewPlan === false) count += 1;
  for (const key of ADVANCED_LIMIT_KEYS) {
    if (isFilled(draft[key])) count += 1;
  }
  if (isFilled(draft.maxCost)) count += 1;
  if (isFilled(draft.constraints)) count += 1;
  if (isFilled(draft.acceptance)) count += 1;
  if (hasEntries(draft.roleBudgets)) count += 1;
  if (hasEntries(draft.toolBudgets)) count += 1;
  if (hasEntries(draft.nodeBudgets)) count += 1;
  if (draft.entryKind === 'BUG' && isFilled(draft.bugId) && draft.bugId !== DEFAULT_BUG_ID) {
    count += 1;
  }
  return count;
}
