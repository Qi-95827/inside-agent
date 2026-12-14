/**
 * 原始 JSON 词法与结构解析器（零 JSON.parse 破坏）：
 *
 * <p>核心保真不变量：
 * - 大整数（如 9007199254740993123）保留原始数字字面量字符串，不被 IEEE-754 精度截断；
 * - 重复键（如 {"a":1,"a":2}）按出现顺序全部保留在 children 中，标注 duplicateIndex；
 * - 转义字符在 rawText 中原样保留，同时也支持解码嵌套 JSON 字符串查看；
 * - 支持大载荷安全上限（节点数与深度保护）与取消检查（shouldAbort）。
 */

export type RawJsonNodeKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface RawJsonNode {
  id: string;
  key: string | null;
  duplicateIndex?: number;
  kind: RawJsonNodeKind;
  rawValue: string;
  decodedString?: string;
  nestedJson?: RawJsonNode | null;
  children?: RawJsonNode[];
  startOffset: number;
  endOffset: number;
  path: string;
}

export interface RawJsonParseResult {
  valid: boolean;
  root: RawJsonNode | null;
  formattedText: string;
  duplicateKeyCount: number;
  bigIntCount: number;
  truncatedNodes: boolean;
  error?: string;
}

interface ScannerState {
  src: string;
  pos: number;
  len: number;
  nodeCount: number;
  maxNodes: number;
  truncatedNodes: boolean;
  duplicateKeyCount: number;
  bigIntCount: number;
  shouldAbort?: () => boolean;
}

function skipWs(st: ScannerState): void {
  while (st.pos < st.len) {
    const ch = st.src.charCodeAt(st.pos);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      st.pos += 1;
    } else {
      break;
    }
  }
}

function scanStringLiteral(
  st: ScannerState
): { raw: string; decoded: string; start: number; end: number } | null {
  if (st.src.charCodeAt(st.pos) !== 34) return null;
  const start = st.pos;
  st.pos += 1;
  while (st.pos < st.len) {
    const ch = st.src.charCodeAt(st.pos);
    if (ch === 92) {
      st.pos += 2;
      continue;
    }
    if (ch === 34) {
      st.pos += 1;
      const raw = st.src.slice(start, st.pos);
      let decoded = raw;
      try {
        decoded = JSON.parse(raw) as string;
      } catch {
        decoded = raw.slice(1, -1);
      }
      return { raw, decoded, start, end: st.pos };
    }
    st.pos += 1;
  }
  return null;
}

function scanNumberLiteral(
  st: ScannerState
): { raw: string; start: number; end: number; isBigInt: boolean } | null {
  const start = st.pos;
  if (st.src.charCodeAt(st.pos) === 45) st.pos += 1;
  const digitStart = st.pos;
  while (st.pos < st.len) {
    const ch = st.src.charCodeAt(st.pos);
    if (ch >= 48 && ch <= 57) st.pos += 1;
    else break;
  }
  if (st.pos === digitStart) return null;
  let isFloat = false;
  if (st.pos < st.len && st.src.charCodeAt(st.pos) === 46) {
    isFloat = true;
    st.pos += 1;
    while (st.pos < st.len) {
      const ch = st.src.charCodeAt(st.pos);
      if (ch >= 48 && ch <= 57) st.pos += 1;
      else break;
    }
  }
  if (st.pos < st.len && (st.src.charCodeAt(st.pos) === 101 || st.src.charCodeAt(st.pos) === 69)) {
    isFloat = true;
    st.pos += 1;
    if (st.pos < st.len && (st.src.charCodeAt(st.pos) === 43 || st.src.charCodeAt(st.pos) === 45)) {
      st.pos += 1;
    }
    while (st.pos < st.len) {
      const ch = st.src.charCodeAt(st.pos);
      if (ch >= 48 && ch <= 57) st.pos += 1;
      else break;
    }
  }
  const raw = st.src.slice(start, st.pos);
  let isBigInt = false;
  if (!isFloat) {
    const absDigits = raw.startsWith('-') ? raw.slice(1) : raw;
    if (absDigits.length > 15) {
      const num = Number(raw);
      if (!Number.isSafeInteger(num)) {
        isBigInt = true;
      }
    }
  }
  return { raw, start, end: st.pos, isBigInt };
}

function tryParseNestedJson(decoded: string, depth: number): RawJsonNode | null {
  if (depth > 2) return null;
  const trimmed = decoded.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    const inner = parseRawJsonTree(trimmed, { maxNodes: 400, depth: depth + 1 });
    return inner.valid ? inner.root : null;
  }
  return null;
}

function parseValue(
  st: ScannerState,
  key: string | null,
  path: string,
  depth: number,
  duplicateIndex?: number
): RawJsonNode | null {
  if (st.shouldAbort?.()) return null;
  if (st.nodeCount >= st.maxNodes) {
    st.truncatedNodes = true;
    return null;
  }
  skipWs(st);
  if (st.pos >= st.len) return null;

  const id = `n_${st.nodeCount++}`;
  const ch = st.src.charCodeAt(st.pos);

  if (ch === 123) {
    // '{'
    const startOffset = st.pos;
    st.pos += 1;
    skipWs(st);
    const children: RawJsonNode[] = [];
    const seenKeys = new Map<string, number>();

    if (st.pos < st.len && st.src.charCodeAt(st.pos) === 125) {
      st.pos += 1;
      return {
        id,
        key,
        duplicateIndex,
        kind: 'object',
        rawValue: '{}',
        children,
        startOffset,
        endOffset: st.pos,
        path
      };
    }

    while (st.pos < st.len) {
      skipWs(st);
      const keyToken = scanStringLiteral(st);
      if (!keyToken) return null;
      skipWs(st);
      if (st.src.charCodeAt(st.pos) !== 58) return null; // ':'
      st.pos += 1;

      const count = (seenKeys.get(keyToken.decoded) ?? 0) + 1;
      seenKeys.set(keyToken.decoded, count);
      if (count > 1) st.duplicateKeyCount += 1;

      const childPath = path === '$' ? `$.${keyToken.decoded}` : `${path}.${keyToken.decoded}`;
      const child = parseValue(
        st,
        keyToken.decoded,
        count > 1 ? `${childPath}#${count}` : childPath,
        depth + 1,
        count > 1 ? count : undefined
      );
      if (child) children.push(child);
      if (st.truncatedNodes) break;

      skipWs(st);
      if (st.src.charCodeAt(st.pos) === 44) {
        st.pos += 1;
        continue;
      }
      if (st.src.charCodeAt(st.pos) === 125) {
        st.pos += 1;
        break;
      }
      return null;
    }

    return {
      id,
      key,
      duplicateIndex,
      kind: 'object',
      rawValue: st.src.slice(startOffset, st.pos),
      children,
      startOffset,
      endOffset: st.pos,
      path
    };
  }

  if (ch === 91) {
    // '['
    const startOffset = st.pos;
    st.pos += 1;
    skipWs(st);
    const children: RawJsonNode[] = [];
    if (st.pos < st.len && st.src.charCodeAt(st.pos) === 93) {
      st.pos += 1;
      return {
        id,
        key,
        duplicateIndex,
        kind: 'array',
        rawValue: '[]',
        children,
        startOffset,
        endOffset: st.pos,
        path
      };
    }
    let idx = 0;
    while (st.pos < st.len) {
      const child = parseValue(st, `[${idx}]`, `${path}[${idx}]`, depth + 1);
      if (child) children.push(child);
      if (st.truncatedNodes) break;
      idx += 1;
      skipWs(st);
      if (st.src.charCodeAt(st.pos) === 44) {
        st.pos += 1;
        continue;
      }
      if (st.src.charCodeAt(st.pos) === 93) {
        st.pos += 1;
        break;
      }
      return null;
    }
    return {
      id,
      key,
      duplicateIndex,
      kind: 'array',
      rawValue: st.src.slice(startOffset, st.pos),
      children,
      startOffset,
      endOffset: st.pos,
      path
    };
  }

  if (ch === 34) {
    const tok = scanStringLiteral(st);
    if (!tok) return null;
    return {
      id,
      key,
      duplicateIndex,
      kind: 'string',
      rawValue: tok.raw,
      decodedString: tok.decoded,
      nestedJson: tryParseNestedJson(tok.decoded, depth),
      startOffset: tok.start,
      endOffset: tok.end,
      path
    };
  }

  if (ch === 116 && st.src.startsWith('true', st.pos)) {
    const startOffset = st.pos;
    st.pos += 4;
    return {
      id,
      key,
      duplicateIndex,
      kind: 'boolean',
      rawValue: 'true',
      startOffset,
      endOffset: st.pos,
      path
    };
  }

  if (ch === 102 && st.src.startsWith('false', st.pos)) {
    const startOffset = st.pos;
    st.pos += 5;
    return {
      id,
      key,
      duplicateIndex,
      kind: 'boolean',
      rawValue: 'false',
      startOffset,
      endOffset: st.pos,
      path
    };
  }

  if (ch === 110 && st.src.startsWith('null', st.pos)) {
    const startOffset = st.pos;
    st.pos += 4;
    return {
      id,
      key,
      duplicateIndex,
      kind: 'null',
      rawValue: 'null',
      startOffset,
      endOffset: st.pos,
      path
    };
  }

  const numTok = scanNumberLiteral(st);
  if (numTok) {
    if (numTok.isBigInt) st.bigIntCount += 1;
    return {
      id,
      key,
      duplicateIndex,
      kind: 'number',
      rawValue: numTok.raw,
      startOffset: numTok.start,
      endOffset: numTok.end,
      path
    };
  }

  return null;
}

/**
 * 基于已解析的保真节点树生成格式化文本（保留重复键与大整数原文）。
 */
export function formatRawJsonNode(node: RawJsonNode, indent = 0): string {
  const pad = '  '.repeat(indent);
  const childPad = '  '.repeat(indent + 1);
  if (node.kind === 'object') {
    const children = node.children ?? [];
    if (children.length === 0) return '{}';
    const lines = children.map(child => {
      const k = JSON.stringify(child.key ?? '');
      return `${childPad}${k}: ${formatRawJsonNode(child, indent + 1)}`;
    });
    return `{\n${lines.join(',\n')}\n${pad}}`;
  }
  if (node.kind === 'array') {
    const children = node.children ?? [];
    if (children.length === 0) return '[]';
    const lines = children.map(child => `${childPad}${formatRawJsonNode(child, indent + 1)}`);
    return `[\n${lines.join(',\n')}\n${pad}]`;
  }
  return node.rawValue;
}

export function parseRawJsonTree(
  text: string,
  options?: { maxNodes?: number; depth?: number; shouldAbort?: () => boolean }
): RawJsonParseResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      valid: false,
      root: null,
      formattedText: text,
      duplicateKeyCount: 0,
      bigIntCount: 0,
      truncatedNodes: false,
      error: 'empty'
    };
  }
  const st: ScannerState = {
    src: trimmed,
    pos: 0,
    len: trimmed.length,
    nodeCount: 0,
    maxNodes: options?.maxNodes ?? 4000,
    truncatedNodes: false,
    duplicateKeyCount: 0,
    bigIntCount: 0,
    shouldAbort: options?.shouldAbort
  };
  const root = parseValue(st, null, '$', options?.depth ?? 0);
  if (!root) {
    return {
      valid: false,
      root: null,
      formattedText: text,
      duplicateKeyCount: st.duplicateKeyCount,
      bigIntCount: st.bigIntCount,
      truncatedNodes: st.truncatedNodes,
      error: 'not_json'
    };
  }
  return {
    valid: true,
    root,
    formattedText: st.truncatedNodes ? trimmed : formatRawJsonNode(root),
    duplicateKeyCount: st.duplicateKeyCount,
    bigIntCount: st.bigIntCount,
    truncatedNodes: st.truncatedNodes
  };
}
