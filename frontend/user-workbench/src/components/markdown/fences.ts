/**
 * CommonMark 围栏代码块流式未闭合判定（M2）。
 *
 * <p>作为本地零依赖 rehype AST 标记插件运行在 `react-markdown` 同一次 `unified` 管道内：
 * 1. 先沿 HAST 最右侧路径（跳过纯空白文本节点）定位最后一个实质元素；若文档末尾已开启任何新兄弟节点
 *    （例如退出列表后顶格新起的空引用块 `>`、新列表项 `- `、分割线或正文段落），历史 `<pre>` 不会落在
 *    最右侧路径上，立即恢复正常高亮，绝不把已退出容器的历史块误判为当前流式尾块；
 * 2. 再结合 `remark-parse` 保留的 `<pre>` 源码偏移（`start.offset` / `end.offset`）、沿途容器深度
 *    （`blockquote` / `li`）与 `<code>` 正文，严格按 CommonMark 规则区分：
 *    - 同一引用块内仍在流入的空引用行（如 `> ~~~js\n> const a = 1;\n> `）→ 保持纯文本；
 *    - 已退出原容器（如 `- ~~~js\n  const n = 1;\n\n>`、`> ~~~js\n> const a = 1;\n\n>`、
 *      `> > ~~~js\n> > const a = 1;\n> `）→ 立即恢复高亮；
 *    - 4 空格缩进代码块、已闭合围栏块、4 空格伪闭合行与四反引号/波浪号内嵌三反引号。
 */

import type { Element, Root, RootContent } from 'hast';

/** 内部 HAST 标记属性：仅由 `CodeBlockPre` 读取，不向真实 DOM 透传。 */
export const STREAMING_UNCLOSED_ATTR = 'dataWbUnclosedFence';

/** 开启围栏：0~3 空格 + ≥3 个同种围栏字符 + 可选 info string。 */
const OPEN_FENCE_PATTERN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
/** 闭合围栏：允许外层容器前缀（空白/制表符/引用符号）+ ≥3 个围栏字符 + 仅尾随空白。 */
const CLOSE_FENCE_PATTERN = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/;

interface RightmostPreHit {
  pre: Element;
  blockquoteDepth: number;
  listItemDepth: number;
  innermostContainer: 'blockquote' | 'li' | null;
}

function isBlankTextNode(node: RootContent): boolean {
  return node.type === 'text' && /^[\r\n\t ]*$/.test(node.value ?? '');
}

function extractHastText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const candidate = node as { type?: string; value?: unknown; children?: unknown[] };
  if (candidate.type === 'text') return String(candidate.value ?? '');
  if (Array.isArray(candidate.children)) return candidate.children.map(extractHastText).join('');
  return '';
}

/** 沿 HAST 最右侧主干向下定位最后一个实质元素；若不是 `<pre>` 则返回 `null`。 */
function findRightmostPre(root: Root): RightmostPreHit | null {
  let current: Root | Element = root;
  let blockquoteDepth = 0;
  let listItemDepth = 0;
  let innermostContainer: 'blockquote' | 'li' | null = null;

  while (Array.isArray(current.children)) {
    const children: RootContent[] = current.children as RootContent[];
    const meaningful = children.filter(child => !isBlankTextNode(child));
    if (meaningful.length === 0) return null;
    const last = meaningful[meaningful.length - 1];
    if (last.type !== 'element') return null;
    if (last.tagName === 'pre') {
      return { pre: last, blockquoteDepth, listItemDepth, innermostContainer };
    }
    if (last.tagName === 'blockquote') {
      blockquoteDepth += 1;
      innermostContainer = 'blockquote';
    } else if (last.tagName === 'li') {
      listItemDepth += 1;
      innermostContainer = 'li';
    }
    current = last;
  }

  return null;
}

/**
 * 校验 `<pre>` 之后的尾部残留字符是否仍处于同一个容器内。
 *
 * <p>同一引用块刚流出的空引用行（如 `> `）的 `>` 数量严格等于 `blockquoteDepth` 且中间无空行；
 * 一旦出现空行或 `>` 深度减少/变化（例如退出内层 `> >` 回到外层 `>`，或退回外层引用块脱离列表），
 * 即判定已离开原容器。
 */
export function isTrailingInsideContainer(
  trailing: string,
  blockquoteDepth: number,
  listItemDepth: number,
  innermostContainer: 'blockquote' | 'li' | null
): boolean {
  const normalized = trailing.replace(/\r\n?/g, '\n');
  if (normalized === '' || /^[\n\t ]*$/.test(normalized)) {
    // 引用块内一旦出现空行（`\n\n`），原引用块即已结束。
    if (blockquoteDepth > 0 && /\n\s*\n/.test(normalized)) return false;
    return true;
  }
  if (!/^[\s>]*$/.test(normalized)) return false;
  if (/\n\s*\n/.test(normalized)) return false;

  const lines = normalized.split('\n').filter(line => line.length > 0);
  for (const line of lines) {
    let rest = line;
    let quotes = 0;
    // 外层存在列表缩进时，首个 `>` 前允许列表缩进空白；其余按 CommonMark 最多 3 空格。
    if (listItemDepth > 0 && blockquoteDepth > 0) {
      const first = /^[ \t]*> ?/.exec(rest);
      if (first) {
        quotes += 1;
        rest = rest.slice(first[0].length);
      }
    }
    while (true) {
      const match = /^ {0,3}> ?/.exec(rest);
      if (!match) break;
      quotes += 1;
      rest = rest.slice(match[0].length);
    }
    if (quotes !== blockquoteDepth) return false;
    if (!/^[ \t]*$/.test(rest)) return false;
    // 最内层是列表项且位于引用块内时，裸 `> `（后无列表缩进）表示已退回外层引用块。
    if (innermostContainer === 'li' && quotes > 0 && rest.length === 0) return false;
  }
  return true;
}

/**
 * 纯函数判定：某个围栏 `<pre>` 的源码切片与正文是否处于未闭合态（不含容器路径检查）。
 */
export function hasUnclosedFenceSyntax(rawSlice: string, rawCodeText: string): boolean {
  const normalized = rawSlice.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const opening = OPEN_FENCE_PATTERN.exec(rawLines[0] ?? '');
  if (!opening) return false;

  const openChar = opening[2][0] as '`' | '~';
  const openLength = opening[2].length;
  // CommonMark：反引号围栏的 info string 不允许再出现反引号。
  if (openChar === '`' && opening[3].includes('`')) return false;

  if (rawLines.length < 2) return true;

  const lastLine = rawLines[rawLines.length - 1];
  const closing = CLOSE_FENCE_PATTERN.exec(lastLine);
  const lastLineIsFence =
    closing !== null && closing[1][0] === openChar && closing[1].length >= openLength;
  if (!lastLineIsFence) return true;

  // 空围栏块（如 ```js\n``` 或 ```js\n\n```）由解析器归约为空串，末行已是闭合围栏即视为已闭合。
  if (rawCodeText === '') return false;

  // 非空块：解析器已消费闭合围栏而不计入 rawCodeText，因此闭合块物理行数必为 bodyLines + 2。
  // 4 空格缩进伪闭合行或长度不足的内嵌围栏会计入 rawCodeText，使 rawLines.length !== bodyLines + 2。
  const normalizedCode = rawCodeText.replace(/\r\n?/g, '\n');
  const bodyLines = normalizedCode.replace(/\n$/, '').split('\n').length;
  return rawLines.length !== bodyLines + 2;
}

/** 在 HAST 树中定位当前唯一处于流式末尾且尚未闭合的围栏 `<pre>` 元素；无则返回 `null`。 */
export function findStreamingUnclosedPre(source: string, root: Root): Element | null {
  const hit = findRightmostPre(root);
  if (!hit) return null;
  const { pre, blockquoteDepth, listItemDepth, innermostContainer } = hit;
  const codeEl = pre.children.find(
    (child): child is Element => child.type === 'element' && child.tagName === 'code'
  );
  if (!codeEl) return null;

  const startOffset = pre.position?.start?.offset;
  const endOffset = pre.position?.end?.offset;
  if (
    typeof startOffset !== 'number' ||
    typeof endOffset !== 'number' ||
    startOffset < 0 ||
    endOffset < startOffset ||
    endOffset > source.length
  ) {
    return null;
  }

  if (
    !isTrailingInsideContainer(
      source.slice(endOffset),
      blockquoteDepth,
      listItemDepth,
      innermostContainer
    )
  ) {
    return null;
  }

  const rawSlice = source.slice(startOffset, endOffset);
  const rawCodeText = extractHastText(codeEl);
  return hasUnclosedFenceSyntax(rawSlice, rawCodeText) ? pre : null;
}

/** 本地零依赖 rehype 插件：在流式态下仅标记最右侧仍在原容器内未闭合的 `<pre>`。 */
export function createStreamingFencePlugin(source: string) {
  return () => (tree: Root) => {
    const target = findStreamingUnclosedPre(source, tree);
    if (!target) return;
    target.properties = {
      ...(target.properties ?? {}),
      [STREAMING_UNCLOSED_ATTR]: true
    };
  };
}
