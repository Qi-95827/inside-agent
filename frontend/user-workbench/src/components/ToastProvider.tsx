import { createContext, useContext, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Toaster, toast as sonnerToast } from 'sonner';

/** 提示级别：与既有 `Alert` 的四档保持一致。 */
export type ToastSeverity = 'success' | 'error' | 'warning' | 'info';

/** 对外暴露的提示 API；`useToastMessage` 的 `ToastApi` 与本形状完全一致。 */
export interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
}

/** 主题预留：Phase 3A 接入双主题后由上层传入实际模式。 */
export type ToastTheme = 'light' | 'dark' | 'system';

export interface ToastProviderProps {
  children: ReactNode;
  /** 默认跟随当前浅色主题；Phase 3A 接入 `ThemeModeProvider` 后改为透传其模式。 */
  theme?: ToastTheme;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * 确定性提示 ID：级别 + 文案。
 *
 * <p>同一级别、同一文案反复出现时复用同一个 ID，`sonner` 会原地更新而不是再叠一层，
 * 高频重复报错不会刷屏；不同文案或不同级别仍然正常堆叠。
 */
export function toastId(severity: ToastSeverity, message: string): string {
  return `${severity}:${message}`;
}

/**
 * 全站唯一通知通道（Step 2C，基于 `sonner`）。
 *
 * <p>契约与旧的 Snackbar 版本 100% 兼容：`useToast()` 在 Provider 外调用仍然直接抛错，
 * 四类方法收到空文案时静默忽略。差异只有呈现层——右下角阻尼堆叠、可手动关闭、
 * 支持同文案去重。
 */
export function ToastProvider({ children, theme = 'light' }: ToastProviderProps) {
  const api = useMemo<ToastApi>(() => {
    const push = (severity: ToastSeverity) => (message: string) => {
      // 空串与纯空白都视为“没有内容”：不弹空壳提示，也不占用去重 ID。
      const text = typeof message === 'string' ? message.trim() : message;
      if (!text) return;
      sonnerToast[severity](text, { id: toastId(severity, text) });
    };
    return {
      success: push('success'),
      error: push('error'),
      warning: push('warning'),
      info: push('info')
    };
  }, []);

  useEffect(
    () => () => {
      // `sonner` 的队列是模块级单例：组件卸载后必须清空，
      // 否则旧提示会残留到下一次挂载（单测里会污染后续用例）。
      sonnerToast.dismiss();
    },
    []
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <Toaster position="bottom-right" richColors closeButton theme={theme} />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast 必须在 ToastProvider 内使用');
  return context;
}
