export const INLINE_DIFF_MAX_LINES = 400;
export const INLINE_DIFF_MAX_CHARS = 128 * 1024;

export interface LineDiffRow {
  kind: 'context' | 'removed' | 'added';
  leftLine: number | null;
  rightLine: number | null;
  text: string;
}

export interface LineDiffResult {
  rows: LineDiffRow[];
  added: number;
  removed: number;
  truncated: boolean;
}

function splitAndBound(text: string): { lines: string[]; truncated: boolean } {
  const truncatedChars = text.length > INLINE_DIFF_MAX_CHARS;
  const bounded = truncatedChars ? text.slice(0, INLINE_DIFF_MAX_CHARS) : text;
  const normalized = bounded.replace(/\r\n/g, '\n');
  const allLines = normalized.split('\n');
  const truncatedLines = allLines.length > INLINE_DIFF_MAX_LINES;
  return {
    lines: truncatedLines ? allLines.slice(0, INLINE_DIFF_MAX_LINES) : allLines,
    truncated: truncatedChars || truncatedLines
  };
}

/**
 * 纯函数 LCS 行级差异计算（硬上限 400 行 / 128 KiB）：
 * - 对大文件或超长文本安全截断并标注 truncated: true，避免 O(N*M) 阻塞主线程；
 * - 零转义执行，输出纯文本行交由 React 文本节点渲染。
 */
export function computeLineDiff(beforeText: string, afterText: string): LineDiffResult {
  const left = splitAndBound(beforeText);
  const right = splitAndBound(afterText);
  const truncated = left.truncated || right.truncated;
  const a = left.lines;
  const b = right.lines;
  const n = a.length;
  const m = b.length;

  // 共享前/后缀裁剪大幅减少常见小改动的 DP 规模
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    suffix += 1;
  }

  const rows: LineDiffRow[] = [];
  for (let i = 0; i < prefix; i += 1) {
    rows.push({ kind: 'context', leftLine: i + 1, rightLine: i + 1, text: a[i] });
  }

  const midA = a.slice(prefix, n - suffix);
  const midB = b.slice(prefix, m - suffix);
  const p = midA.length;
  const q = midB.length;

  let added = 0;
  let removed = 0;

  if (p > 0 || q > 0) {
    const dp: Int32Array[] = Array.from({ length: p + 1 }, () => new Int32Array(q + 1));
    for (let i = p - 1; i >= 0; i -= 1) {
      for (let j = q - 1; j >= 0; j -= 1) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < p && j < q) {
      if (midA[i] === midB[j]) {
        rows.push({
          kind: 'context',
          leftLine: prefix + i + 1,
          rightLine: prefix + j + 1,
          text: midA[i]
        });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        rows.push({
          kind: 'removed',
          leftLine: prefix + i + 1,
          rightLine: null,
          text: midA[i]
        });
        removed += 1;
        i += 1;
      } else {
        rows.push({
          kind: 'added',
          leftLine: null,
          rightLine: prefix + j + 1,
          text: midB[j]
        });
        added += 1;
        j += 1;
      }
    }
    while (i < p) {
      rows.push({
        kind: 'removed',
        leftLine: prefix + i + 1,
        rightLine: null,
        text: midA[i]
      });
      removed += 1;
      i += 1;
    }
    while (j < q) {
      rows.push({
        kind: 'added',
        leftLine: null,
        rightLine: prefix + j + 1,
        text: midB[j]
      });
      added += 1;
      j += 1;
    }
  }

  for (let k = 0; k < suffix; k += 1) {
    const leftIdx = n - suffix + k;
    const rightIdx = m - suffix + k;
    rows.push({
      kind: 'context',
      leftLine: leftIdx + 1,
      rightLine: rightIdx + 1,
      text: a[leftIdx]
    });
  }

  return { rows, added, removed, truncated };
}
