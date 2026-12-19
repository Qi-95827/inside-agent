import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('i18n 动态分包加载与 epoch 防竞态', () => {
  it('ensureLocaleLoaded 在未预注册时按需加载、并发去重并保持幂等', async () => {
    vi.resetModules();
    const i18n = await import('./index');
    expect(i18n.isLocaleLoaded('zh-CN')).toBe(false);
    expect(i18n.isLocaleLoaded('en-US')).toBe(false);

    // 同一语言并发调用必须复用同一个 Promise（去重）
    const p1 = i18n.ensureLocaleLoaded('zh-CN');
    const p2 = i18n.ensureLocaleLoaded('zh-CN');
    expect(p1).toBe(p2);

    await p1;
    expect(i18n.isLocaleLoaded('zh-CN')).toBe(true);
    expect(i18n.isLocaleLoaded('en-US')).toBe(false);
    expect(i18n.translate('zh-CN', 'common.save')).toBe('保存');

    // 英文尚未加载时回退中文，不闪烁裸 key
    expect(i18n.translate('en-US', 'common.save')).toBe('保存');

    // 按需加载英文后正常渲染英文且再次调用幂等
    await i18n.ensureLocaleLoaded('en-US');
    expect(i18n.isLocaleLoaded('en-US')).toBe(true);
    expect(i18n.translate('en-US', 'common.save')).toBe('Save');
    await i18n.ensureLocaleLoaded('en-US');
    expect(i18n.translate('en-US', 'common.save')).toBe('Save');
  });

  it('I18nProvider 异步补拉初始词典并支持快速切换 中→英→中（ABA）不丢最终选择', async () => {
    vi.resetModules();
    const i18n = await import('./index');
    const { I18nProvider, useI18n } = await import('./I18nProvider');

    function Probe() {
      const { locale, setLocale, t } = useI18n();
      return (
        <div>
          <span data-testid="probe-locale">{locale}</span>
          <span data-testid="probe-save">{t('common.save')}</span>
          <button
            type="button"
            data-testid="rapid-aba"
            onClick={() => {
              void setLocale('en-US');
              void setLocale('zh-CN');
            }}
          >
            aba
          </button>
        </div>
      );
    }

    render(
      <I18nProvider initialLocale="zh-CN">
        <Probe />
      </I18nProvider>
    );

    // 初始中文词典异步补拉完成后正常展示
    await waitFor(() => expect(screen.getByTestId('probe-save')).toHaveTextContent('保存'));
    expect(i18n.isLocaleLoaded('zh-CN')).toBe(true);

    // 快速连点 en-US -> zh-CN（英文尚在加载），最终必须停留在 zh-CN 而非被迟到的英文覆盖
    fireEvent.click(screen.getByTestId('rapid-aba'));
    await waitFor(() => {
      expect(screen.getByTestId('probe-locale')).toHaveTextContent('zh-CN');
      expect(screen.getByTestId('probe-save')).toHaveTextContent('保存');
    });
    // 等待英文异步加载也落定，再次确认未被迟到回调覆盖
    await i18n.ensureLocaleLoaded('en-US');
    expect(screen.getByTestId('probe-locale')).toHaveTextContent('zh-CN');
    expect(screen.getByTestId('probe-save')).toHaveTextContent('保存');
  });
});
