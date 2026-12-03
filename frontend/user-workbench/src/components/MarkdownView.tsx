import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef
} from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import ContentCopyRounded from '@mui/icons-material/ContentCopyRounded';
import CheckRounded from '@mui/icons-material/CheckRounded';
import BrokenImageOutlined from '@mui/icons-material/BrokenImageOutlined';
import Markdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Element } from 'hast';
import { googleTokens } from '../theme/googleTheme';
import { useI18n } from '../i18n/I18nProvider';
import { classifyImageSource, classifyLink, transformUrl } from './markdown/security';
import { createStreamingFencePlugin, STREAMING_UNCLOSED_ATTR } from './markdown/fences';
import { isTooLongToHighlight, renderHighlighted } from './markdown/highlight';

export interface MarkdownViewProps {
  text?: string | null;
  maxHeight?: number | string;
  dense?: boolean;
  /** 实时流式输出中为 true：仅末尾未闭合围栏暂走纯文本，其余块照常高亮。 */
  streaming?: boolean;
}

/** 是否位于我们渲染的安全 `<a>` 内部：用于阻止“链接嵌套图片”产生 `<a>` 嵌套 `<a>`。 */
const InsideLinkContext = createContext(false);
const REMARK_PLUGINS = [remarkGfm];
const EMPTY_REHYPE_PLUGINS: never[] = [];

/** 递归提取 hast 节点的纯文本。 */
function hastText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const candidate = node as { type?: string; value?: unknown; children?: unknown[] };
  if (candidate.type === 'text') return String(candidate.value ?? '');
  if (Array.isArray(candidate.children)) return candidate.children.map(hastText).join('');
  return '';
}

/** 从 hast `properties.className` 中取出 `language-xxx`。 */
function languageFromClassName(properties: unknown): string {
  const value = (properties as { className?: unknown } | undefined)?.className;
  const names = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\s+/) : [];
  for (const name of names) {
    const text = String(name ?? '');
    if (text.startsWith('language-')) return text.slice('language-'.length);
  }
  return '';
}

interface CodeBlockProps {
  code: string;
  language: string;
  /** 流式末尾未闭合围栏：跳过高亮，退化为纯文本。 */
  forcePlain: boolean;
}

/** 围栏代码块：语言标签 + 一键复制 + 本地白名单高亮。 */
function CodeBlock({ code, language, forcePlain }: CodeBlockProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | null>(null);
  const copyEpochRef = useRef(0);
  const tooLong = isTooLongToHighlight(code);
  const highlighted = useMemo(
    () => (forcePlain ? null : renderHighlighted(code, language)),
    [forcePlain, code, language]
  );

  // 切换代码正文（换节点/换消息复用组件）或卸载时递增代际号并清定时器，
  // 既立即复位旧“已复制”，也阻止在途 clipboard Promise 晚到后误更新或遗留定时器。
  useEffect(() => {
    copyEpochRef.current += 1;
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setCopied(false);
    setCopyFailed(false);
    return () => {
      copyEpochRef.current += 1;
      if (timerRef.current != null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [code]);

  const copy = useCallback(async () => {
    const epoch = copyEpochRef.current;
    let ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (copyEpochRef.current !== epoch) return;
    setCopied(ok);
    setCopyFailed(!ok);
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (copyEpochRef.current !== epoch) return;
      setCopied(false);
      setCopyFailed(false);
    }, 2000);
  }, [code]);

  return (
    <Box
      data-testid="markdown-code-block"
      data-language={language || undefined}
      data-plain={highlighted ? 'false' : 'true'}
      sx={{
        my: 1,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '10px',
        overflow: 'hidden',
        bgcolor: 'action.hover'
      }}
    >
      <Stack
        direction="row"
        spacing={0.75}
        sx={{
          px: 1.25,
          py: 0.35,
          alignItems: 'center',
          flexWrap: 'wrap',
          bgcolor: 'background.paper',
          borderBottom: '1px solid',
          borderColor: 'divider'
        }}
      >
        <Typography
          variant="caption"
          sx={{ fontFamily: googleTokens.mono, color: 'text.secondary' }}
        >
          {language || t('markdown.codeBlock')}
        </Typography>
        {tooLong && (
          <Chip size="small" variant="outlined" label={t('markdown.tooLong')} sx={{ height: 20 }} />
        )}
        <Box sx={{ flex: 1 }} />
        <Button
          size="small"
          data-testid="markdown-copy-code"
          startIcon={
            copied ? <CheckRounded fontSize="small" /> : <ContentCopyRounded fontSize="small" />
          }
          color={copyFailed ? 'error' : copied ? 'success' : 'primary'}
          onClick={copy}
          aria-live="polite"
          sx={{ minHeight: 26, py: 0.15, fontSize: 12 }}
        >
          {copyFailed
            ? t('markdown.copyFailed')
            : copied
              ? t('markdown.copied')
              : t('markdown.copy')}
        </Button>
      </Stack>
      <Box
        component="pre"
        sx={{
          m: 0,
          p: 1.25,
          maxWidth: '100%',
          overflowX: 'auto',
          fontFamily: googleTokens.mono,
          fontSize: 12.25,
          lineHeight: 1.6
        }}
      >
        <code className="wb-md-code" data-language={language || undefined}>
          {highlighted ?? code}
        </code>
      </Box>
      {Boolean(language) && !highlighted && !forcePlain && !tooLong && (
        <Box sx={{ px: 1.25, pb: 0.75 }}>
          <Typography variant="caption" color="text.secondary">
            {t('markdown.plainFallback')}
          </Typography>
        </Box>
      )}
    </Box>
  );
}

type PreProps = ComponentPropsWithoutRef<'pre'> & ExtraProps;
type CodeProps = ComponentPropsWithoutRef<'code'> & ExtraProps;
type AnchorProps = ComponentPropsWithoutRef<'a'> & ExtraProps;
type ImageProps = ComponentPropsWithoutRef<'img'> & ExtraProps;
type TableProps = ComponentPropsWithoutRef<'table'> & ExtraProps;

/** 围栏代码块的统一入口：从 hast 节点还原原始代码与语言，并读取流式未闭合标记。 */
function CodeBlockPre({ node, children }: PreProps) {
  const codeElement: Element | undefined = node?.children?.find(
    (child): child is Element => child.type === 'element' && child.tagName === 'code'
  );
  if (!codeElement) {
    return <pre>{children}</pre>;
  }
  const code = hastText(codeElement).replace(/\n$/, '');
  const language = languageFromClassName(codeElement.properties);
  const forcePlain = Boolean(node?.properties?.[STREAMING_UNCLOSED_ATTR]);
  return <CodeBlock code={code} language={language} forcePlain={forcePlain} />;
}

/** 行内代码：围栏块由 `pre` 接管，这里只保留行内样式。 */
function InlineCode({ children }: CodeProps) {
  return <code className="wb-md-inline-code">{children}</code>;
}

/** 安全链接：白名单外退化为不可点击纯文本；外链强制新标签且 noopener noreferrer。 */
function SafeLink({
  href,
  children,
  node: _node,
  target: _target,
  rel: _rel,
  ...rest
}: AnchorProps) {
  const { t } = useI18n();
  const target = classifyLink(href);
  if (!target) {
    return (
      <Box component="span" className="wb-md-blocked-link" title={t('markdown.blockedLink')}>
        {children}
      </Box>
    );
  }
  const external = target.kind === 'external';
  return (
    <InsideLinkContext.Provider value>
      <a
        {...rest}
        href={target.href}
        className="wb-md-link"
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {children}
      </a>
    </InsideLinkContext.Provider>
  );
}

/** 安全图片占位：绝不渲染原生 `<img>`，从根源阻断外域静默请求。 */
function SafeImage({ src, alt, title }: ImageProps) {
  const { t } = useI18n();
  const insideLink = useContext(InsideLinkContext);
  const safe = classifyImageSource(src);
  const description = alt || t('markdown.imageAltFallback');
  return (
    <Box
      component="span"
      data-testid="markdown-image-blocked"
      role="note"
      title={title}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 0.4,
        maxWidth: '100%',
        px: 0.6,
        py: 0.1,
        border: '1px dashed',
        borderColor: 'divider',
        borderRadius: '6px',
        color: 'text.secondary',
        fontSize: '0.9em',
        verticalAlign: 'middle'
      }}
    >
      <BrokenImageOutlined sx={{ fontSize: 14 }} />
      <Box component="span">{description}</Box>
      <Box component="span">· {t('markdown.imageBlocked')}</Box>
      {safe && !insideLink && (
        <Box
          component="a"
          href={safe.href}
          target="_blank"
          rel="noopener noreferrer"
          sx={{ color: 'primary.main', textDecoration: 'underline' }}
        >
          {t('markdown.openImage')}
        </Box>
      )}
    </Box>
  );
}

/** GFM 表格外层容器：横向滚动，避免宽表格撑破卡片。 */
function TableBlock({ children, node: _node, ...rest }: TableProps) {
  return (
    <Box sx={{ my: 1, maxWidth: '100%', overflowX: 'auto' }}>
      <table {...rest}>{children}</table>
    </Box>
  );
}

/** 组件映射固定为模块常量：避免每次渲染重建组件类型导致代码块状态被卸载重置。 */
const markdownComponents: Components = {
  pre: CodeBlockPre,
  code: InlineCode,
  a: SafeLink,
  img: SafeImage,
  table: TableBlock
};

/** 容器排版：全部使用 MUI 主题令牌，深浅主题切换时自动继承。 */
function containerSx(dense: boolean, maxHeight?: number | string) {
  const fontSize = dense ? 12.5 : 13;
  return {
    maxHeight: maxHeight || 'none',
    overflowY: maxHeight ? 'auto' : 'visible',
    overflowWrap: 'anywhere',
    color: 'text.primary',
    fontSize,
    lineHeight: dense ? 1.65 : 1.7,
    '& > :first-of-type': { mt: 0 },
    '& > :last-of-type': { mb: 0 },
    '& h1, & h2, & h3, & h4, & h5, & h6': {
      fontWeight: 600,
      lineHeight: 1.45,
      color: 'text.primary',
      mt: dense ? 1.1 : 1.5,
      mb: dense ? 0.5 : 0.75
    },
    '& h1': { fontSize: 18 },
    '& h2': { fontSize: 16 },
    '& h3': { fontSize: 14.5 },
    '& h4': { fontSize: 13.5 },
    '& h5, & h6': { fontSize: fontSize },
    '& p': { my: dense ? 0.5 : 0.75 },
    '& ul, & ol': { pl: 3, my: dense ? 0.5 : 0.75 },
    '& li': { my: 0.2 },
    '& li > p': { my: 0.2 },
    '& .contains-task-list': { pl: 0.5, listStyle: 'none' },
    '& .task-list-item': { listStyle: 'none' },
    '& input[type="checkbox"]': { mr: 0.75, verticalAlign: 'middle' },
    '& strong': { fontWeight: 600 },
    '& blockquote': {
      borderLeft: '3px solid',
      borderColor: 'divider',
      color: 'text.secondary',
      pl: 1.5,
      my: dense ? 0.5 : 0.75
    },
    '& hr': { border: 'none', borderTop: '1px solid', borderColor: 'divider', my: 1 },
    '& :not(pre) > code.wb-md-inline-code': {
      px: 0.55,
      py: 0.1,
      borderRadius: '4px',
      bgcolor: 'action.hover',
      color: 'text.primary',
      fontFamily: googleTokens.mono,
      fontSize: '0.9em'
    },
    '& a.wb-md-link': {
      color: 'primary.main',
      textDecoration: 'underline',
      wordBreak: 'break-all'
    },
    '& .wb-md-blocked-link': { color: 'text.secondary', wordBreak: 'break-all' },
    '& table': { width: '100%', borderCollapse: 'collapse', fontSize: dense ? 12.5 : 13 },
    '& th, & td': {
      px: 1.25,
      py: 0.75,
      textAlign: 'left',
      borderBottom: '1px solid',
      borderColor: 'divider',
      verticalAlign: 'top',
      lineHeight: 1.55
    },
    '& thead th': { bgcolor: 'action.hover', fontWeight: 600, color: 'text.secondary' },
    '& tbody tr:last-of-type td': { borderBottom: 'none' }
  } as const;
}

/**
 * 安全 Markdown 渲染器。
 *
 * <p>纯 React HAST 链路：`react-markdown` + `remark-gfm`（零 原始 HTML 解析插件、零
 * 内联 HTML 注入）→ 自定义 `pre`/`code`/`a`/`img` → 本地白名单
 * `refractor` 高亮。Props 与旧实现 100% 兼容，新增可选 `streaming`。
 */
export default function MarkdownView({
  text,
  maxHeight,
  dense = false,
  streaming = false
}: MarkdownViewProps) {
  const source = typeof text === 'string' ? text : '';
  const rehypePlugins = useMemo(
    () => (streaming && source ? [createStreamingFencePlugin(source)] : EMPTY_REHYPE_PLUGINS),
    [streaming, source]
  );

  if (!source.trim()) return null;

  return (
    <Box className="wb-markdown" data-testid="markdown-view" sx={containerSx(dense, maxHeight)}>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={rehypePlugins}
        urlTransform={transformUrl}
        components={markdownComponents}
      >
        {source}
      </Markdown>
    </Box>
  );
}
