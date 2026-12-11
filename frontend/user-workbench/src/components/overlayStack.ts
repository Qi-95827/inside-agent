/**
 * 轻量浮层栈：只维护打开顺序与触发元素，不渲染任何 UI。
 *
 * <p>上层浮层（如 ⌘K 命令面板）关闭时只归还自己的焦点；下层浮层必须继续打开。
 * 每个接入组件都在 `useEffect` cleanup 中 `pop(id)`，组件卸载不会留下幽灵栈顶。
 */
/**
 * 浮层容器来源：可传真实元素、React ref 对象或 getter。
 *
 * <p>MUI Dialog/Drawer 的纸面节点由 Portal 在后续提交挂载；若在打开瞬间拷贝
 * {@code ref.current}，栈项会永久保存 null。因此这里只保存容器源，关闭还焦时再实时求值。
 */
export type OverlayContainerSource =
  HTMLElement | { current: HTMLElement | null } | (() => HTMLElement | null) | null;

export type OverlayEntry = {
  id: string;
  triggerEl: HTMLElement | null;
  /** 浮层自身的可聚焦容器来源；上层关闭时优先在容器内找回退目标，而不是跳回背景触发按钮。 */
  container: OverlayContainerSource;
};

const stack: OverlayEntry[] = [];

function normalizedTrigger(triggerEl?: HTMLElement | null): HTMLElement | null {
  if (triggerEl) return triggerEl;
  if (typeof document === 'undefined') return null;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (active === document.body || active === document.documentElement) return null;
  return active;
}

export function push(
  id: string,
  triggerEl?: HTMLElement | null,
  containerEl?: OverlayContainerSource
): void {
  const next = {
    id,
    triggerEl: normalizedTrigger(triggerEl),
    container: containerEl ?? null
  };
  const existing = stack.findIndex(entry => entry.id === id);
  if (existing >= 0) stack.splice(existing, 1);
  stack.push(next);
}

/** 在还焦瞬间实时解析容器；Portal 尚未挂载时返回 null，而不是冻结旧快照。 */
export function resolveContainer(entry: OverlayEntry | null | undefined): HTMLElement | null {
  const source = entry?.container;
  if (!source) return null;
  if (typeof source === 'function') return source();
  if (typeof HTMLElement !== 'undefined' && source instanceof HTMLElement) return source;
  return 'current' in source ? (source.current ?? null) : (source as HTMLElement);
}

export function pop(id: string): void {
  const index = stack.findIndex(entry => entry.id === id);
  if (index >= 0) stack.splice(index, 1);
}

export function isTop(id: string): boolean {
  return stack.length > 0 && stack[stack.length - 1].id === id;
}

export function top(): OverlayEntry | null {
  return stack.length > 0 ? stack[stack.length - 1] : null;
}

/** 指定浮层下方最近的触发控件；用于把焦点还给“打开命令面板前的那个按钮”。 */
export function triggerBelow(id: string): HTMLElement | null {
  const index = stack.findIndex(entry => entry.id === id);
  if (index <= 0) return null;
  return stack[index - 1].triggerEl;
}

export function depth(): number {
  return stack.length;
}

/** 仅测试与完整卸载时使用；生产组件必须各自 cleanup。 */
export function reset(): void {
  stack.length = 0;
}
