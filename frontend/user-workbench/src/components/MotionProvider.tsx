import type { ReactNode } from 'react';
import { domAnimation, LazyMotion, MotionConfig } from 'motion/react';

export interface MotionProviderProps {
  children: ReactNode;
}

/**
 * 全站动效根封装（Step 2C）。
 *
 * <p>三条硬约束：
 * ① `LazyMotion features={domAnimation}` 只加载 DOM 动画特性，避免把整包 `motion` 打进首屏；
 * ② `strict` 模式下只有 `m.*` 组件可用，误用全量 `motion.*` 会立即报错，从机制上防止包体回涨；
 * ③ `MotionConfig reducedMotion="user"` 让系统「减少动态效果」开关自动降级为瞬切。
 *
 * <p>业务组件禁止直接 `import` `motion/react` 的 `motion`，一律走本 Provider + `m.*`。
 */
export default function MotionProvider({ children }: MotionProviderProps) {
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}
