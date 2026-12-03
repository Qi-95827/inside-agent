/**
 * 可拖拽分屏的纯函数层（Step 2C）。
 *
 * <p>把「读取 / 校验 / 写入 localStorage」与「百分比 → 面板布局映射」从组件里抽出来，
 * 这样越界自愈、损坏 JSON、`localStorage` 抛错等边界都能用内存对象直接单测，
 * 不必依赖 jsdom 的存储实现。组件只负责把这些结果交给 `react-resizable-panels`。
 */

/** 双栏比例：`[左, 右]`，单位为百分比。 */
export type PaneSizes = [number, number];

/** 两个面板的稳定 ID：同时作为库内部布局的键，禁止在组件里另起名字。 */
export const LEFT_PANEL_ID = 'wb-left';
export const RIGHT_PANEL_ID = 'wb-right';

/** 允许的总和误差：浏览器缩放与浮点换算会带来不到 1% 的偏差。 */
export const SIZE_SUM_TOLERANCE = 1;

/** 仅接受 `Storage` 的最小子集，便于单测注入内存实现。 */
export interface SizeStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 统一保留两位小数，避免 0.30000000000000004 之类的值写进存储。 */
export function roundSize(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 判断一份比例是否可用。
 *
 * <p>四条硬性条件：数值有限、两侧都不低于各自下限、总和落在 `100 ± 1` 内、
 * 且每侧都非负。任一条不满足都视为「不可用」，由调用方静默回退默认比例。
 */
export function isValidSizes(value: unknown, minSizes: PaneSizes): value is PaneSizes {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [left, right] = value;
  if (!isFiniteNumber(left) || !isFiniteNumber(right)) return false;
  if (left < 0 || right < 0) return false;
  if (left < minSizes[0] || right < minSizes[1]) return false;
  return Math.abs(left + right - 100) <= SIZE_SUM_TOLERANCE;
}

/** 安全访问 `localStorage`：隐私模式或服务端渲染下可能直接抛错。 */
export function defaultStorage(): SizeStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

/** 把存储里的原始字符串解析成比例；任何异常都回退默认值，绝不抛出。 */
export function parseStoredSizes(
  raw: string | null | undefined,
  defaultSizes: PaneSizes,
  minSizes: PaneSizes
): PaneSizes {
  if (!raw) return defaultSizes;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaultSizes;
  }
  return isValidSizes(parsed, minSizes)
    ? [roundSize(parsed[0]), roundSize(parsed[1])]
    : defaultSizes;
}

/** 读取已保存比例；存储不可用或内容不合法时静默回退默认值。 */
export function readStoredSizes(
  storageKey: string,
  defaultSizes: PaneSizes,
  minSizes: PaneSizes,
  storage: SizeStorage | null = defaultStorage()
): PaneSizes {
  if (!storage) return defaultSizes;
  try {
    return parseStoredSizes(storage.getItem(storageKey), defaultSizes, minSizes);
  } catch {
    return defaultSizes;
  }
}

/** 写入比例；写入失败只影响下次恢复，不影响当前拖拽。 */
export function writeStoredSizes(
  storageKey: string,
  sizes: PaneSizes,
  storage: SizeStorage | null = defaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey, JSON.stringify([roundSize(sizes[0]), roundSize(sizes[1])]));
  } catch {
    // 配额耗尽或隐私模式：静默忽略。
  }
}

/** 清除已保存比例（双击复位时使用）。 */
export function clearStoredSizes(
  storageKey: string,
  storage: SizeStorage | null = defaultStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(storageKey);
  } catch {
    // 同上：存储不可用不影响界面。
  }
}

/** 比例 → 库要求的 `{ panelId: 百分比 }` 映射。 */
export function sizesToLayout(sizes: PaneSizes): Record<string, number> {
  return { [LEFT_PANEL_ID]: roundSize(sizes[0]), [RIGHT_PANEL_ID]: roundSize(sizes[1]) };
}

/**
 * 库回传的布局 → 比例。
 *
 * <p>库在约束冲突时可能给出不满足下限或总和偏离的中间值；这类值不参与持久化，
 * 调用方应保留上一次的合法比例。
 */
export function layoutToSizes(
  layout: Record<string, number> | null | undefined,
  minSizes: PaneSizes
): PaneSizes | null {
  if (!layout) return null;
  const candidate: unknown = [layout[LEFT_PANEL_ID], layout[RIGHT_PANEL_ID]];
  return isValidSizes(candidate, minSizes)
    ? [roundSize(candidate[0]), roundSize(candidate[1])]
    : null;
}
