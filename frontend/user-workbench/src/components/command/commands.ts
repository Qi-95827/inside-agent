import { statusLabel } from '../../constants/labels';
import { attentionRoute } from '../../layout/attentionTasks';

/**
 * 全局命令面板的纯数据层（Step 2C）。
 *
 * <p>只做三件事：按会话能力裁剪页面导航、把已授权的任务/工作区行转成可跳转条目、
 * 以及把任何疑似凭据的文本打码。它不读 React 状态、不写存储、不发请求，
 * 因此可以用普通内存数组直接单测。
 */

export interface NavCommandSpec {
  /** i18n 键：与侧边栏完全复用同一套导航文案，避免两处口径漂移。 */
  key: string;
  path: string;
  /** 仅管理员可用的受限页面：非管理员**根本不注册**，而不是禁用或导向 403。 */
  adminOnly?: boolean;
}

/**
 * 页面导航清单。
 *
 * <p>`/monitoring` 对应后端 `AuthenticationFilter` 的管理员前缀，普通用户进去只会看到 403，
 * 因此这里按角色在注册阶段就过滤掉；其余路由对全部已登录用户可见。
 */
export const NAV_COMMANDS: NavCommandSpec[] = [
  { key: 'nav.home', path: '/' },
  { key: 'nav.runs', path: '/runs' },
  { key: 'nav.workspaces', path: '/workspaces' },
  { key: 'nav.agents', path: '/agents' },
  { key: 'nav.studio', path: '/studio' },
  { key: 'nav.evaluations', path: '/evaluations' },
  { key: 'nav.architecture', path: '/architecture' },
  { key: 'nav.settings', path: '/settings' },
  { key: 'nav.docs', path: '/docs' },
  { key: 'nav.monitoring', path: '/monitoring', adminOnly: true }
];

/** 按角色裁剪导航命令；`role` 缺失（未登录/未知）时等同普通用户。 */
export function visibleNavSpecs(role?: string | null): NavCommandSpec[] {
  const isAdmin = String(role ?? '').toUpperCase() === 'ADMIN';
  return NAV_COMMANDS.filter(spec => !spec.adminOnly || isAdmin);
}

/** 短 ID：只用于区分同名条目，不承载任何正文。 */
export function shortId(value?: string | null): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, 8) : '';
}

const MASK = '••••';
// 1. 先完整消费「Authorization + 认证方案 + 凭据值」（如 `Authorization: Bearer <token>`），
//    避免通用键值对规则只吞掉方案名 `Bearer` 而把后面的令牌原文裸露出来。
const AUTH_SCHEME_PAIR =
  /\b(authorization)\b\s*[:=]\s*(?:Bearer|Basic|Digest|Token|ApiKey|OAuth|HOBA|Mutual|Negotiate|SCRAM-SHA-256)\s+(?:"[^"\r\n]*"|'[^'\r\n]*'|\S+)/gi;
// 2. 再处理独立出现的 `Bearer <token>` / `Basic <token>` 认证段。
const BEARER_OR_BASIC = /\b(Bearer|Basic)\s+(?:"[^"\r\n]*"|'[^'\r\n]*'|[A-Za-z0-9._~+/=-]{6,})/gi;
// 3. 通用敏感键值对（支持单/双引号包裹值或连续非空白值）。
const SENSITIVE_PAIR =
  /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|cookie|password|passwd|secret|authorization|credentials?)\b\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|\S+)/gi;
// 4. 常见裸令牌前缀（OpenAI sk- / GitHub ghp_/gho_/ghu_ / Slack xox*）。
const KNOWN_SECRET_PREFIX =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pou]_[A-Za-z0-9]{8,}|xox[baprs]-[A-Za-z0-9-]{8,})\b/g;

/**
 * 疑似凭据打码。
 *
 * <p>命令面板只展示任务标题与分支名，本身不读取任何凭据字段；但标题与分支名是自由文本，
 * 用户可能把 `Authorization: Bearer ...`、`token=...` 等粘贴进去。
 * 替换顺序严格从「带认证方案的多词组合」到「独立方案」再到「通用键值对与裸前缀」，
 * 保证认证头后的令牌正文不会漏网，同时结果幂等。
 */
export function maskSensitive(text: string): string {
  return String(text ?? '')
    .replace(AUTH_SCHEME_PAIR, (_match, header: string) => `${header}: ${MASK}`)
    .replace(BEARER_OR_BASIC, (_match, scheme: string) => `${scheme} ${MASK}`)
    .replace(SENSITIVE_PAIR, (_match, name: string) => `${name}: ${MASK}`)
    .replace(KNOWN_SECRET_PREFIX, MASK);
}

/** 单行化 + 超长截断：命令面板只放一行标题，不铺开正文。 */
export function compactText(text: string, limit = 72): string {
  const single = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!single) return '';
  return single.length > limit ? `${single.slice(0, limit)}…` : single;
}

export interface TaskCommandItem {
  id: string;
  title: string;
  meta: string;
  route: string;
  /** 参与搜索的隐藏文本：标题 + 状态 + 短 ID。 */
  search: string;
}

export interface TaskCommandRow {
  id?: string | null;
  runId?: string | null;
  goal?: string | null;
  status?: string | null;
  taskStatus?: string | null;
  archived?: boolean | null;
}

/**
 * 任务行 → 命令条目。
 *
 * <p>只读取 `goal`（标题）、`taskStatus || status`（状态）、`runId/id`（跳转与短 ID）与 `archived`；
 * 已归档任务不进入面板。缺 `runId` 时复用 `attentionRoute` 回退 `/runs`，不会拼出 `/runs/undefined`。
 */
export function taskCommandItems(
  rows: TaskCommandRow[] | null | undefined,
  fallbackTitle: string,
  locale?: string,
  limit = 12
): TaskCommandItem[] {
  const items: TaskCommandItem[] = [];
  for (const row of rows ?? []) {
    if (!row || row.archived) continue;
    const taskId = typeof row.id === 'string' && row.id ? row.id : '';
    if (!taskId) continue;
    const rawTitle = compactText(maskSensitive(row.goal ?? '')) || fallbackTitle;
    const status = statusLabel(row.taskStatus || row.status || '', locale);
    const id = shortId(taskId);
    items.push({
      id: `task:${taskId}`,
      title: rawTitle,
      meta: id ? `${status} · ${id}` : status,
      route: attentionRoute(row.runId),
      search: `${rawTitle} ${status} ${id}`
    });
    if (items.length >= limit) break;
  }
  return items;
}

export interface WorkspaceCommandRow {
  id?: string | null;
  branchName?: string | null;
  repositoryPath?: string | null;
}

export interface WorkspaceCommandItem {
  id: string;
  title: string;
  meta: string;
  route: string;
  search: string;
}

/**
 * 工作区行 → 命令条目。
 *
 * <p>只展示分支名与短 ID：**不展示、不缓存仓库绝对路径**，路径只在后端与本页面内使用。
 */
export function workspaceCommandItems(
  rows: WorkspaceCommandRow[] | null | undefined,
  fallbackTitle: string,
  limit = 12
): WorkspaceCommandItem[] {
  const items: WorkspaceCommandItem[] = [];
  for (const row of rows ?? []) {
    if (!row) continue;
    const workspaceId = typeof row.id === 'string' && row.id ? row.id : '';
    if (!workspaceId) continue;
    const branch = compactText(maskSensitive(row.branchName ?? ''), 48);
    const title = branch || fallbackTitle;
    const id = shortId(workspaceId);
    items.push({
      id: `workspace:${workspaceId}`,
      title,
      meta: id ? `#${id}` : '',
      route: `/workspaces?id=${encodeURIComponent(workspaceId)}`,
      search: `${title} ${id}`
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** 触发新建任务的既有深链：与侧边栏「新建任务」走同一条聚焦路径。 */
export const NEW_TASK_PATH = '/?new=1';
