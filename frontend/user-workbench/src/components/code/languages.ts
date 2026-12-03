/**
 * 代码编辑器的语言识别与大文件判定。
 *
 * <p>这里刻意保持纯函数、零 CodeMirror 依赖：封装层可以在未加载 `editor` chunk 前就完成
 * 语言识别、纯文本退化与提示文案判定，因此首屏路由不会因为引入本模块而拉取编辑器。
 * 语言映射表是**本地白名单**：未知扩展名或空路径一律返回 `text`，绝不按文件名远程拉取语法包。
 */

export const CODE_LANGUAGE_IDS = [
  'javascript',
  'typescript',
  'java',
  'python',
  'json',
  'markdown',
  'html',
  'css',
  'sql',
  'yaml',
  'xml',
  'text'
] as const;

export type CodeLanguageId = (typeof CODE_LANGUAGE_IDS)[number];

/** 扩展名（小写、不含点）到语言的映射；只登记本地打包语言包覆盖的格式。 */
const EXTENSION_LANGUAGE: Record<string, CodeLanguageId> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  java: 'java',
  py: 'python',
  pyw: 'python',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  html: 'html',
  htm: 'html',
  vue: 'html',
  svelte: 'html',
  css: 'css',
  scss: 'css',
  less: 'css',
  sql: 'sql',
  yml: 'yaml',
  yaml: 'yaml',
  xml: 'xml',
  svg: 'xml',
  xsd: 'xml',
  plist: 'xml'
};

/** 显式 `language` 参数允许的别名；未知别名按路径推断，避免调用方拼错时静默丢高亮。 */
const LANGUAGE_ALIASES: Record<string, CodeLanguageId> = {
  js: 'javascript',
  jsx: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  java: 'java',
  py: 'python',
  python: 'python',
  json: 'json',
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  css: 'css',
  sql: 'sql',
  yml: 'yaml',
  yaml: 'yaml',
  xml: 'xml',
  text: 'text',
  plaintext: 'text'
};

/** 大文件阈值：超过任一阈值即关闭重型高亮，回退纯文本以保护主线程。 */
export const LARGE_FILE_MAX_BYTES = 300 * 1024;
export const LARGE_FILE_MAX_LINES = 10_000;

function extensionOf(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

/** 只取文件名部分，供界面展示（不暴露绝对路径）。 */
export function fileNameOf(path?: string | null): string {
  if (!path) return '';
  const normalized = String(path).replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

/**
 * 解析应使用的语言。
 *
 * <p>优先级：显式且可识别的 `language` → 路径扩展名 → `text`。
 * 未知扩展名（如 `.bin`、`.ipynb`、无扩展名）与空路径都安全退化为纯文本。
 */
export function resolveLanguage(path?: string | null, language?: string | null): CodeLanguageId {
  const explicit = language
    ? LANGUAGE_ALIASES[String(language).toLowerCase().replace(/^\./, '')]
    : undefined;
  if (explicit) return explicit;
  if (!path) return 'text';
  return EXTENSION_LANGUAGE[extensionOf(String(path))] ?? 'text';
}

/** 以 UTF-8 字节数衡量体积；无 TextEncoder 的环境退化为字符数（更保守）。 */
export function sourceByteSize(value: string): number {
  const text = value ?? '';
  if (typeof TextEncoder === 'undefined') return text.length;
  return new TextEncoder().encode(text).length;
}

/** 行数（与编辑器一致：空串算 1 行）。 */
export function countLines(value: string): number {
  if (!value) return 1;
  return value.split('\n').length;
}

/** 是否超过大文件阈值（字节或行数任一超限）。 */
export function isLargeSource(value: string): boolean {
  if (!value) return false;
  return sourceByteSize(value) > LARGE_FILE_MAX_BYTES || countLines(value) > LARGE_FILE_MAX_LINES;
}

export type LineSeparator = '\n' | '\r\n';

/** 按原始文本内容探测行分隔符：含 CRLF 即沿用 `\r\n`，避免编辑后改写整文件行尾。 */
export function detectLineSeparator(value: string): LineSeparator {
  return value.includes('\r\n') ? '\r\n' : '\n';
}
