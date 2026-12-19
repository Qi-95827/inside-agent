import { createRoot } from 'react-dom/client';
import { CssBaseline } from '@mui/material';
import { QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { ThemeModeProvider } from './theme/ThemeModeProvider';
import { queryClient } from './app/queryClient';
import { I18nProvider } from './i18n/I18nProvider';
import { detectInitialLocale, ensureLocaleLoaded } from './i18n';
import './styles/global.css';

/**
 * 纯入口：先按需加载首屏语言词典，再装配主题、缓存、国际化、路由与应用壳。
 *
 * <p>`ThemeModeProvider` 必须是整棵树的最外层：它内部挂载 MUI `<ThemeProvider>`（CSS Variables
 * 双色方案）、持久化 `wb.ui.themeMode`，并在首帧后同步 `<html data-wb-theme>` 与 `theme-color`。
 * 最外层错误边界位于 I18nProvider 之内，保证降级文案仍按当前语言渲染。
 */
async function bootstrap() {
  try {
    await ensureLocaleLoaded(detectInitialLocale());
  } catch (err) {
    console.warn('Failed to preload initial locale bundle, falling back to key display:', err);
  }
  createRoot(document.getElementById('root')).render(
    <ThemeModeProvider>
      <CssBaseline />
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <ErrorBoundary scope="global">
            <App />
          </ErrorBoundary>
        </I18nProvider>
      </QueryClientProvider>
    </ThemeModeProvider>
  );
}

void bootstrap();
