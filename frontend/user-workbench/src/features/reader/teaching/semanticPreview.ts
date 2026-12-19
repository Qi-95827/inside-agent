import { formatRawJsonNode, parseRawJsonTree, type RawJsonNode } from '../rawJsonTree';

export const SEMANTIC_MAX_UNWRAP_DEPTH = 2;
export const SEMANTIC_MAX_FIELD_BYTES = 256 * 1024;
export const SEMANTIC_MAX_TOTAL_NODES = 10_000;
export const SEMANTIC_PREVIEW_ROW_LIMIT = 3;
export const SEMANTIC_TABLE_PAGE_SIZE = 50;

/** 受控解包字段白名单（只允许顶层 content/entries 或 data.content/data.entries）。 */
const ALLOWED_UNWRAP_LEAF_KEYS = new Set(['content', 'entries']);
const ALLOWED_WRAPPER_KEY = 'data';

/** 噪声技术元字段黑名单（用于 TREE/对象摘要首屏降噪，完整字段仍在 L3 查看）。 */
const NOISE_META_KEYS = new Set([
  'startedAt',
  'finishedAt',
  'createdAt',
  'updatedAt',
  'requestId',
  'traceId',
  'spanId',
  'timestamp',
  'durationMs',
  'elapsedMs',
  'revision',
  'maskVersion',
  'schemaVersion',
  'eventSeq'
]);

export type MaterialOpenKind = 'TABLE' | 'CODE' | 'TEXT' | 'TREE' | 'ACTION';
const VALID_OPEN_AS = new Set<MaterialOpenKind>(['TABLE', 'CODE', 'TEXT', 'TREE', 'ACTION']);

export function validateOpenAs(value: string | undefined | null): MaterialOpenKind {
  if (value && VALID_OPEN_AS.has(value as MaterialOpenKind)) {
    return value as MaterialOpenKind;
  }
  return 'TEXT';
}

export type SemanticFailReason =
  | 'EMPTY'
  | 'NOT_JSON'
  | 'TRAILING_DATA'
  | 'SIZE_LIMIT'
  | 'NODE_LIMIT'
  | 'DEPTH_LIMIT'
  | 'DUPLICATE_KEYS'
  | 'BIG_INT'
  | 'NOT_SCALAR_TABLE'
  | 'EMPTY_TABLE';

export interface SemanticCell {
  kind: 'string' | 'number' | 'boolean' | 'null' | 'missing';
  raw: string;
  display: string;
}

export interface SemanticTableData {
  columns: string[];
  rows: Record<string, SemanticCell>[];
  totalRows: number;
  unwrappedPath: string[];
  parsedText: string;
}

export interface SemanticObjectEntry {
  key: string;
  kind: RawJsonNode['kind'];
  value: string;
}

export interface SemanticObjectSummary {
  entries: SemanticObjectEntry[];
  hiddenMetaCount: number;
  totalKeys: number;
  unwrappedPath: string[];
  parsedText: string;
}

export type SemanticPreviewResult =
  | { kind: 'table'; table: SemanticTableData }
  | { kind: 'object_summary'; summary: SemanticObjectSummary }
  | { kind: 'fallback'; rawText: string; failReason: SemanticFailReason };

const utf8Encoder = new TextEncoder();

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

function countNodes(node: RawJsonNode | null): number {
  if (!node) return 0;
  let total = 1;
  if (node.children) {
    for (const child of node.children) {
      total += countNodes(child);
    }
  }
  return total;
}

function findDirectChild(node: RawJsonNode, key: string): RawJsonNode | null {
  if (node.kind !== 'object' || !node.children) return null;
  return node.children.find(child => child.key === key) ?? null;
}

interface StrictJsonCheck {
  ok: true;
  root: RawJsonNode;
  nodeCount: number;
}

interface StrictJsonFail {
  ok: false;
  reason: SemanticFailReason;
}

function strictParseJson(text: string, maxNodes: number): StrictJsonCheck | StrictJsonFail {
  if (!text.trim()) {
    return { ok: false, reason: 'EMPTY' };
  }
  if (utf8ByteLength(text) > SEMANTIC_MAX_FIELD_BYTES) {
    return { ok: false, reason: 'SIZE_LIMIT' };
  }
  const trimmed = text.trim();
  const parsed = parseRawJsonTree(trimmed, { maxNodes, depth: 0 });
  if (parsed.truncatedNodes) {
    return { ok: false, reason: 'NODE_LIMIT' };
  }
  if (parsed.duplicateKeyCount > 0) {
    return { ok: false, reason: 'DUPLICATE_KEYS' };
  }
  if (parsed.bigIntCount > 0) {
    return { ok: false, reason: 'BIG_INT' };
  }
  if (!parsed.valid || !parsed.root) {
    return { ok: false, reason: 'NOT_JSON' };
  }
  if (parsed.root.endOffset !== trimmed.length) {
    return { ok: false, reason: 'TRAILING_DATA' };
  }
  return {
    ok: true,
    root: parsed.root,
    nodeCount: countNodes(parsed.root)
  };
}

function isScalarNode(node: RawJsonNode): boolean {
  return (
    node.kind === 'string' ||
    node.kind === 'number' ||
    node.kind === 'boolean' ||
    node.kind === 'null'
  );
}

function nodeToSemanticCell(node: RawJsonNode | undefined): SemanticCell {
  if (!node) {
    return { kind: 'missing', raw: '', display: 'MISSING' };
  }
  if (node.kind === 'boolean') {
    return { kind: 'boolean', raw: node.rawValue, display: node.rawValue };
  }
  if (node.kind === 'null') {
    return { kind: 'null', raw: 'null', display: 'null' };
  }
  if (node.kind === 'number') {
    return { kind: 'number', raw: node.rawValue, display: node.rawValue };
  }
  const decoded = node.decodedString ?? node.rawValue;
  return {
    kind: 'string',
    raw: node.rawValue,
    display: decoded === '' ? '""' : decoded
  };
}

function buildTableFromArray(
  node: RawJsonNode,
  unwrappedPath: string[]
): SemanticTableData | SemanticFailReason {
  const items = node.children ?? [];
  if (items.length === 0) return 'EMPTY_TABLE';

  const columns: string[] = [];
  const columnSet = new Set<string>();

  for (const item of items) {
    if (item.kind !== 'object') return 'NOT_SCALAR_TABLE';
    const props = item.children ?? [];
    for (const prop of props) {
      if (!isScalarNode(prop)) return 'NOT_SCALAR_TABLE';
      if (prop.key !== null && !columnSet.has(prop.key)) {
        columnSet.add(prop.key);
        columns.push(prop.key);
      }
    }
  }

  if (columns.length === 0) return 'NOT_SCALAR_TABLE';

  const rows: Record<string, SemanticCell>[] = items.map(item => {
    const map = new Map<string, RawJsonNode>();
    for (const prop of item.children ?? []) {
      if (prop.key !== null) map.set(prop.key, prop);
    }
    const row: Record<string, SemanticCell> = {};
    for (const col of columns) {
      row[col] = nodeToSemanticCell(map.get(col));
    }
    return row;
  });

  return {
    columns,
    rows,
    totalRows: rows.length,
    unwrappedPath,
    parsedText: formatRawJsonNode(node)
  };
}

function formatSummaryValue(node: RawJsonNode): string {
  if (node.kind === 'string') {
    const text = node.decodedString ?? node.rawValue;
    return text === '' ? '""' : text;
  }
  if (node.kind === 'array') {
    return `[${node.children?.length ?? 0}]`;
  }
  if (node.kind === 'object') {
    return `{${node.children?.length ?? 0}}`;
  }
  return node.rawValue;
}

function buildObjectSummary(node: RawJsonNode, unwrappedPath: string[]): SemanticObjectSummary {
  const children = node.children ?? [];
  let hiddenMetaCount = 0;
  const entries: SemanticObjectEntry[] = [];
  for (const child of children) {
    if (child.key === null) continue;
    if (NOISE_META_KEYS.has(child.key)) {
      hiddenMetaCount += 1;
      continue;
    }
    entries.push({
      key: child.key,
      kind: child.kind,
      value: formatSummaryValue(child)
    });
  }
  return {
    entries,
    hiddenMetaCount,
    totalKeys: children.length,
    unwrappedPath,
    parsedText: formatRawJsonNode(node)
  };
}

/**
 * 查找受控白名单内的嵌套候选（最多解包 2 层）：
 * - 顶层 content / entries
 * - 顶层 data.content / data.entries
 */
function findWhitelistedUnwrapTarget(
  node: RawJsonNode
): { path: string[]; child: RawJsonNode } | null {
  if (node.kind !== 'object') return null;

  for (const leafKey of ALLOWED_UNWRAP_LEAF_KEYS) {
    const leaf = findDirectChild(node, leafKey);
    if (leaf) return { path: [leafKey], child: leaf };
  }

  const dataNode = findDirectChild(node, ALLOWED_WRAPPER_KEY);
  if (dataNode && dataNode.kind === 'object') {
    for (const leafKey of ALLOWED_UNWRAP_LEAF_KEYS) {
      const leaf = findDirectChild(dataNode, leafKey);
      if (leaf) return { path: [ALLOWED_WRAPPER_KEY, leafKey], child: leaf };
    }
  }
  return null;
}

/**
 * 有界、安全、严格保真的语义预览解析器：
 * - 复用 rawJsonTree 保留重复键与超精度大整数检测；
 * - 遇超限（256 KiB / 10,000 节点 / 嵌套超过 2 层）、重复键、大整数、尾随字符或语法错误时 fail-closed 退回原文；
 * - 绝不合并 false / "" / null / 缺字段；绝不执行 HTML、脚本或外链。
 */
export function parseSemanticPreview(rawText: string): SemanticPreviewResult {
  const initial = strictParseJson(rawText, SEMANTIC_MAX_TOTAL_NODES);
  if (!initial.ok) {
    return { kind: 'fallback', rawText, failReason: initial.reason };
  }

  let current = initial.root;
  let totalNodes = initial.nodeCount;
  let unwrapDepth = 0;
  const unwrappedPath: string[] = [];

  while (current.kind === 'object') {
    const target = findWhitelistedUnwrapTarget(current);
    if (!target) break;

    if (target.child.kind === 'array') {
      const nextPath = [...unwrappedPath, ...target.path];
      const tableOrReason = buildTableFromArray(target.child, nextPath);
      if (typeof tableOrReason !== 'string') {
        return { kind: 'table', table: tableOrReason };
      }
      // 如果是受控包装下的非标量数组，退回当前对象摘要而非丢弃信息
      break;
    }

    if (target.child.kind === 'string') {
      const candidateText = target.child.decodedString ?? '';
      const trimmedCandidate = candidateText.trim();
      const looksJson =
        (trimmedCandidate.startsWith('[') && trimmedCandidate.endsWith(']')) ||
        (trimmedCandidate.startsWith('{') && trimmedCandidate.endsWith('}'));
      if (!looksJson) {
        break;
      }
      if (unwrapDepth >= SEMANTIC_MAX_UNWRAP_DEPTH) {
        return { kind: 'fallback', rawText, failReason: 'DEPTH_LIMIT' };
      }
      const remainingNodes = SEMANTIC_MAX_TOTAL_NODES - totalNodes;
      if (remainingNodes <= 0) {
        return { kind: 'fallback', rawText, failReason: 'NODE_LIMIT' };
      }
      const inner = strictParseJson(candidateText, remainingNodes);
      if (!inner.ok) {
        return { kind: 'fallback', rawText, failReason: inner.reason };
      }
      unwrapDepth += 1;
      totalNodes += inner.nodeCount;
      unwrappedPath.push(...target.path);
      current = inner.root;
      continue;
    }

    if (target.child.kind === 'object') {
      if (unwrapDepth >= SEMANTIC_MAX_UNWRAP_DEPTH) {
        return { kind: 'fallback', rawText, failReason: 'DEPTH_LIMIT' };
      }
      unwrapDepth += 1;
      unwrappedPath.push(...target.path);
      current = target.child;
      continue;
    }

    break;
  }

  if (current.kind === 'array') {
    const tableOrReason = buildTableFromArray(current, unwrappedPath);
    if (typeof tableOrReason === 'string') {
      return { kind: 'fallback', rawText, failReason: tableOrReason };
    }
    return { kind: 'table', table: tableOrReason };
  }

  if (current.kind === 'object') {
    return {
      kind: 'object_summary',
      summary: buildObjectSummary(current, unwrappedPath)
    };
  }

  return { kind: 'fallback', rawText, failReason: 'NOT_SCALAR_TABLE' };
}

export interface TablePageSlice {
  rows: Record<string, SemanticCell>[];
  pageIndex: number;
  pageCount: number;
  startIndex: number;
  endIndex: number;
}

export function sliceTablePage(
  table: SemanticTableData,
  pageIndex: number,
  pageSize: number = SEMANTIC_TABLE_PAGE_SIZE
): TablePageSlice {
  const safePageSize = Math.max(1, pageSize);
  const pageCount = Math.max(1, Math.ceil(table.totalRows / safePageSize));
  const clamped = Math.min(Math.max(0, pageIndex), pageCount - 1);
  const startIndex = clamped * safePageSize;
  const endIndex = Math.min(table.totalRows, startIndex + safePageSize);
  return {
    rows: table.rows.slice(startIndex, endIndex),
    pageIndex: clamped,
    pageCount,
    startIndex,
    endIndex
  };
}
