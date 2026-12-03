/**
 * 左侧导航的本地界面偏好。
 *
 * <p>这里只持久化两个布尔开关，且所有 `localStorage` 访问都必须可失败：
 * 隐私模式、配额耗尽、被浏览器策略禁用时读不到值，只能回退默认值，
 * 绝不允许因为偏好读不出来就让导航不可用；历史脏值（例如 `'true'`、空串）同样按默认值处理。
 */

/** 侧栏是否折叠为 64px 迷你模式；默认展开。 */
export const SIDEBAR_COLLAPSED_KEY = 'wb.ui.sidebarCollapsed';
/** 「内核与实验室」分组是否由用户手动展开；默认收起。 */
export const NAV_LAB_OPEN_KEY = 'wb.ui.navLabOpen';

/** 只依赖 getItem/setItem，便于单测注入内存实现。 */
export type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

function resolveStorage(storage?: PreferenceStorage | null): PreferenceStorage | null {
  if (storage) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function readFlag(key: string, fallback: boolean, storage?: PreferenceStorage | null): boolean {
  const target = resolveStorage(storage);
  if (!target) return fallback;
  try {
    const raw = target.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean, storage?: PreferenceStorage | null): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.setItem(key, value ? '1' : '0');
  } catch {
    // 写入失败只影响下次启动的恢复值，不阻断本次交互。
  }
}

/** 读取侧栏折叠态；缺失、非法值或存储异常一律回退为展开。 */
export function readSidebarCollapsed(storage?: PreferenceStorage | null): boolean {
  return readFlag(SIDEBAR_COLLAPSED_KEY, false, storage);
}

/** 持久化侧栏折叠态。 */
export function writeSidebarCollapsed(
  collapsed: boolean,
  storage?: PreferenceStorage | null
): void {
  writeFlag(SIDEBAR_COLLAPSED_KEY, collapsed, storage);
}

/** 读取「内核与实验室」展开态；缺失、非法值或存储异常一律回退为收起。 */
export function readNavLabOpen(storage?: PreferenceStorage | null): boolean {
  return readFlag(NAV_LAB_OPEN_KEY, false, storage);
}

/** 持久化「内核与实验室」展开态。 */
export function writeNavLabOpen(open: boolean, storage?: PreferenceStorage | null): void {
  writeFlag(NAV_LAB_OPEN_KEY, open, storage);
}
