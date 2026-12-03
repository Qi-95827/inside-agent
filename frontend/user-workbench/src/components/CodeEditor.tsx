import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, Stack, Typography } from '@mui/material';
import ContentCopyRounded from '@mui/icons-material/ContentCopyRounded';
import CheckRounded from '@mui/icons-material/CheckRounded';
import { useI18n } from '../i18n/I18nProvider';
import { googleTokens } from '../theme/googleTheme';
import {
  detectLineSeparator,
  fileNameOf,
  isLargeSource,
  resolveLanguage,
  type CodeLanguageId,
  type LineSeparator
} from './code/languages';
import type { CodeEditorImplProps } from './CodeEditorImpl';

export interface CodeEditorProps {
  value: string;
  /** 工作区内相对路径或文件名，用于语言识别与标题展示。 */
  path?: string;
  /** 显式语言覆盖；未知值仍按路径推断，避免拼写错误静默丢高亮。 */
  language?: string;
  /** 文档身份键：变更时重建 EditorView 与独立撤销历史，防止同语言切文件撤销串回旧文件。 */
  documentKey?: string;
  /** 原文件换行符约定；未传时按内容探测，用于序列化保持 CRLF/LF 一致。 */
  lineSeparator?: LineSeparator;
  readOnly?: boolean;
  onChange?: (next: string) => void;
  minHeight?: number | string;
  maxHeight?: number | string;
  placeholder?: string;
  ariaLabel?: string;
  showCopy?: boolean;
  testId?: string;
}

/** 复制到剪贴板：优先异步 Clipboard API，非安全上下文回退到隐藏 textarea。 */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限或非安全上下文失败时继续尝试降级方案。
  }
  try {
    if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** chunk 加载失败时的纯文本降级：仍展示用户内容并明确说明降级原因。 */
function CodeEditorChunkFallback({ value, ariaLabel }: CodeEditorImplProps) {
  const { t } = useI18n();
  return (
    <Box sx={{ p: 1 }}>
      <Alert severity="warning" sx={{ mb: 1 }}>
        {t('codeEditor.loadError')}
      </Alert>
      <Box
        component="pre"
        aria-label={ariaLabel}
        sx={{
          m: 0,
          p: 1.25,
          maxHeight: 420,
          overflow: 'auto',
          bgcolor: 'action.hover',
          borderRadius: '8px',
          fontFamily: googleTokens.mono,
          fontSize: 12,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere'
        }}
      >
        {value}
      </Box>
    </Box>
  );
}

const LazyCodeEditorImpl = lazy(async () => {
  try {
    const module = await import('./CodeEditorImpl');
    return { default: module.default };
  } catch {
    return { default: CodeEditorChunkFallback };
  }
});

/** chunk 加载占位：轻骨架，不阻塞页面其余内容。 */
function CodeEditorLoading() {
  const { t } = useI18n();
  return (
    <Box
      data-testid="code-editor-loading"
      sx={{ px: 1.5, py: 2, color: 'text.secondary', fontSize: 12 }}
    >
      {t('codeEditor.loading')}
    </Box>
  );
}

/**
 * 统一代码编辑器薄封装（业务页唯一入口）。
 *
 * <p>本文件不静态引入任何 `@codemirror/*`：语言识别与大文件判定在纯函数里完成，
 * CodeMirror 实现经 `React.lazy` 异步加载，构建后归入独立 `editor` chunk，
 * 因此首页与其它路由不会因为引用本组件而提前下载编辑器。
 */
export default function CodeEditor({
  value,
  path,
  language,
  documentKey,
  lineSeparator,
  readOnly = false,
  onChange,
  minHeight,
  maxHeight,
  placeholder,
  ariaLabel,
  showCopy = false,
  testId = 'code-editor'
}: CodeEditorProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | null>(null);
  const resolvedLanguage: CodeLanguageId = resolveLanguage(path, language);
  const text = value ?? '';
  const large = isLargeSource(text);
  const resolvedLineSeparator: LineSeparator = lineSeparator ?? detectLineSeparator(text);

  useEffect(
    () => () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    },
    []
  );

  const copy = useCallback(async () => {
    const ok = await copyToClipboard(text);
    setCopied(ok);
    setCopyFailed(!ok);
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      setCopyFailed(false);
    }, 1600);
  }, [text]);

  return (
    <Box
      data-testid={testId}
      data-language={resolvedLanguage}
      data-plain={large ? 'true' : 'false'}
      data-readonly={readOnly ? 'true' : 'false'}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '10px',
        bgcolor: 'background.paper',
        overflow: 'hidden'
      }}
    >
      <Stack
        direction="row"
        spacing={0.75}
        sx={{
          px: 1.25,
          py: 0.5,
          alignItems: 'center',
          flexWrap: 'wrap',
          borderBottom: '1px solid',
          borderColor: 'divider'
        }}
      >
        <Typography
          variant="caption"
          sx={{
            fontFamily: googleTokens.mono,
            color: 'text.secondary',
            overflowWrap: 'anywhere'
          }}
        >
          {fileNameOf(path) || t('codeEditor.untitled')}
        </Typography>
        {large && <Chip size="small" variant="outlined" label={t('codeEditor.plainTextNotice')} />}
        <Box sx={{ flex: 1 }} />
        {showCopy && (
          <Button
            size="small"
            data-testid={`${testId}-copy`}
            startIcon={
              copied ? <CheckRounded fontSize="small" /> : <ContentCopyRounded fontSize="small" />
            }
            color={copyFailed ? 'error' : copied ? 'success' : 'primary'}
            onClick={copy}
            aria-live="polite"
          >
            {copyFailed
              ? t('codeEditor.copyFailed')
              : copied
                ? t('codeEditor.copied')
                : t('codeEditor.copy')}
          </Button>
        )}
      </Stack>

      <Suspense fallback={<CodeEditorLoading />}>
        <LazyCodeEditorImpl
          value={text}
          language={resolvedLanguage}
          documentKey={documentKey}
          lineSeparator={resolvedLineSeparator}
          readOnly={readOnly}
          plainText={large}
          onChange={onChange}
          minHeight={minHeight}
          maxHeight={maxHeight}
          placeholder={placeholder}
          ariaLabel={ariaLabel ?? t('codeEditor.ariaLabel')}
          testId={`${testId}-surface`}
        />
      </Suspense>
    </Box>
  );
}
