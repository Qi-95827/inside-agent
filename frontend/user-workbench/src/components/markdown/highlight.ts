/**
 * 本地白名单同步语法高亮（Step 2B）。
 *
 * <p>只从 `refractor/core` 静态注册固定语言集合，**严禁导入 `refractor/all`**，
 * 也绝不在运行时按语言名远程拉取语法包。未知语言、超长代码块与高亮异常统一返回
 * `null`，由渲染层退化为纯文本 `<pre><code>` 并保留一键复制。
 *
 * <p>高亮输出为 HAST，再经 `hast-util-to-jsx-runtime` 转成 React 节点；token 的
 * Prism 类型被映射为 `wb-tok-*` 语义类，颜色全部来自 `src/theme/` 注入的
 * `--wb-syn-*` CSS 变量，业务文件零硬编码色值。
 */

import { createElement, type ReactNode } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import type { Root } from 'hast';
import { refractor } from 'refractor/core';
import javascript from 'refractor/javascript';
import jsxLanguage from 'refractor/jsx';
import typescript from 'refractor/typescript';
import tsx from 'refractor/tsx';
import java from 'refractor/java';
import python from 'refractor/python';
import json from 'refractor/json';
import bash from 'refractor/bash';
import sql from 'refractor/sql';
import yaml from 'refractor/yaml';
import markup from 'refractor/markup';
import css from 'refractor/css';
import markdown from 'refractor/markdown';
import diff from 'refractor/diff';

/** 单块代码的高亮硬阈值：超过任一阈值直接在调用高亮前退化纯文本。 */
export const MAX_HIGHLIGHT_CHARS = 20_000;
export const MAX_HIGHLIGHT_LINES = 500;

/** 固定本地语言集合：与 Phase 2 概要设计 §4.2 的白名单一致。 */
const LOCAL_SYNTAXES = [
  javascript,
  jsxLanguage,
  typescript,
  tsx,
  java,
  python,
  json,
  bash,
  sql,
  yaml,
  markup,
  css,
  markdown,
  diff
];

// 注册顺序保证依赖关系：jsx 依赖 javascript，tsx 依赖 typescript + jsx。
for (const syntax of LOCAL_SYNTAXES) {
  try {
    refractor.register(syntax);
  } catch {
    // 重复注册或个别语言初始化失败不应阻断整个 Markdown 渲染；对应语言后续会退化为纯文本。
  }
}

/**
 * 公开准入的本地语言白名单与别名表（与 Phase 2 概要设计 §4.2 的 15 种语言一致）。
 *
 * <p>只有显式登记在本表中的语言名才允许进入高亮；`refractor.registered()` 仅用于二次确认
 * 语法是否已就绪，严禁放行由语法依赖传递注册的未公开名字（例如 `javascript`/`java` 传递注册的 `clike`）。
 */
export const PUBLIC_LANGUAGE_MAP: Record<string, string> = {
  javascript: 'javascript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  typescript: 'typescript',
  ts: 'typescript',
  tsx: 'tsx',
  java: 'java',
  python: 'python',
  py: 'python',
  python3: 'python',
  json: 'json',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'markup',
  html: 'markup',
  htm: 'markup',
  svg: 'markup',
  css: 'css',
  markdown: 'markdown',
  md: 'markdown',
  diff: 'diff'
};

/** Prism token 类型到语义类的映射；未列出的类型保留原类型名，便于 CSS 渐进补色。 */
const TOKEN_SEMANTIC: Record<string, string> = {
  keyword: 'keyword',
  atrule: 'keyword',
  important: 'keyword',
  string: 'string',
  char: 'string',
  'attr-value': 'string',
  comment: 'comment',
  prolog: 'comment',
  doctype: 'comment',
  cdata: 'comment',
  number: 'number',
  boolean: 'number',
  constant: 'number',
  symbol: 'number',
  function: 'function',
  'function-name': 'function',
  method: 'function',
  'class-name': 'class',
  'maybe-class-name': 'class',
  property: 'property',
  'attr-name': 'property',
  variable: 'property',
  parameter: 'property',
  operator: 'punctuation',
  punctuation: 'punctuation',
  entity: 'punctuation',
  url: 'punctuation',
  tag: 'tag',
  selector: 'tag',
  regex: 'regex',
  builtin: 'builtin',
  namespace: 'namespace',
  deleted: 'deleted',
  inserted: 'inserted'
};

/** 把 Prism 的 `token xxx` 类名转换为 `wb-tok-*` 语义类。 */
export function tokenClassName(raw?: string | null): string {
  const names = String(raw ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .filter(name => name !== 'token');
  if (names.length === 0) return 'wb-tok-plain';
  return names.map(name => `wb-tok-${TOKEN_SEMANTIC[name] ?? name}`).join(' ');
}

/**
 * 解析实际参与高亮的语言名。
 *
 * <p>准入完全由显式公开白名单 `PUBLIC_LANGUAGE_MAP` 决定，`refractor.registered` 只负责
 * 确认该语法已成功注册；未公开语言（含传递注册的 `clike`）一律返回 `null` 退化纯文本，
 * 不做任何网络查询或动态 `import()`。
 */
export function resolveHighlightLanguage(language?: string | null): string | null {
  const raw = String(language ?? '')
    .trim()
    .toLowerCase()
    .replace(/^language-/, '');
  if (!raw) return null;
  if (!Object.prototype.hasOwnProperty.call(PUBLIC_LANGUAGE_MAP, raw)) return null;
  const mapped = PUBLIC_LANGUAGE_MAP[raw];
  try {
    return refractor.registered(mapped) ? mapped : null;
  } catch {
    return null;
  }
}

/** 行数（空串按 1 行计）。 */
function lineCount(code: string): number {
  if (!code) return 1;
  return code.split('\n').length;
}

/** 是否因超长而必须跳过重型高亮（与语言是否受支持无关）。 */
export function isTooLongToHighlight(code: string): boolean {
  const value = String(code ?? '');
  return value.length > MAX_HIGHLIGHT_CHARS || lineCount(value) > MAX_HIGHLIGHT_LINES;
}

/** 是否可以调用 `refractor.highlight`：语言受支持且未超阈值。 */
export function canHighlight(code: string, language?: string | null): boolean {
  if (!resolveHighlightLanguage(language)) return false;
  return !isTooLongToHighlight(code);
}

/**
 * 高亮为 HAST；不可高亮、超长或解析抛错时返回 `null`。
 *
 * <p>调用前先完成白名单与阈值判定，确保超长代码块**不会进入** `refractor.highlight`。
 */
export function highlightToHast(code: string, language?: string | null): Root | null {
  const resolved = resolveHighlightLanguage(language);
  if (!resolved) return null;
  const value = String(code ?? '');
  if (isTooLongToHighlight(value)) return null;
  try {
    return refractor.highlight(value, resolved);
  } catch {
    return null;
  }
}

interface TokenSpanProps {
  className?: string;
  children?: ReactNode;
}

/** token 元素：把 Prism 类名改写成语义类，颜色由主题 CSS 变量控制。 */
function TokenSpan({ className, children }: TokenSpanProps) {
  return createElement('span', { className: tokenClassName(className) }, children);
}

/** 把高亮 HAST 转为 React 节点；返回 `null` 表示调用方必须走纯文本退化。 */
export function renderHighlighted(code: string, language?: string | null): ReactNode | null {
  const tree = highlightToHast(code, language);
  if (!tree) return null;
  return toJsxRuntime(tree, {
    Fragment,
    jsx,
    jsxs,
    ignoreInvalidStyle: true,
    components: { span: TokenSpan } as never
  });
}
