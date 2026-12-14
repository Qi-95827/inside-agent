import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LegacySampleRetiredView from './LegacySampleRetiredView';
import { I18nProvider } from '../../i18n/I18nProvider';

vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => undefined }));

describe('LegacySampleRetiredView (A15)', () => {
  it('展示 1.x 标本已下线提示，不发网络请求，并提供三条迁移路径', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();

    render(
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={['/runs/sample_84f_bubble_sort?kernelRing=05']}>
          <Routes>
            <Route
              path="/runs/:runId"
              element={<LegacySampleRetiredView sampleId="sample_84f_bubble_sort" />}
            />
            <Route path="/" element={<div data-testid="home-target">home</div>} />
            <Route path="/runs" element={<div data-testid="runs-target">runs</div>} />
            <Route path="/architecture" element={<div data-testid="arch-target">arch</div>} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    );

    expect(screen.getByTestId('legacy-sample-retired-view')).toBeInTheDocument();
    expect(screen.getByTestId('legacy-sample-id')).toHaveTextContent('sample_84f_bubble_sort');
    expect(screen.getByTestId('legacy-sample-connect')).toBeInTheDocument();
    expect(screen.getByTestId('legacy-sample-history')).toBeInTheDocument();
    expect(screen.getByTestId('legacy-sample-principles')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('legacy-sample-history'));
    expect(await screen.findByTestId('runs-target')).toBeInTheDocument();
    fetchSpy.mockRestore();
  });
});
