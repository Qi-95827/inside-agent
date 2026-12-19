import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  applyDocumentLocale,
  DEFAULT_LOCALE,
  detectInitialLocale,
  ensureLocaleLoaded,
  getCurrentLocale,
  isLocaleLoaded,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  setModuleLocale,
  SUPPORTED_LOCALES,
  translate
} from './index';
import { queryClient } from '../app/queryClient';

const I18nContext = createContext(null);

function persistLocale(locale) {
  try {
    window.localStorage?.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // 无法持久化时仅影响刷新后的默认语言，不影响当前会话。
  }
}

/** 全站语言上下文：按需加载词典、带 epoch 防竞态切换、持久化偏好与同步 HTML lang。 */
export function I18nProvider({ children, initialLocale }) {
  const [locale, setLocaleState] = useState(() =>
    normalizeLocale(initialLocale || detectInitialLocale())
  );
  // 词典就绪版本：异步加载完成后自增，使 t 与 Context value 刷新以通知全部消费者重渲染。
  const [catalogVersion, setCatalogVersion] = useState(0);
  const localeEpochRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      localeEpochRef.current += 1;
    };
  }, []);

  // 独立挂载时若初始词典尚未加载，自动补拉并在就绪后重渲染。
  useEffect(() => {
    if (isLocaleLoaded(locale)) return undefined;
    const epoch = ++localeEpochRef.current;
    void ensureLocaleLoaded(locale)
      .then(() => {
        if (!mountedRef.current || epoch !== localeEpochRef.current) return;
        setCatalogVersion(v => v + 1);
      })
      .catch(() => {
        // 加载异常保留现有回退文案，不阻断页面挂载。
      });
    return () => {
      if (epoch === localeEpochRef.current) {
        localeEpochRef.current += 1;
      }
    };
  }, [locale]);

  const changeLocale = useCallback(async next => {
    const normalized = normalizeLocale(next);
    const epoch = ++localeEpochRef.current;
    // 已注册词典（如测试环境或二次切回）同步即时切换，零闪烁、零多余微任务延迟。
    if (isLocaleLoaded(normalized)) {
      setModuleLocale(normalized);
      persistLocale(normalized);
      setLocaleState(normalized);
      queryClient.invalidateQueries();
      return;
    }
    try {
      await ensureLocaleLoaded(normalized);
    } catch {
      return;
    }
    if (!mountedRef.current || epoch !== localeEpochRef.current) return;
    setModuleLocale(normalized);
    persistLocale(normalized);
    setLocaleState(normalized);
    // 语言变化后重新读取依赖服务端本地化文案的只读查询。
    queryClient.invalidateQueries();
  }, []);

  const t = useCallback(
    (key, params) => {
      void catalogVersion;
      return translate(locale, key, params);
    },
    [locale, catalogVersion]
  );

  useEffect(() => {
    setModuleLocale(locale);
    applyDocumentLocale(locale, t);
  }, [locale, t]);

  const value = useMemo(
    () => ({
      locale,
      setLocale: changeLocale,
      toggleLocale: () => changeLocale(locale === 'en-US' ? DEFAULT_LOCALE : 'en-US'),
      t,
      isEnglish: locale === 'en-US',
      supportedLocales: SUPPORTED_LOCALES
    }),
    [locale, changeLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * 语言 Hook：Provider 之外优雅回退到模块语言与默认中文，保证独立组件单测零破坏。
 */
export function useI18n() {
  const context = useContext(I18nContext);
  const fallbackLocale = getCurrentLocale();
  const locale = context?.locale ?? fallbackLocale;
  const t = context?.t ?? ((key, params) => translate(locale, key, params));
  return {
    locale,
    setLocale: context?.setLocale ?? (() => {}),
    toggleLocale: context?.toggleLocale ?? (() => {}),
    t,
    isEnglish: locale === 'en-US',
    supportedLocales: SUPPORTED_LOCALES
  };
}

export default I18nProvider;
