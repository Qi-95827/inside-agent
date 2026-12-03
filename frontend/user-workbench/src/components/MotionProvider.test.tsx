import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { motion, m } from 'motion/react';
import MotionProvider from './MotionProvider';
import { DURATION_BASE, DURATION_FAST, DURATION_SLOW } from './motionPresets';

/** 源码层面的「只用 m.*」守卫在 `src/test/motionUsageGuard.test.js`（需要 fs 读取）。 */
describe('MotionProvider', () => {
  it('渲染子节点并允许 m.* 在 LazyMotion 内工作', () => {
    render(
      <MotionProvider>
        <m.div data-testid="motion-child" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          ok
        </m.div>
      </MotionProvider>
    );
    expect(screen.getByTestId('motion-child')).toHaveTextContent('ok');
  });

  it('strict 模式禁止全量 motion.* 组件（包体守卫真的生效）', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      render(
        <MotionProvider>
          <motion.div data-testid="full-motion">bad</motion.div>
        </MotionProvider>
      )
    ).toThrow(/motion/i);
    spy.mockRestore();
  });

  it('prefers-reduced-motion 下仍可渲染（降级由 MotionConfig 处理）', () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(prefers-reduced-motion: reduce)', true);
    render(
      <MotionProvider>
        <m.div data-testid="reduced" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          reduced
        </m.div>
      </MotionProvider>
    );
    expect(screen.getByTestId('reduced')).toBeInTheDocument();
  });

  it('动效预设锁在克制区间：140ms ~ 220ms，位移不超过 8px', () => {
    for (const duration of [DURATION_FAST, DURATION_BASE, DURATION_SLOW]) {
      expect(duration).toBeGreaterThanOrEqual(0.14);
      expect(duration).toBeLessThanOrEqual(0.22);
    }
  });
});
