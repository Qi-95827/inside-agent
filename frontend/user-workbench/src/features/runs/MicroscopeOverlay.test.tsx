import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import MicroscopeOverlay from './MicroscopeOverlay';

function Harness({ onClose }: { onClose: () => void }) {
  const trigger = useRef<HTMLButtonElement | null>(null);
  return (
    <I18nProvider initialLocale="zh-CN">
      <button ref={trigger} data-testid="trigger">
        open
      </button>
      <MicroscopeOverlay
        open
        originRoute="/runs/r1?nodeId=n1"
        selectedNodeId="n1"
        triggerElementRef={trigger}
        onClose={onClose}
        panelP1={<div data-testid="p1-content">P1 content</div>}
        panelP2={<div data-testid="p2-content">P2 content</div>}
      />
    </I18nProvider>
  );
}

describe('MicroscopeOverlay', () => {
  it('绑定唯一 6 原语字典并冻结来源快照', () => {
    render(<Harness onClose={() => {}} />);
    expect(screen.getByTestId('microscope-overlay')).toHaveAttribute(
      'data-origin-route',
      '/runs/r1?nodeId=n1'
    );
    expect(screen.getByTestId('microscope-overlay')).toHaveAttribute('data-selected-node', 'n1');
    for (const tab of ['P1', 'P2', 'P3', 'P4', 'P5', 'P6']) {
      expect(screen.getByTestId(`microscope-tab-${tab}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('p1-content')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('microscope-tab-P2'));
    expect(screen.getByTestId('p2-content')).toBeInTheDocument();
    expect(screen.queryByTestId('microscope-p3-honest')).not.toBeInTheDocument();
  });

  it('P3/P4/P5 无数据时诚实提示未启用/未记录', () => {
    render(<Harness onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('microscope-tab-P3'));
    expect(screen.getByTestId('microscope-p3-honest')).toHaveTextContent('未上报缓存账单');
    fireEvent.click(screen.getByTestId('microscope-tab-P4'));
    expect(screen.getByTestId('microscope-p4-honest')).toHaveTextContent('M3');
    fireEvent.click(screen.getByTestId('microscope-tab-P5'));
    expect(screen.getByTestId('microscope-p5-honest')).toHaveTextContent('M4');
  });

  it('打开期间重渲染不覆写来源快照，关闭回传冻结快照', () => {
    const onClosed = vi.fn();
    const frozenRoute = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const view = render(
      <I18nProvider initialLocale="zh-CN">
        <MicroscopeOverlay
          open
          originRoute="/runs/r1?nodeId=n1#span-3"
          selectedNodeId="n1"
          canvasViewport={{ x: 1, y: 2, zoom: 1.5 }}
          onClose={() => {}}
          onClosed={onClosed}
          panelP1={<div>P1</div>}
        />
      </I18nProvider>
    );
    view.rerender(
      <I18nProvider initialLocale="zh-CN">
        <MicroscopeOverlay
          open
          originRoute="/runs/r2?nodeId=n2"
          selectedNodeId="n2"
          canvasViewport={{ x: 9, y: 9, zoom: 3 }}
          onClose={() => {}}
          onClosed={onClosed}
          panelP1={<div>P1</div>}
        />
      </I18nProvider>
    );
    expect(screen.getByTestId('microscope-overlay')).toHaveAttribute(
      'data-origin-route',
      frozenRoute
    );
    expect(screen.getByTestId('microscope-overlay')).toHaveAttribute('data-selected-node', 'n1');

    view.rerender(
      <I18nProvider initialLocale="zh-CN">
        <MicroscopeOverlay open={false} onClose={() => {}} onClosed={onClosed} />
      </I18nProvider>
    );
    expect(onClosed).toHaveBeenCalledWith(
      expect.objectContaining({
        originRoute: frozenRoute,
        selectedNodeId: 'n1',
        canvasViewport: { x: 1, y: 2, zoom: 1.5 }
      })
    );
  });

  it('Esc 仅关闭显微镜并把焦点还给触发元素', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(screen.getByTestId('trigger')).toHaveFocus();
  });
});
