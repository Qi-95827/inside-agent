import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import NodeGlassboxDialog from './NodeGlassboxDialog';
import MicroscopeOverlay from './MicroscopeOverlay';

const node = {
  id: 'node-1',
  key: 'n1',
  title: '实现',
  status: 'COMPLETED',
  sequence: 1,
  startedAt: '2026-12-09T17:00:00Z'
};

const tool = {
  id: 'tool-1',
  name: 'write_authorized_file',
  version: 1,
  status: 'SUCCEEDED',
  trace: { inputArgs: '{"path":"a.txt"}', gatewayChecks: [] }
};

const model = {
  id: 'model-1',
  name: 'mock',
  durationMs: 10,
  inputTokens: 10,
  outputTokens: 5,
  payload: { requestMessages: [], requestTools: [], responseToolCalls: [] }
};

function renderDialog(overrides: Record<string, unknown> = {}) {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <NodeGlassboxDialog
        open
        activeSection="result"
        onSectionChange={() => {}}
        onClose={() => {}}
        node={node}
        detail={{}}
        attempts={[]}
        models={[]}
        tools={[]}
        inbound={[]}
        outbound={[]}
        checks={{}}
        nodeEvents={[]}
        modelText=""
        elapsed={1200}
        hasBreakpoint={false}
        onToggleBreakpoint={() => {}}
        onOpenMicroscope={() => {}}
        {...overrides}
      />
    </I18nProvider>
  );
}

function FocusHarness({
  section,
  tools = [],
  models = []
}: {
  section: string;
  tools?: Array<Record<string, unknown>>;
  models?: Array<Record<string, unknown>>;
}) {
  const [request, setRequest] = useState<Record<string, unknown> | null>(null);
  return (
    <I18nProvider initialLocale="zh-CN">
      <NodeGlassboxDialog
        open
        activeSection={section}
        onSectionChange={() => {}}
        onClose={() => {}}
        node={node}
        detail={{}}
        attempts={[]}
        models={models}
        tools={tools}
        inbound={[]}
        outbound={[]}
        checks={{}}
        nodeEvents={[]}
        modelText=""
        elapsed={1200}
        hasBreakpoint={false}
        onToggleBreakpoint={() => {}}
        onOpenMicroscope={(value: Record<string, unknown>) => setRequest(value)}
      />
      {request && (
        <MicroscopeOverlay
          open
          onClose={() => setRequest(null)}
          initialTab={request.tab as 'P1' | 'P2'}
          sourceKind={request.sourceKind as string}
          sourceId={request.sourceId as string}
          triggerElement={request.triggerEl as HTMLElement}
          panelP1={<div data-testid="focus-p1" />}
          panelP2={<div data-testid="focus-p2" />}
        />
      )}
    </I18nProvider>
  );
}

describe('NodeGlassboxDialog · 唯一宿主委派', () => {
  it('节点显微镜按钮委派宿主，绝不自行挂载第二套显微镜', () => {
    const onOpenMicroscope = vi.fn();
    renderDialog({ onOpenMicroscope });
    fireEvent.click(screen.getByTestId('glassbox-open-microscope'));
    expect(onOpenMicroscope).toHaveBeenCalledWith(
      expect.objectContaining({
        tab: 'P1',
        sourceKind: 'node',
        sourceId: 'node-1'
      })
    );
    expect(screen.queryByTestId('microscope-overlay')).not.toBeInTheDocument();
    expect(screen.queryByTestId('floating-glass-inspector')).not.toBeInTheDocument();
  });

  it('工具调用与原语 Tab 委派准确，并携带真实调用标识', () => {
    const onOpenMicroscope = vi.fn();
    renderDialog({ activeSection: 'gateway', tools: [tool], onOpenMicroscope });
    fireEvent.click(screen.getByTestId('tool-open-microscope-tool-1'));
    expect(onOpenMicroscope).toHaveBeenCalledWith(
      expect.objectContaining({
        tab: 'P1',
        sourceKind: 'tool_call',
        sourceId: 'tool-1',
        toolCallId: 'tool-1'
      })
    );
  });

  it('模型调用委派 P2 并携带真实模型调用标识', () => {
    const onOpenMicroscope = vi.fn();
    renderDialog({ activeSection: 'llm', models: [model], onOpenMicroscope });
    fireEvent.click(screen.getByTestId('model-open-microscope-model-1'));
    expect(onOpenMicroscope).toHaveBeenCalledWith(
      expect.objectContaining({
        tab: 'P2',
        sourceKind: 'model_call',
        sourceId: 'model-1',
        modelCallId: 'model-1'
      })
    );
  });

  it('工具调用显微镜在 Esc 返回时还焦到所点调用按钮，而非标题栏按钮', async () => {
    render(<FocusHarness section="gateway" tools={[tool]} />);
    const trigger = screen.getByTestId('tool-open-microscope-tool-1');
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByTestId('microscope-overlay');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('模型调用显微镜在左缘轨返回时还焦到所点调用按钮', async () => {
    render(<FocusHarness section="llm" models={[model]} />);
    const trigger = screen.getByTestId('model-open-microscope-model-1');
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByTestId('microscope-overlay');
    fireEvent.click(screen.getByTestId('microscope-back-rail'));
    await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('英文环境显微镜按钮使用可访问的英文名称，不再硬编码中文', () => {
    render(
      <I18nProvider initialLocale="en-US">
        <NodeGlassboxDialog
          open
          activeSection="result"
          onSectionChange={() => {}}
          onClose={() => {}}
          node={node}
          detail={{}}
          attempts={[]}
          models={[]}
          tools={[]}
          inbound={[]}
          outbound={[]}
          checks={{}}
          nodeEvents={[]}
          modelText=""
          elapsed={1200}
          hasBreakpoint={false}
          onToggleBreakpoint={() => {}}
          onOpenMicroscope={() => {}}
        />
      </I18nProvider>
    );
    expect(
      screen.getByRole('button', { name: 'Open the 6-primitive microscope' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close inspection window' })).toBeInTheDocument();
  });
});
