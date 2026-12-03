/**
 * 类型化的事件提示通道。
 *
 * <p>`ToastProvider` 已迁移为 `.tsx` 并导出 `ToastApi`，这里只做一次转发，
 * 保持既有调用点的导入路径 `components/useToastMessage` 与导出名完全不变。
 */
export { useToast as useToastMessage } from './ToastProvider';
export type { ToastApi } from './ToastProvider';
