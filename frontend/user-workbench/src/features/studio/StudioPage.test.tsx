import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import StudioPage from './StudioPage';
import { emptyDraft } from './studioDraft';
import { queryClient } from '../../app/queryClient';
import { I18nProvider } from '../../i18n/I18nProvider';

const blueprint = {
  id: 'bp-1',
  name: '原始蓝图',
  status: 'DRAFT',
  currentVersion: 0,
  draftSha256: 'sha-1',
  draft: { ...emptyDraft(), name: '原始蓝图' }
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
vi.mock('./StudioCanvas', () => ({ default: () => <div data-testid="studio-canvas" /> }));
vi.mock('./StudioInspector', () => ({ default: () => <div data-testid="studio-inspector" /> }));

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

describe('/studio 保存冲突', () => {
  beforeEach(() => {
    queryClient.clear();
    blueprintsMock.mockResolvedValue([blueprint]);
    blueprintMock.mockResolvedValue(blueprint);
    validateMock.mockResolvedValue({ valid: true, draftSha256: 'sha-2', errors: [], warnings: [] });
    updateMock.mockRejectedValue({ status: 409, message: 'conflict' });
  });

  it('C1 未选中节点时不渲染空白侧栏，并显示键盘连线辅助胶囊', async () => {
    renderPage();
    expect(await screen.findByTestId('studio-keyboard-capsule')).toHaveTextContent('C 激活连线');
    expect(screen.queryByTestId('studio-inspector')).not.toBeInTheDocument();
  });

  it('409 后保留本地草稿并展示冲突提示', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: '打开' }));
    const name = await screen.findByLabelText('蓝图名称');
    expect(name).toHaveValue('原始蓝图');
    await waitFor(() => expect(screen.getByRole('button', { name: '保存' })).toBeEnabled());
    await user.clear(name);
    await user.type(name, '本地改动名称');
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByText(/服务端草稿已被其他请求修改或已归档/)).toBeInTheDocument()
    );
    expect(screen.getByLabelText('蓝图名称')).toHaveValue('本地改动名称');
  });
});
