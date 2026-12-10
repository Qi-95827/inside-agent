import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import FloatingGlassInspector from './FloatingGlassInspector';

function renderInspector() {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <FloatingGlassInspector open>
        <div data-testid="embedded-node-inspector">真实节点检视器</div>
      </FloatingGlassInspector>
    </I18nProvider>
  );
}

describe('FloatingGlassInspector', () => {
  it('桌面 ≥760px 使用浮空壳承载真实节点检视器，不复制第二套逻辑', () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    renderInspector();
    expect(screen.getByTestId('floating-glass-inspector-shell')).toBeInTheDocument();
    expect(screen.getByTestId('floating-glass-inspector')).toHaveAttribute(
      'data-variant',
      'floating'
    );
    expect(screen.getByTestId('embedded-node-inspector')).toBeInTheDocument();
  });

  it('关闭时不渲染任何检视面', () => {
    render(
      <I18nProvider initialLocale="zh-CN">
        <FloatingGlassInspector open={false}>
          <div data-testid="embedded-node-inspector" />
        </FloatingGlassInspector>
      </I18nProvider>
    );
    expect(screen.queryByTestId('floating-glass-inspector')).not.toBeInTheDocument();
  });
});
