import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import StudioPage from './StudioPage';
import { emptyDraft } from './studioDraft';
import type { StudioDraft, StudioEdge, StudioNode } from '../../types/studio';
import { queryClient } from '../../app/queryClient';
import { I18nProvider } from '../../i18n/I18nProvider';

const node = (key: string): StudioNode => ({
  key,
  label: key.toUpperCase(),
  semanticRole: 'WORKER',
  agentKind: 'coder',
  definitionId: 'builtin:coder',
  definitionVersion: 1,
  readPatterns: [],
  writePatterns: [],
  outputs: [],
  budget: null,
  modelOverride: null,
  breakpointBefore: false,
  posX: 0,
  posY: 0
});

const blueprint = {
  id: 'bp-keyboard',
  name: '键盘蓝图',
  status: 'PUBLISHED',
  currentVersion: 1,
  draftSha256: 'sha-keyboard',
  draft: {
    ...emptyDraft(),
    name: '键盘蓝图',
    nodes: [node('a'), node('b')]
  }
};

const blueprintsMock = vi.fn();
const blueprintMock = vi.fn();
const validateMock = vi.fn();
const updateMock = vi.fn();

vi.mock('../../api/studio', () => ({
  studioApi: {
    blueprints: (...args: unknown[]) => blueprintsMock(...args),
    blueprint: (...args: unknown[]) => blueprintMock(...args),
    validate: (...args: unknown[]) => validateMock(...args),
    update: (...args: unknown[]) => updateMock(...args),
    create: vi.fn(),
    publish: vi.fn(),
    archive: vi.fn(),
    versions: vi.fn(),
    launch: vi.fn()
  },
  privateStudioApi: { agents: vi.fn().mockResolvedValue([]), tools: vi.fn().mockResolvedValue([]) }
}));

vi.mock('../../hooks/useModelConnections', () => ({
  useModelConnections: () => ({ data: { connections: [] } })
}));
vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => undefined }));
vi.mock('../../components/useToastMessage', () => ({
  useToastMessage: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() })
}));
vi.mock('./StudioCanvas', () => ({
  default: ({
    draft,
    onSelectNode
  }: {
    draft: StudioDraft;
    onSelectNode: (key: string | null) => void;
  }) => (
    <div data-testid="studio-canvas">
      {draft.nodes.map((item: StudioNode) => (
        <button
          key={item.key}
          type="button"
          data-testid={`canvas-node-${item.key}`}
          onClick={() => onSelectNode(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}));
vi.mock('./StudioInspector', () => ({
  default: ({ node: selected, draft }: { node: StudioNode | null; draft: StudioDraft }) => (
    <div
      data-testid="studio-inspector"
      data-selected={selected?.key ?? ''}
      data-edges={draft.edges.map((edge: StudioEdge) => `${edge.from}->${edge.to}`).join(',')}
    />
  )
}));
vi.mock('./LaunchDialog', () => ({ default: () => null }));
vi.mock('./VersionListDialog', () => ({ default: () => null }));

function renderPage() {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter>
          <StudioPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
}

async function openBlueprint() {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: '打开' }));
  return { user, canvas: await screen.findByTestId('studio-canvas-focus') };
}

describe('Studio 键盘只作用于画布焦点范围', () => {
  beforeEach(() => {
    queryClient.clear();
    blueprintsMock.mockResolvedValue([blueprint]);
    blueprintMock.mockResolvedValue(blueprint);
    validateMock.mockResolvedValue({
      valid: true,
      draftSha256: 'sha-next',
      errors: [],
      warnings: []
    });
    updateMock.mockResolvedValue({ ...blueprint, draftSha256: 'sha-next' });
  });

  it('画布内 C→Tab/Shift+Tab 双向轮换→C 真实创建边', async () => {
    const { user, canvas } = await openBlueprint();
    await user.click(screen.getByTestId('canvas-node-a'));
    expect(document.activeElement).toBe(canvas);

    await user.keyboard('c');
    await user.keyboard('{Tab}');
    expect(screen.getByTestId('studio-inspector')).toHaveAttribute('data-selected', 'b');
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(screen.getByTestId('studio-inspector')).toHaveAttribute('data-selected', 'a');
    await user.keyboard('{Tab}');
    expect(screen.getByTestId('studio-inspector')).toHaveAttribute('data-selected', 'b');
    await user.keyboard('c');

    await waitFor(() =>
      expect(screen.getByTestId('studio-inspector')).toHaveAttribute('data-edges', 'a->b')
    );
  });

  it('画布外 Tab 不被取消并正常移动焦点；Ctrl/Cmd+C 不进入连线且不改图', async () => {
    const { user, canvas } = await openBlueprint();
    const save = screen.getByRole('button', { name: '保存' });
    save.focus();
    expect(fireEvent.keyDown(save, { key: 'Tab' })).toBe(true);
    expect(fireEvent.keyDown(save, { key: 'Tab', shiftKey: true })).toBe(true);

    await user.tab();
    expect(document.activeElement).not.toBe(save);
    expect(document.activeElement).not.toBe(canvas);
    expect(screen.getByTestId('studio-keyboard-capsule')).toHaveTextContent('C 激活连线');

    await user.click(screen.getByTestId('canvas-node-a'));
    expect(document.activeElement).toBe(canvas);
    await user.keyboard('{Control>}c{/Control}');
    await user.keyboard('{Meta>}c{/Meta}');
    expect(screen.getByTestId('studio-inspector')).toHaveAttribute('data-edges', '');
    expect(screen.getByTestId('studio-keyboard-capsule')).toHaveTextContent('C 激活连线');
  });
});
