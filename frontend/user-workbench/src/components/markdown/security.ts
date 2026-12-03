/**
 * Markdown 不可信内容的安全工具（B1）。
 *
 * <p>所有 URL 校验先去除控制字符（含 `\t`、`\n`、`\r` 与 NUL）再裁掉首尾空白，
 * 防止 `java\tscript:`、`  JavaScript:` 一类混淆写法绕过协议白名单；随后只按
 * **完整协议名** 判定，未知协议、协议相对地址与相对路径一律拒绝。
 *
 * <p>这里只做纯字符串判定，不解析 DOM、不访问网络；渲染层仍需以安全元素兜底
 * （链接退化为 `<span>`、图片恒不渲染 `<img>`）。
 */

/** 链接白名单协议：站内路由单独处理（`#/`），不走协议分支。 */
const SAFE_LINK_PROTOCOLS = new Set(['http', 'https', 'mailto']);
/** 图片唯一允许的协议：仅 http/https，`data:` 与协议相对地址都不放行。 */
const SAFE_IMAGE_PROTOCOLS = new Set(['http', 'https']);
/** 控制字符（C0 + DEL）：协议判定前必须剔除，避免 `java\tscript:` 绕过。 */
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;
/** 协议前缀：RFC 3986 的 scheme 语法。 */
const SCHEME_PATTERN = /^([a-z][a-z0-9+.-]*):/i;

/** 归一化 URL：去控制字符、去首尾空白；非字符串一律视为空。 */
export function normalizeUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS, '').trim();
}

/** 安全链接分类结果：站内路由 `#/` 或外链（http/https/mailto）。 */
export interface SafeLinkTarget {
  href: string;
  kind: 'internal' | 'external';
}

/**
 * 校验 http/https URL：
 * 1. `://` 之后必须紧跟非空 authority（首字符不能是 `/`、`\`、`?`、`#` 或空白），
 *    挡住 `https:///example.com/path`、`https://\example.com` 等被浏览器容错补全主机的畸形地址；
 * 2. 再经 `new URL(url)` 确认协议为 `http:`/`https:` 且主机名非空。
 */
const HTTP_WITH_AUTHORITY_PATTERN = /^https?:\/\/[^/\\?#\s]/i;

function isValidHttpUrl(url: string): boolean {
  if (!HTTP_WITH_AUTHORITY_PATTERN.test(url)) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * 判定链接是否可点击。
 *
 * <p>返回 `null` 表示拒绝：渲染层必须退化为不可点击纯文本，不输出任何 `href`。
 */
export function classifyLink(value: unknown): SafeLinkTarget | null {
  const url = normalizeUrl(value);
  if (!url) return null;
  // 站内路由：仅 `#/` 前缀，保持当前页跳转，不强制新标签。
  if (url.startsWith('#/')) return { href: url, kind: 'internal' };
  // 协议相对地址 `//evil.example/a` 没有可核验的协议，直接拒绝。
  if (url.startsWith('//')) return null;
  const scheme = SCHEME_PATTERN.exec(url);
  if (!scheme) return null;
  const protocol = scheme[1].toLowerCase();
  if (!SAFE_LINK_PROTOCOLS.has(protocol)) return null;
  if (protocol === 'mailto') {
    return url.slice('mailto:'.length).trim().length > 0 ? { href: url, kind: 'external' } : null;
  }
  return isValidHttpUrl(url) ? { href: url, kind: 'external' } : null;
}

/** 判定图片地址是否允许提供“显式打开”外链；`data:` / 协议相对 / 畸形或非法协议均返回 null。 */
export function classifyImageSource(value: unknown): SafeLinkTarget | null {
  const url = normalizeUrl(value);
  if (!url) return null;
  if (url.startsWith('//')) return null;
  const scheme = SCHEME_PATTERN.exec(url);
  if (!scheme) return null;
  const protocol = scheme[1].toLowerCase();
  if (!SAFE_IMAGE_PROTOCOLS.has(protocol)) return null;
  return isValidHttpUrl(url) ? { href: url, kind: 'external' } : null;
}

/**
 * `react-markdown` 的 `urlTransform` 实现：危险地址返回 `null`（删除属性），
 * 安全地址原样返回。`src` 只允许 http/https，`href` 走链接白名单。
 */
export function transformUrl(url: string, key: string): string | null {
  if (key === 'src') return classifyImageSource(url)?.href ?? null;
  if (key === 'href') return classifyLink(url)?.href ?? null;
  // 其余 URL 属性（如 `cite`、`poster`）不在本项目渲染范围内，统一删除最安全。
  return null;
}
