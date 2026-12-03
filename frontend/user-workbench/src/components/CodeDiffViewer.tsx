import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import ContentCopyRounded from '@mui/icons-material/ContentCopyRounded';
import CheckRounded from '@mui/icons-material/CheckRounded';
import { useI18n } from '../i18n/I18nProvider';
import { googleTokens } from '../theme/googleTheme';
import { resolveLanguage } from './code/languages';
import type { CodeDiffViewerImplProps } from './CodeDiffViewerImpl';

export interface CodeDiffPatchProps {
  mode: 'patch';
  /** 统一补丁原文（`git diff` 输出）。 */
  patch: string;
  emptyText?: string;
  maxHeight?: number | string;
  showCopy?: boolean;
  testId?: string;
}

export interface CodeDiffSideBySideProps {
  mode: 'side-by-side';
  /** 服务端校验过的原始文本；缺失时安全退化为单栏只读预览。 */
  original?: string | null;
  /** 用户当前草稿；缺失时同上。 */
  modified?: string | null;
  path?: string;
  originalLabel?: string;
  modifiedLabel?: string;
  maxHeight?: number | string;
  testId?: string;
  ariaLabel?: string;
}

export type CodeDiffViewerProps = CodeDiffPatchProps | CodeDiffSideBySideProps;

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 继续尝试降级方案。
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

function DiffChunkFallback({ mode, patch, original, modified }: CodeDiffViewerImplProps) {
  const { t } = useI18n();
  const body = mode === 'patch' ? (patch ?? '') : `${original ?? ''}\n\n---\n\n${modified ?? ''}`;
  return (
    <Box sx={{ p: 1 }}>
      <Alert severity="warning" sx={{ mb: 1 }}>
        {t('codeDiff.loadError')}
      </Alert>
      <Box
        component="pre"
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
        {body}
      </Box>
    </Box>
  );
}

const LazyDiffImpl = lazy(async () => {
  try {
    const module = await import('./CodeDiffViewerImpl');
    return { default: module.default };
  } catch {
    return { default: DiffChunkFallback };
  }
});

function DiffLoading() {
  const { t } = useI18n();
  return (
    <Box
      data-testid="code-diff-loading"
      sx={{ px: 1.5, py: 2, color: 'text.secondary', fontSize: 12 }}
    >
      {t('codeDiff.loading')}
    </Box>
  );
}

/** 只读单栏文本：任一侧缺失或 chunk 加载失败时的安全退化形态。 */
function PlainTextFallback({ text, label }: { text: string; label?: string }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      {label && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.25 }}>
          {label}
        </Typography>
      )}
      <Box
        component="pre"
        sx={{
          m: 0,
          p: 1.25,
          maxHeight: 360,
          overflow: 'auto',
          bgcolor: 'action.hover',
          borderRadius: '8px',
          fontFamily: googleTokens.mono,
          fontSize: 12,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere'
        }}
      >
        {text}
      </Box>
    </Box>
  );
}

/**
 * 统一差异查看器薄封装（业务页唯一入口）。
 *
 * <p>`patch` 模式渲染统一补丁的只读语义高亮；`side-by-side` 模式基于
 * `@codemirror/merge` 的真实双版本对比。两种模式内部都经 `React.lazy` 加载，
 * 与 `CodeEditor` 共享 `editor` chunk。
 */
export default function CodeDiffViewer(props: CodeDiffViewerProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    },
    []
  );

  const isPatch = props.mode === 'patch';
  const patchText = isPatch ? (props.patch ?? '') : '';
  // 空补丁没有可复制内容，隐藏复制入口，避免“复制空字符串”的假成功。
  const showCopy = isPatch ? (props.showCopy ?? true) && patchText.trim() !== '' : false;
  const testId = props.testId ?? (isPatch ? 'code-diff-patch' : 'code-diff-side-by-side');

  const copy = useCallback(async () => {
    const ok = await copyToClipboard(patchText);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  }, [patchText]);

  const header = (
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
      {isPatch ? (
        <Typography variant="caption" color="text.secondary">
          {t('codeDiff.patchTitle')}
        </Typography>
      ) : (
        <>
          <Typography variant="caption" color="text.secondary">
            {props.originalLabel ?? t('codeDiff.original')}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            ↔
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {props.modifiedLabel ?? t('codeDiff.modified')}
          </Typography>
          {typeof props.original === 'string' &&
            typeof props.modified === 'string' &&
            props.original === props.modified && (
              <Typography variant="caption" color="text.secondary">
                · {t('codeDiff.noChanges')}
              </Typography>
            )}
        </>
      )}
      <Box sx={{ flex: 1 }} />
      {showCopy && (
        <Button
          size="small"
          data-testid={`${testId}-copy`}
          startIcon={
            copied ? <CheckRounded fontSize="small" /> : <ContentCopyRounded fontSize="small" />
          }
          color={copied ? 'success' : 'primary'}
          onClick={copy}
          aria-live="polite"
        >
          {copied ? t('codeDiff.copied') : t('codeDiff.copy')}
        </Button>
      )}
    </Stack>
  );

  if (isPatch && patchText.trim() === '') {
    return (
      <Box
        data-testid={testId}
        sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}
      >
        {header}
        <Typography
          data-testid={`${testId}-empty`}
          variant="body2"
          color="text.secondary"
          sx={{ px: 1.5, py: 1.5 }}
        >
          {props.emptyText ?? t('codeDiff.emptyPatch')}
        </Typography>
      </Box>
    );
  }

  if (!isPatch) {
    const original = typeof props.original === 'string' ? props.original : null;
    const modified = typeof props.modified === 'string' ? props.modified : null;
    if (original === null || modified === null) {
      return (
        <Box
          data-testid={testId}
          data-degraded="true"
          sx={{
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: '10px',
            p: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 1
          }}
        >
          <Alert severity="info">{t('codeDiff.missingSide')}</Alert>
          {original !== null && (
            <PlainTextFallback
              text={original}
              label={props.originalLabel ?? t('codeDiff.original')}
            />
          )}
          {modified !== null && (
            <PlainTextFallback
              text={modified}
              label={props.modifiedLabel ?? t('codeDiff.modified')}
            />
          )}
          {original === null && modified === null && (
            <Typography variant="body2" color="text.secondary">
              {t('codeDiff.emptySide')}
            </Typography>
          )}
        </Box>
      );
    }
  }

  const implProps: CodeDiffViewerImplProps = isPatch
    ? {
        mode: 'patch',
        patch: patchText,
        maxHeight: props.maxHeight,
        ariaLabel: t('codeDiff.patchAriaLabel')
      }
    : {
        mode: 'side-by-side',
        original: props.original ?? '',
        modified: props.modified ?? '',
        language: resolveLanguage(props.path, null),
        maxHeight: props.maxHeight,
        ariaLabel: props.ariaLabel ?? t('codeDiff.sideBySideAriaLabel')
      };

  return (
    <Box
      data-testid={testId}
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
      {header}
      <Suspense fallback={<DiffLoading />}>
        <LazyDiffImpl {...implProps} />
      </Suspense>
    </Box>
  );
}
