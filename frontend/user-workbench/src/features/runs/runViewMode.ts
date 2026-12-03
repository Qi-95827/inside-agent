/**
 * 运行详情页三档视角（L1 简洁 / L2 过程透视 / L3 工程调试）的纯状态逻辑。
 *
 * <p>把「档位 → 可见 Tab」「降档收敛」「深链一次性升档」「双入口断点权限」全部收成纯函数，
 * 组件只负责把它们接到 React 状态上；这样跨视角状态机可以被单测逐条覆盖，而不必渲染整页。
 */

/** 三档视角，顺序即升档方向。 */
export const RUN_VIEW_MODES = ['simple', 'inspect', 'debug'] as const;
export type RunViewMode = (typeof RUN_VIEW_MODES)[number];

/** 用户偏好的本地存储键；深链升档只写内存态，绝不覆盖它。 */
export const RUN_VIEW_MODE_STORAGE_KEY = 'wb.ui.runViewMode';
export const DEFAULT_RUN_VIEW_MODE: RunViewMode = 'simple';

/** 运行页的 6 个既有视图 Tab（顺序与 Phase 1 之前保持一致）。 */
export const RUN_TABS = ['flow', 'replay', 'timeline', 'compare', 'output', 'list'] as const;
export type RunTab = (typeof RUN_TABS)[number];

const MODE_RANK: Record<RunViewMode, number> = { simple: 0, inspect: 1, debug: 2 };

/** 每档可见 Tab：L1 只看流程与交付，L2 增开对照，L3 全开。 */
const VISIBLE_TABS: Record<RunViewMode, readonly RunTab[]> = {
  simple: ['flow', 'output'],
  inspect: ['flow', 'output', 'compare'],
  debug: [...RUN_TABS]
};

/** 玻璃盒 6 个分区；其中 3 个属于工程证据，需要 L3 才能完整呈现。 */
export const GLASSBOX_SECTIONS = ['react', 'result', 'handoff', 'gateway', 'llm', 'assembly'];
const DEBUG_GLASSBOX_SECTIONS = new Set(['llm', 'gateway', 'assembly']);

/** 只依赖 getItem/setItem，便于单测注入内存实现。 */
export type RunViewModeStorage = Pick<Storage, 'getItem' | 'setItem'>;

function resolveStorage(storage?: RunViewModeStorage | null): RunViewModeStorage | null {
  if (storage) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** 非法值一律回退到默认档位，绝不把未知字符串当成视角使用。 */
export function normalizeRunViewMode(value: unknown): RunViewMode {
  return RUN_VIEW_MODES.includes(value as RunViewMode)
    ? (value as RunViewMode)
    : DEFAULT_RUN_VIEW_MODE;
}

/** 读取用户上次手动选择的档位；缺失、非法或存储异常时回退 `simple`。 */
export function readRunViewMode(storage?: RunViewModeStorage | null): RunViewMode {
  const target = resolveStorage(storage);
  if (!target) return DEFAULT_RUN_VIEW_MODE;
  try {
    return normalizeRunViewMode(target.getItem(RUN_VIEW_MODE_STORAGE_KEY));
  } catch {
    return DEFAULT_RUN_VIEW_MODE;
  }
}

/** 持久化用户手动选择的档位；写入失败只影响下次启动，不阻断交互。 */
export function writeRunViewMode(mode: RunViewMode, storage?: RunViewModeStorage | null): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.setItem(RUN_VIEW_MODE_STORAGE_KEY, normalizeRunViewMode(mode));
  } catch {
    // 忽略：偏好写不进去时本次会话仍然按用户选择工作。
  }
}

/** 当前档位可见的 Tab 列表（返回值是新数组，调用方可安全排序或断言）。 */
export function visibleTabsForMode(mode: RunViewMode): RunTab[] {
  return [...VISIBLE_TABS[normalizeRunViewMode(mode)]];
}

/** 某个 Tab 是否属于该档位可见集合。 */
export function isTabVisible(mode: RunViewMode, tab: RunTab): boolean {
  return VISIBLE_TABS[normalizeRunViewMode(mode)].includes(tab);
}

/** 降档/换档后的 Tab 收敛：仍合法则保留，越界立即回退 `flow`，避免 MUI Tabs 非法值。 */
export function ensureValidTab(tab: RunTab, mode: RunViewMode): RunTab {
  return isTabVisible(mode, tab) ? tab : 'flow';
}

/** 取两个档位中更高的一档；用于深链"只升不降"与页内快捷跳转。 */
export function highestRunViewMode(left: RunViewMode, right: RunViewMode): RunViewMode {
  return MODE_RANK[normalizeRunViewMode(left)] >= MODE_RANK[normalizeRunViewMode(right)]
    ? normalizeRunViewMode(left)
    : normalizeRunViewMode(right);
}

/** 页内按钮要打开某个 Tab 时，能容纳它的最低档位。 */
export function minimumModeForTab(tab: RunTab): RunViewMode {
  if (tab === 'compare') return 'inspect';
  if (tab === 'replay' || tab === 'timeline' || tab === 'list') return 'debug';
  return 'simple';
}

/**
 * 深链一次性升档目标。
 *
 * <p>`llm` / `gateway` / `assembly` 需要 L3；`react` / `result` / `handoff` 与仅 `nodeId` 只需 L2；
 * 未知 `glassbox` 按 `result` 回退。没有目标节点时不升档（等待节点出现的逻辑在页面里）。
 */
export function resolveDeepLinkMode(
  nodeId?: string | null,
  glassbox?: string | null
): RunViewMode | null {
  if (!nodeId) return null;
  const rawSection = glassbox ?? null;
  const section = rawSection
    ? GLASSBOX_SECTIONS.includes(rawSection)
      ? rawSection
      : 'result'
    : null;
  if (section && DEBUG_GLASSBOX_SECTIONS.has(section)) return 'debug';
  return 'inspect';
}

export interface BreakpointPolicy {
  visible: boolean;
  canAdd: boolean;
  canRemove: boolean;
}

/**
 * 双入口（右侧检查器与全屏玻璃盒）统一的断点权限。
 *
 * <p>L1/L2 只允许取消既有断点，未设断点的节点两处都隐藏入口，杜绝从弹窗绕过档位新增断点；
 * L3 完全放开。返回全新对象，调用方可直接作为 props 传递。
 */
export function resolveBreakpointPolicy(
  mode: RunViewMode,
  hasBreakpoint: boolean
): BreakpointPolicy {
  const normalized = normalizeRunViewMode(mode);
  if (normalized === 'debug') {
    return { visible: true, canAdd: true, canRemove: true };
  }
  if (hasBreakpoint) {
    return { visible: true, canAdd: false, canRemove: true };
  }
  return { visible: false, canAdd: false, canRemove: false };
}
