import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * V9 Phase 0 前端静态防退化守卫。
 *
 * 设计口径：
 * 1. 扫描与比对逻辑全部抽成纯函数，可用内存字符串直接做正反自测，避免守空空转；
 * 2. 生产源码扫描严格排除 `*.test.*` 与 `src/test/**`，防止守卫自身与测试夹具自命中；
 * 3. 所有相对路径统一归一化为 `/` 正斜杠，保证 Windows 与 Linux 结果一致。
 */

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKBENCH_ROOT = path.resolve(THIS_DIR, '../..');
const SRC_ROOT = path.join(WORKBENCH_ROOT, 'src');
const INDEX_HTML_PATH = path.join(WORKBENCH_ROOT, 'index.html');
const COLOR_BASELINE_PATH = path.join(THIS_DIR, 'hardcodedColorBaseline.json');
const ZH_LOCALE_PATH = path.join(SRC_ROOT, 'i18n/locales/zh-CN.json');
const EN_LOCALE_PATH = path.join(SRC_ROOT, 'i18n/locales/en-US.json');

/** 生产源码扩展名白名单：与 V9 Phase 0 守卫口径一致。 */
const SOURCE_EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx'];
const SOURCE_EXTENSION_SET = new Set(SOURCE_EXTENSIONS);
/** 守卫自身与被测夹具的排除前缀：`src/test/**` 同时承载守卫与本文件的夹具。 */
const TEST_PATH_PREFIXES = ['src/test/'];
/** 色值守卫额外排除 `src/theme/**`：主题令牌是唯一允许定义具体色彩的位置。 */
const THEME_PATH_PREFIX = 'src/theme/';
/** 测试文件后缀：守卫与夹具必须排除，否则反例会命中守卫自身。 */
const TEST_FILE_PATTERN = /\.test\.[^/]+$/;
/** 色值基线中声明的扫描口径（由上面的常量派生，避免守卫实现与文档口径漂移）。 */
const BASELINE_SCAN_SCOPE = {
  root: 'src',
  extensions: SOURCE_EXTENSIONS,
  excludedPaths: [
    `${THEME_PATH_PREFIX}**`,
    ...TEST_PATH_PREFIXES.map(prefix => `${prefix}**`),
    '**/*.test.*'
  ]
};

/**
 * 硬编码十六进制色值匹配式（V9 Phase 3A 收紧）。
 *
 * <p>同时拦截 **3 位、6 位、8 位** 十六进制色值，并用负向后视排除标识符/路由片段
 * （`#/runs` 这类 HashRouter 路由因为 `#` 后不是十六进制字符，天然不会命中）。
 */
const COLOR_PATTERN_SOURCE =
  '(?<![A-Za-z0-9_-])#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})\\b';
const COLOR_PATTERN = new RegExp(COLOR_PATTERN_SOURCE, 'g');

/**
 * 静态浅底防反弹规则（V9 Phase 3A 新增，闭环 HLD 的 Minor 1）。
 *
 * <p>暗色模式最刺眼的问题不是十六进制色值，而是写死的近白 `rgba(255,255,255,...)` /
 * `rgba(232,240,254,...)` 半透明蒙层：它们在浅色下几乎不可见，切暗色后立刻变成一块雾白。
 * 因此这里按「RGB 三通道均 ≥ 224 且不含主题变量」判定静态浅底，命中即拦截。
 * 合法写法：`rgba(var(--wb-shadow-rgb), .16)`、`color-mix(in srgb, var(--wb-surface) 55%, transparent)`、
 * `transparent` 与任何深色半透明（阴影、遮罩）。
 */
const RGBA_PATTERN = /\brgba?\(([^)]*)\)/gi;
const LIGHT_BACKGROUND_CHANNEL_FLOOR = 224;

/** 解析单个 RGB 通道：兼容 0–255 数值与 CSS Color 4 百分比写法（`100%` → `255`）。 */
function parseRgbChannel(token) {
  const trimmed = String(token ?? '').trim();
  if (!trimmed) return Number.NaN;
  if (trimmed.endsWith('%')) {
    const percent = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(percent) ? (percent / 100) * 255 : Number.NaN;
  }
  return Number.parseFloat(trimmed);
}

/** 半透明色 RGB 通道下限：仅用于识别“近白蒙层”，不参与任何业务判定。 */

/** 危险 HTML 入口规则：任意一条命中都必须让守卫失败。 */
const DANGEROUS_HTML_RULES = [
  { rule: 'dangerouslySetInnerHTML', pattern: /dangerouslySetInnerHTML/g },
  { rule: 'rehype-raw', pattern: /rehype-raw/g }
];

/** 外网 CDN 域名（含其子域）：命中即拦截，必须改为本地打包资源。 */
const CDN_HOSTS = [
  'jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'ajax.googleapis.com',
  'code.jquery.com',
  'esm.sh',
  'esm.run',
  'skypack.dev',
  'jspm.dev',
  'bootstrapcdn.com',
  'cdn.tailwindcss.com',
  'staticfile.org',
  'bootcdn.net',
  'bootcss.com',
  'rawgit.com',
  'gitcdn.link',
  'cdn.sheetjs.com'
];
/** 抓取 URL 主机名（含协议相对写法 `//host/...`），loopback 与 `localhost` 不会命中本模式。 */
const URL_HOST_PATTERN = /(?:https?:)?\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

/** 语言包键量下限：防止两个语言包被清空或截断后 1:1 校验空转。 */
const MIN_LOCALE_KEY_COUNT = 2000;
/** 生产源码文件量下限：防止扫描范围被误缩到 0 后守卫空转。 */
const MIN_PRODUCTION_FILE_COUNT = 100;

// ---------------------------------------------------------------------------
// 纯函数区：不触碰文件系统，可用内存字符串独立测试。
// ---------------------------------------------------------------------------

/** 归一化相对路径：统一正斜杠并去掉前导 `./`。 */
function normalizeRelPath(value) {
  return String(value).replace(/\\/g, '/').replace(/^\.\//, '');
}

/** 归一化违规行指纹：压缩空白后 trim，使格式化换行不影响频次统计。 */
function normalizeLine(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/** 判断是否为需要守卫的生产源码文件（含 `src/theme/**`）。 */
function isProductionSourceFile(relPath) {
  const normalized = normalizeRelPath(relPath);
  if (!SOURCE_EXTENSION_SET.has(path.posix.extname(normalized))) return false;
  if (TEST_PATH_PREFIXES.some(prefix => normalized.startsWith(prefix))) return false;
  return !TEST_FILE_PATTERN.test(normalized);
}

/** 判断是否属于硬编码色值扫描范围：在普通生产源码基础上额外排除 `src/theme/**`。 */
function isColorScannedFile(relPath) {
  const normalized = normalizeRelPath(relPath);
  return isProductionSourceFile(normalized) && !normalized.startsWith(THEME_PATH_PREFIX);
}

/** 按行匹配规则集合，返回带行号的命中列表。 */
function findRuleHits(relPath, source, rules) {
  const file = normalizeRelPath(relPath);
  const hits = [];
  source.split(/\r?\n/).forEach((line, index) => {
    for (const { rule, pattern } of rules) {
      pattern.lastIndex = 0;
      if (pattern.test(line)) hits.push({ file, rule, line: index + 1 });
    }
  });
  return hits;
}

/** 扫描危险 HTML 入口（`dangerouslySetInnerHTML` / `rehype-raw`）。 */
function scanDangerousHtml(relPath, source) {
  return findRuleHits(relPath, source, DANGEROUS_HTML_RULES);
}

/** 判断主机名是否属于外网 CDN（含子域）。 */
function isCdnHost(host) {
  const normalized = String(host).toLowerCase();
  return CDN_HOSTS.some(cdn => normalized === cdn || normalized.endsWith(`.${cdn}`));
}

/** 扫描外网 CDN 硬编码 URL。 */
function scanCdnUrls(relPath, source) {
  const file = normalizeRelPath(relPath);
  const hits = [];
  source.split(/\r?\n/).forEach((line, index) => {
    for (const match of line.matchAll(URL_HOST_PATTERN)) {
      const host = match[1].toLowerCase();
      if (!isCdnHost(host)) continue;
      hits.push({ file, host, url: match[0], line: index + 1 });
    }
  });
  return hits;
}

/** 把嵌套语言包拍平成 `a.b.c` 形式的键数组（数组与标量都视为叶子）。 */
function flattenLocaleKeys(node, prefix = '', out = []) {
  for (const [key, value] of Object.entries(node)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenLocaleKeys(value, full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

/**
 * 采集单个文件的硬编码色值命中。
 * 返回 `count`（色值总处数）与 `lines`（归一化违规行 → 出现次数），后者即“违规行指纹多重集”。
 */
function collectColorHits(relPath, source) {
  const file = normalizeRelPath(relPath);
  const lines = {};
  let count = 0;
  for (const raw of source.split(/\r?\n/)) {
    const matches = raw.match(COLOR_PATTERN);
    if (!matches) continue;
    count += matches.length;
    const fingerprint = normalizeLine(raw);
    lines[fingerprint] = (lines[fingerprint] ?? 0) + 1;
  }
  return { file, count, lines };
}

/**
 * 采集单个文件里写死的近白半透明底色（暗色模式白块来源）。
 *
 * <p>只在「不含 `var(` / `color-mix(`」的前提下判定：主题变量写法永远合法，
 * 因为它会随 `[data-wb-theme]` 解析成深浅两套真实色值。
 */
function collectLightBackgroundHits(relPath, source) {
  const file = normalizeRelPath(relPath);
  const hits = [];
  source.split(/\r?\n/).forEach((line, index) => {
    for (const match of line.matchAll(RGBA_PATTERN)) {
      const body = match[1];
      if (/var\(|color-mix\(/i.test(body)) continue;
      // 兼容逗号分隔（rgba(255, 255, 255, 0.9)）与 CSS Color 4 空格/斜杠写法（rgb(255 255 255 / 90%)）。
      const rgbPart = body.split('/')[0] ?? '';
      const tokens = rgbPart
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean);
      if (tokens.length < 3) continue;
      const channels = tokens.slice(0, 3).map(parseRgbChannel);
      if (channels.some(value => !Number.isFinite(value))) continue;
      if (channels.every(value => value >= LIGHT_BACKGROUND_CHANNEL_FLOOR)) {
        hits.push({ file, line: index + 1, value: match[0] });
      }
    }
  });
  return hits;
}

/**
 * 对比基线与当前扫描结果，返回三类违规：
 * - `newFiles`：未登记在基线中的文件出现硬编码色值；
 * - `countExceeded`：既有文件色值计数增加；
 * - `newLines`：既有文件出现超出基线频次的新违规行（挡住“删旧色、写新色”）。
 */
function compareColorBaseline(baselineFiles, currentHits) {
  const newFiles = [];
  const countExceeded = [];
  const newLines = [];

  const baseline = baselineFiles ?? {};
  for (const hit of currentHits) {
    if (hit.count <= 0) continue;
    const base = baseline[hit.file];
    if (!base) {
      newFiles.push({ file: hit.file, count: hit.count, lineCount: Object.keys(hit.lines).length });
      continue;
    }
    if (hit.count > base.count) {
      countExceeded.push({ file: hit.file, baseline: base.count, current: hit.count });
    }
    const baseLines = base.lines ?? {};
    for (const [line, count] of Object.entries(hit.lines)) {
      const allowed = baseLines[line] ?? 0;
      if (count > allowed)
        newLines.push({ file: hit.file, line, baseline: allowed, current: count });
    }
  }

  return { newFiles, countExceeded, newLines };
}

// ---------------------------------------------------------------------------
// 文件系统适配层：仅做遍历与读取，判定逻辑全部复用上面的纯函数。
// ---------------------------------------------------------------------------

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

function toRelPath(absPath) {
  return normalizeRelPath(path.relative(WORKBENCH_ROOT, absPath));
}

function readUtf8(absPath) {
  return fs.readFileSync(absPath, 'utf8');
}

function listProductionFiles() {
  return walkFiles(SRC_ROOT).filter(file => isProductionSourceFile(toRelPath(file)));
}

/** 色值扫描文件集：生产源码去掉 `src/theme/**`。 */
function listColorScannedFiles() {
  return listProductionFiles().filter(file => isColorScannedFile(toRelPath(file)));
}

function readColorBaseline() {
  return JSON.parse(readUtf8(COLOR_BASELINE_PATH));
}

/** 把命中列表格式化成可读的失败信息。 */
function formatHits(rows) {
  return rows.map(row => JSON.stringify(row)).join('\n');
}

describe('V9 Phase 0 前端静态防退化守卫', () => {
  describe('生产源码：零 XSS 危险入口', () => {
    it('生产源码中不存在 dangerouslySetInnerHTML 与 rehype-raw', () => {
      const files = listProductionFiles();
      expect(files.length, '生产源码文件数异常偏低，请确认扫描范围是否被误改。').toBeGreaterThan(
        MIN_PRODUCTION_FILE_COUNT
      );

      const hits = files.flatMap(file => scanDangerousHtml(toRelPath(file), readUtf8(file)));
      expect(hits, `发现危险 HTML 入口：\n${formatHits(hits)}`).toEqual([]);
    });
  });

  describe('生产源码与 index.html：零外网 CDN', () => {
    it('生产源码与 index.html 中不存在外网 CDN 硬编码 URL', () => {
      const files = [...listProductionFiles(), INDEX_HTML_PATH];
      const hits = files.flatMap(file => scanCdnUrls(toRelPath(file), readUtf8(file)));
      expect(hits, `发现外网 CDN 硬编码 URL（必须改为本地打包）：\n${formatHits(hits)}`).toEqual(
        []
      );
    });
  });

  describe('中英 i18n：键集合 1:1 对齐', () => {
    it('zh-CN 与 en-US 的全部嵌套键严格一致', () => {
      const zhKeys = flattenLocaleKeys(JSON.parse(readUtf8(ZH_LOCALE_PATH))).sort();
      const enKeys = flattenLocaleKeys(JSON.parse(readUtf8(EN_LOCALE_PATH))).sort();

      expect(zhKeys.length, '中文语言包键量异常偏低。').toBeGreaterThan(MIN_LOCALE_KEY_COUNT);
      expect(enKeys.length, '英文语言包键量异常偏低。').toBeGreaterThan(MIN_LOCALE_KEY_COUNT);

      const enSet = new Set(enKeys);
      const zhSet = new Set(zhKeys);
      const onlyZh = zhKeys.filter(key => !enSet.has(key));
      const onlyEn = enKeys.filter(key => !zhSet.has(key));

      expect(onlyZh, `仅中文存在的键（前 20 条）：${onlyZh.slice(0, 20).join(', ')}`).toEqual([]);
      expect(onlyEn, `仅英文存在的键（前 20 条）：${onlyEn.slice(0, 20).join(', ')}`).toEqual([]);
      // 同时校验按键数量，挡住“同一路径被重复展开/同名重复键”导致的漏网。
      expect(zhKeys.length).toBe(enKeys.length);
    });
  });

  describe('硬编码色值：双层防反弹基线', () => {
    it('基线与守卫扫描口径一致（防止基线被静默放宽）', () => {
      const baseline = readColorBaseline();
      expect(baseline.schemaVersion).toBe(1);
      expect(baseline.pattern).toBe(COLOR_PATTERN.source);
      expect(baseline.scan).toEqual(BASELINE_SCAN_SCOPE);
      expect(baseline.fileCount).toBe(Object.keys(baseline.files).length);

      const summed = Object.values(baseline.files).reduce((total, entry) => total + entry.count, 0);
      expect(baseline.totalCount).toBe(summed);
    });

    it('未越过「按文件计数 + 违规行指纹多重集」基线', () => {
      const baseline = readColorBaseline();
      const files = listColorScannedFiles();
      expect(files.length, '生产源码文件数异常偏低，请确认扫描范围是否被误改。').toBeGreaterThan(
        MIN_PRODUCTION_FILE_COUNT
      );

      const currentHits = files
        .map(file => collectColorHits(toRelPath(file), readUtf8(file)))
        .filter(hit => hit.count > 0);

      const { newFiles, countExceeded, newLines } = compareColorBaseline(
        baseline.files,
        currentHits
      );

      expect(
        newFiles,
        `未登记文件新增硬编码色值（必须改用主题语义令牌）：\n${formatHits(newFiles)}`
      ).toEqual([]);
      expect(
        countExceeded,
        `既有文件硬编码色值计数上升（只允许减少）：\n${formatHits(countExceeded)}`
      ).toEqual([]);
      expect(
        newLines,
        `既有文件出现超出基线频次的违规行（删旧色、写新色同属违规）：\n${formatHits(newLines)}`
      ).toEqual([]);

      const currentTotal = currentHits.reduce((total, hit) => total + hit.count, 0);
      expect(currentTotal, '硬编码色值总量必须只减不增。').toBeLessThanOrEqual(baseline.totalCount);
    });

    it('基线已收紧到零：任何新增硬编码色值都会立刻失败', () => {
      const baseline = readColorBaseline();
      expect(baseline.totalCount).toBe(0);
      expect(baseline.fileCount).toBe(0);
      expect(Object.keys(baseline.files)).toEqual([]);
    });
  });

  describe('静态浅底 rgba 白块：零容忍（暗色模式白块防反弹）', () => {
    it('生产源码中不存在写死的近白半透明底色', () => {
      const files = listColorScannedFiles();
      const hits = files.flatMap(file =>
        collectLightBackgroundHits(toRelPath(file), readUtf8(file))
      );
      expect(
        hits,
        `发现写死的近白半透明底色（切暗色会变成白块，必须改为 var(--wb-*) 或 color-mix）：\n${formatHits(hits)}`
      ).toEqual([]);
    });
  });

  describe('守卫纯函数正反自测（防止守卫空转）', () => {
    it('识别扫描范围：普通守卫含 theme，色值守卫排除 theme 与测试文件', () => {
      expect(isProductionSourceFile('src/features/runs/RunDetailPage.jsx')).toBe(true);
      expect(isProductionSourceFile('src/features/runs/HandoffEdgeDrawer.tsx')).toBe(true);
      // 零 XSS/零 CDN 守卫必须覆盖主题目录，否则 theme 可成为藏匿点。
      expect(isProductionSourceFile('src/theme/googleTheme.js')).toBe(true);
      expect(isProductionSourceFile('src/test/setup.js')).toBe(false);
      expect(isProductionSourceFile('src/features/studio/StudioPage.test.tsx')).toBe(false);
      expect(isProductionSourceFile('src/styles/global.css')).toBe(false);

      // 色值守卫单独排除主题目录：主题令牌是唯一允许定义具体色彩的位置。
      expect(isColorScannedFile('src/theme/googleTheme.js')).toBe(false);
      expect(isColorScannedFile('src/features/runs/RunDetailPage.jsx')).toBe(true);
      expect(isColorScannedFile('src/test/setup.js')).toBe(false);
    });

    it('拦截 dangerouslySetInnerHTML', () => {
      const source = [
        'export function UnsafeHtml({ html }) {',
        '  return <div dangerouslySetInnerHTML={{ __html: html }} />;',
        '}'
      ].join('\n');

      const hits = scanDangerousHtml('src/components/UnsafeHtml.jsx', source);
      expect(hits).toEqual([
        { file: 'src/components/UnsafeHtml.jsx', rule: 'dangerouslySetInnerHTML', line: 2 }
      ]);
    });

    it('拦截 rehype-raw 引用', () => {
      const source = ["import rehypeRaw from 'rehype-raw';", '', 'export default rehypeRaw;'].join(
        '\n'
      );

      const hits = scanDangerousHtml('src/components/UnsafeMarkdown.tsx', source);
      expect(hits).toEqual([
        { file: 'src/components/UnsafeMarkdown.tsx', rule: 'rehype-raw', line: 1 }
      ]);
    });

    it('拦截外网 CDN 链接（含协议相对写法）', () => {
      const scriptTag =
        '<script src="https://cdn.jsdelivr.net/npm/echarts@5/dist/echarts.min.js"></script>';
      expect(scanCdnUrls('index.html', scriptTag).map(hit => hit.host)).toEqual([
        'cdn.jsdelivr.net'
      ]);

      const fontLink = '<link rel="stylesheet" href="//fonts.googleapis.com/css2?family=Inter" />';
      expect(scanCdnUrls('index.html', fontLink).map(hit => hit.host)).toEqual([
        'fonts.googleapis.com'
      ]);

      // 典型 CDN 家族的其它写法（unpkg / cdnjs / gstatic）同样必须命中。
      expect(
        scanCdnUrls(
          'index.html',
          '<script src="https://unpkg.com/react@19/umd/react.js"></script>'
        ).map(hit => hit.host)
      ).toEqual(['unpkg.com']);
      expect(
        scanCdnUrls('index.html', '<link href="https://cdnjs.cloudflare.com/x.css" rel="x" />').map(
          hit => hit.host
        )
      ).toEqual(['cdnjs.cloudflare.com']);
      expect(
        scanCdnUrls(
          'src/styles/global.css',
          "@font-face { src: url('https://fonts.gstatic.com/s/inter.woff2'); }"
        ).map(hit => hit.host)
      ).toEqual(['fonts.gstatic.com']);

      // 合法本地资源与后端地址不得误报。
      expect(
        scanCdnUrls('index.html', '<script type="module" src="/src/main.jsx"></script>')
      ).toEqual([]);
      expect(scanCdnUrls('src/api/client.ts', "const base = 'http://127.0.0.1:8088/api';")).toEqual(
        []
      );
      expect(
        scanCdnUrls('src/api/client.ts', "const base = 'https://api.deepseek.com/v1';")
      ).toEqual([]);
    });

    it('拦截 3 / 6 / 8 位十六进制色值，放行 HashRouter 的 #/ 路由', () => {
      expect(collectColorHits('src/x/A.jsx', "const a = '#fff';").count).toBe(1);
      expect(collectColorHits('src/x/A.jsx', "const b = '#1A73E8';").count).toBe(1);
      expect(collectColorHits('src/x/A.jsx', "const c = '#1A73E880';").count).toBe(1);
      expect(collectColorHits('src/x/A.jsx', 'const d = "#ABCDEF";').count).toBe(1);
      // HashRouter 路由、标识符与普通文本不得误报。
      expect(collectColorHits('src/x/A.jsx', "navigate('#/runs');").count).toBe(0);
      expect(collectColorHits('src/x/A.jsx', 'const hash = sha256Hex;').count).toBe(0);
      expect(collectColorHits('src/x/A.jsx', 'const id = issueNo123;').count).toBe(0);
    });

    it('拦截写死的近白半透明底色（含大小写、空格分隔与百分比通道），放行主题变量与 color-mix', () => {
      const blocked = [
        "sx={{ bgcolor: 'rgba(255, 255, 255, 0.88)' }}",
        "border: '1px solid rgba(232,240,254,.94)'",
        "background: 'rgba(243, 232, 253, 0.18)'",
        "background: 'rgba(230, 244, 234, 0.2)'",
        "background: 'rgba(254, 247, 224, 0.28)'",
        "background: 'rgb(255, 255, 255)'",
        "background: 'RGB(255, 255, 255)'",
        "background: 'RGBA(240, 244, 248, 0.9)'",
        "background: 'rgb(255 255 255 / 90%)'",
        "background: 'rgba(100% 100% 100% / 0.85)'",
        "background: 'rgb(92%, 95%, 100%)'"
      ];
      for (const line of blocked) {
        expect(collectLightBackgroundHits('src/x/A.jsx', line).length, `应拦截：${line}`).toBe(1);
      }

      const allowed = [
        "boxShadow: '0 1px 3px rgba(var(--wb-shadow-rgb), 0.16)'",
        "background: 'rgb(var(--wb-surface-rgb) / 90%)'",
        "background: 'color-mix(in srgb, var(--wb-surface) 55%, transparent)'",
        "background: 'rgba(25, 103, 210, 0.45)'",
        "background: 'rgb(25 103 210 / 45%)'",
        "background: 'rgb(10% 20% 30% / 80%)'",
        "background: 'rgba(0, 0, 0, 0.56)'",
        "background: 'transparent'",
        "background: 'var(--wb-overlay-bg)'"
      ];
      for (const line of allowed) {
        expect(collectLightBackgroundHits('src/x/A.jsx', line), `应放行：${line}`).toEqual([]);
      }
    });

    it('拦截未登记新文件中的硬编码色值', () => {
      const baselineFiles = {
        'src/features/legacy/OldPanel.jsx': {
          count: 1,
          // 既有违规行：内容保持不变时允许继续存在。
          lines: { "const style = { color: '#123456' };": 1 }
        }
      };
      const currentHits = [
        collectColorHits(
          'src/features/legacy/OldPanel.jsx',
          "const style = { color: '#123456' };\n"
        ),
        collectColorHits('src/features/brand/NewBadge.tsx', "export const accent = '#ABCDEF';\n")
      ];

      const result = compareColorBaseline(baselineFiles, currentHits);
      expect(result.newFiles).toEqual([
        { file: 'src/features/brand/NewBadge.tsx', count: 1, lineCount: 1 }
      ]);
      expect(result.countExceeded).toEqual([]);
      expect(result.newLines).toEqual([]);
    });

    it('既有文件删一处旧违规行、同时新增一条不同内容的新违规行仍被拦截', () => {
      const baselineFiles = {
        'src/features/runs/LegacyPanel.jsx': {
          count: 2,
          lines: {
            "const primary = '#111111';": 1,
            "const secondary = '#222222';": 1
          }
        }
      };
      // 总处数仍为 2：按文件计数守卫不会报警，必须由违规行指纹多重集兜住。
      const rewritten = ["const primary = '#333333';", "const secondary = '#222222';"].join('\n');

      const result = compareColorBaseline(baselineFiles, [
        collectColorHits('src/features/runs/LegacyPanel.jsx', rewritten)
      ]);

      expect(result.newFiles).toEqual([]);
      expect(result.countExceeded).toEqual([]);
      expect(result.newLines).toEqual([
        {
          file: 'src/features/runs/LegacyPanel.jsx',
          line: "const primary = '#333333';",
          baseline: 0,
          current: 1
        }
      ]);
    });

    it('拦截既有文件色值计数上升（含同内容行重复出现）', () => {
      const baselineFiles = {
        'src/features/runs/LegacyPanel.jsx': {
          count: 2,
          lines: {
            "const primary = '#111111';": 1,
            "const secondary = '#222222';": 1
          }
        }
      };
      const duplicated = [
        "const primary = '#111111';",
        "const primary = '#111111';",
        "const secondary = '#222222';"
      ].join('\n');

      const result = compareColorBaseline(baselineFiles, [
        collectColorHits('src/features/runs/LegacyPanel.jsx', duplicated)
      ]);
      expect(result.countExceeded).toEqual([
        { file: 'src/features/runs/LegacyPanel.jsx', baseline: 2, current: 3 }
      ]);
      expect(result.newLines).toEqual([
        {
          file: 'src/features/runs/LegacyPanel.jsx',
          line: "const primary = '#111111';",
          baseline: 1,
          current: 2
        }
      ]);
    });

    it('合规输入必须全部通过', () => {
      // 1) 主题语义令牌不是硬编码色值。
      const themedSource = [
        "const styles = { color: 'var(--wb-text-primary)', borderColor: 'var(--wb-border)' };",
        'const radius = 8;'
      ].join('\n');
      expect(collectColorHits('src/components/ThemedCard.tsx', themedSource).count).toBe(0);

      // 2) 合法 JSX 不含危险入口。
      const safeComponent = [
        'export function SafeMarkdown({ text }) {',
        '  return <p>{text}</p>;',
        '}'
      ].join('\n');
      expect(scanDangerousHtml('src/components/SafeMarkdown.tsx', safeComponent)).toEqual([]);

      // 3) 本地资源与 loopback 不触发 CDN 守卫。
      const safeHtml = [
        '<!doctype html>',
        '<link rel="icon" href="/favicon.svg" />',
        '<script type="module" src="/src/main.jsx"></script>'
      ].join('\n');
      expect(scanCdnUrls('index.html', safeHtml)).toEqual([]);

      // 4) 清洁（只减不增）不算违规。
      const baselineFiles = {
        'src/features/runs/LegacyPanel.jsx': {
          count: 2,
          lines: {
            "const primary = '#111111';": 1,
            "const secondary = '#222222';": 1
          }
        }
      };
      const cleaned = compareColorBaseline(baselineFiles, [
        collectColorHits('src/features/runs/LegacyPanel.jsx', "const secondary = '#222222';\n")
      ]);
      expect(cleaned).toEqual({ newFiles: [], countExceeded: [], newLines: [] });

      // 5) 中英语言包嵌套键拍平后一致。
      const zh = { common: { save: '保存', items: '{count} 项' }, nav: { home: '首页' } };
      const en = { common: { save: 'Save', items: '{count} items' }, nav: { home: 'Home' } };
      expect(flattenLocaleKeys(zh).sort()).toEqual(flattenLocaleKeys(en).sort());

      // 6) 缺键必须能被识别。
      const brokenEn = { common: { save: 'Save' }, nav: { home: 'Home' } };
      const zhKeys = flattenLocaleKeys(zh).sort();
      const brokenEnKeys = flattenLocaleKeys(brokenEn).sort();
      const brokenEnSet = new Set(brokenEnKeys);
      expect(zhKeys.filter(key => !brokenEnSet.has(key))).toEqual(['common.items']);
    });
  });
});
