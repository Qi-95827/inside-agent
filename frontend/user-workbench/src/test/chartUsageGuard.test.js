/**
 * 图表引擎引用守卫（V9 Phase 3B）。
 *
 * <p>只允许 `src/components/charts/echartsRegistry.ts` 直接 `import` `echarts` / `echarts/*`，
 * 且只允许 `echarts/core`、`echarts/charts`、`echarts/components`、`echarts/renderers` 四个按需子入口。
 * 任何业务页面绕过 `WorkbenchChart` 直接引用整包，或出现 `import * as echarts from 'echarts'`，
 * 都会让本守卫失败——这是「charts 独立 chunk + 按需树摇」的静态保险。
 */

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const WORKBENCH_ROOT = path.resolve(__dirname, '..', '..');
const SRC_ROOT = path.join(WORKBENCH_ROOT, 'src');
/** 唯一允许直接引用 echarts 的文件。 */
const REGISTRY_PATH = 'src/components/charts/echartsRegistry.ts';
/** 允许的按需子入口（整包 `echarts` 本身被排除）。 */
const ALLOWED_SUBENTRIES = new Set([
  'echarts/core',
  'echarts/charts',
  'echarts/components',
  'echarts/renderers'
]);
const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx']);
const DIRECT_IMPORT_PATTERN = /\bfrom\s+['"](echarts(?:\/[^'"]*)?)['"]/g;
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*\(\s*['"](echarts(?:\/[^'"]*)?)['"]\s*\)/g;

function normalizeRelPath(value) {
  return String(value).replace(/\\/g, '/').replace(/^\.\//, '');
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

function isProductionSourceFile(relPath) {
  const normalized = normalizeRelPath(relPath);
  if (!SOURCE_EXTENSIONS.has(path.posix.extname(normalized))) return false;
  if (normalized.startsWith('src/test/')) return false;
  return !/\.test\.[^/]+$/.test(normalized);
}

/** 去掉注释再扫描：文档里举例的 `import ... from 'echarts'` 不应算违规。 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** 扫描一个文件的 echarts 引用，返回违规说明（空数组表示合规）。 */
function scanEchartsImports(relPath, source) {
  const file = normalizeRelPath(relPath);
  const code = stripComments(source);
  const hits = [];
  for (const pattern of [DIRECT_IMPORT_PATTERN, DYNAMIC_IMPORT_PATTERN]) {
    pattern.lastIndex = 0;
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1];
      if (file === REGISTRY_PATH) {
        if (!ALLOWED_SUBENTRIES.has(specifier)) {
          hits.push({ file, specifier, reason: 'registry 只允许按需子入口' });
        }
        continue;
      }
      hits.push({ file, specifier, reason: '只有 echartsRegistry 可以直接引用 echarts' });
    }
  }
  return hits;
}

describe('图表引擎引用守卫（Phase 3B）', () => {
  it('生产源码中只有 echartsRegistry 直接引用 echarts，且只走按需子入口', () => {
    const files = walkFiles(SRC_ROOT)
      .map(file => normalizeRelPath(path.relative(WORKBENCH_ROOT, file)))
      .filter(isProductionSourceFile);
    expect(files.length).toBeGreaterThan(100);

    const hits = files.flatMap(file =>
      scanEchartsImports(file, fs.readFileSync(path.join(WORKBENCH_ROOT, file), 'utf8'))
    );
    expect(
      hits,
      `发现绕过 WorkbenchChart 的 echarts 引用：\n${JSON.stringify(hits, null, 2)}`
    ).toEqual([]);
  });

  it('自测：整包引用、业务文件引用与非法子入口全部拦截', () => {
    expect(
      scanEchartsImports('src/features/evaluation/Foo.jsx', "import * as echarts from 'echarts';")
    ).toHaveLength(1);
    expect(
      scanEchartsImports('src/features/evaluation/Foo.jsx', "import { init } from 'echarts/core';")
    ).toHaveLength(1);
    expect(scanEchartsImports(REGISTRY_PATH, "import * as echarts from 'echarts';")).toEqual([
      { file: REGISTRY_PATH, specifier: 'echarts', reason: 'registry 只允许按需子入口' }
    ]);
    expect(
      scanEchartsImports(
        'src/components/charts/WorkbenchChartImpl.tsx',
        "await import('echarts/core');"
      )
    ).toHaveLength(1);

    // 合规写法不得误报。
    expect(scanEchartsImports(REGISTRY_PATH, "import * as echarts from 'echarts/core';")).toEqual(
      []
    );
    expect(
      scanEchartsImports(
        'src/components/charts/WorkbenchChartImpl.tsx',
        "import { echarts } from './echartsRegistry';"
      )
    ).toEqual([]);
    expect(
      scanEchartsImports(
        'src/features/evaluation/Foo.jsx',
        "import { WorkbenchChart } from '../../components/WorkbenchChart';"
      )
    ).toEqual([]);
  });
});
