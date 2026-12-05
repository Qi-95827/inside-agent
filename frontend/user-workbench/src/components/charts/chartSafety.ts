/**
 * 图表安全防线（V9 Phase 3B，闭环 B1 / M1）。
 *
 * <p>ECharts 的富文本标签语法 `{style|text}`、`rich` 配置与 `CustomChart` 的 `renderItem`
 * 都能渲染图片或伪造样式。所有来自后端、模型、工具、工作区与用户输入的动态文本，
 * 必须先经本文件的纯函数处理，再进入图表配置：
 *
 * 1. `escapeEchartsRichText`：转义 `{` / `}` 与控制字符，阻断 `{img|}` 之类的富文本注入；
 * 2. `sanitizeChartOption`：在 `setOption` 前强制 `tooltip.renderMode = 'richText'`、清除
 *    `extraCssText`、剥离任何外域 / `data:` / 非同源协议图片引用，并丢弃字符串型 `formatter`
 *    （只允许本仓库受控 builder 提供的函数 formatter）；对共享引用与循环引用始终复用**已清洗副本**，
 *    绝不把原始未清洗对象透传给 ECharts，也绝不原地修改调用方输入；
 * 3. `findDisallowedGraphicTypes`：校验甘特图 `renderItem` 产出的图元只包含
 *    `rect / polygon / line / text / group` 白名单，绝不出现 `image`。
 */

/** 富文本控制符：`{` / `}` 以及 ASCII 控制字符。 */
const RICH_TEXT_CONTROL_PATTERN = /[{}\u0000-\u001F\u007F]/g;

/**
 * 双哨兵不可达源：仅用于 WHATWG `URL` 差分归一化判定，绝不发起任何网络请求。
 *
 * <p>纯相对路径（如 `/assets/local.png`、`circle`）在两个不同基址下必定分别继承各自 origin；
 * 任何显式携带协议或主机名的地址（含 `//host`、`\\host`、`/\host`、`\/host` 以及恰好与任一哨兵
 * 同名的网络路径引用）绝不可能同时等于两个不同基址，从而从数学上杜绝哨兵碰撞。
 */
export const LOCAL_SENTINEL_ORIGIN_A = 'http://workbench-local-a.invalid';
export const LOCAL_SENTINEL_ORIGIN_B = 'http://workbench-local-b.invalid';

/** 甘特 `renderItem` 允许产出的图元类型白名单。 */
export const GANTT_GRAPHIC_TYPE_WHITELIST = ['rect', 'polygon', 'line', 'text', 'group'] as const;

/**
 * 转义 ECharts 富文本控制符。
 *
 * <p>用全角花括号替换半角，视觉上仍是“括号文本”，但不会再被解析成 `{style|content}`；
 * 控制字符替换为空格。纯文本槽中的字面 URL、尖括号文本会原样保留——它们不是注入。
 */
export function escapeEchartsRichText(value: unknown): string {
  if (value == null) return '';
  return String(value).replace(RICH_TEXT_CONTROL_PATTERN, character => {
    if (character === '{') return '｛';
    if (character === '}') return '｝';
    return ' ';
  });
}

/**
 * 判断资源加载位置的字符串是否指向外域、内联数据或非安全协议。
 *
 * <p>先剥离 ASCII 控制字符并大小写无关递归剥离 ECharts 的 `image://` 包装，
 * 再交由与浏览器一致的 WHATWG `URL` 解析器做归一化判定（覆盖 `\\host`、`https:\\host`、
 * `http:///host`、`ht\ttp://`、`data:`、`blob:`、`file:`、`javascript:` 等变体；
 * 解析失败默认 fail-closed 拦截）。允许纯矢量 `path://`、同源相对路径与 ECharts 内置符号名。
 */
export function isExternalImageReference(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return false;
  if (/^image:\/\//i.test(cleaned)) return isExternalImageReference(cleaned.slice(8));
  if (/^path:\/\//i.test(cleaned)) return false;
  // 独立拒绝任何网络路径引用（//、\\、/\、\/）与显式 http(s): 绝对地址，不依赖主机名对比。
  if (/^[/\\]{2}/.test(cleaned) || /^https?:/i.test(cleaned)) return true;
  try {
    const parsedA = new URL(cleaned, `${LOCAL_SENTINEL_ORIGIN_A}/`);
    const parsedB = new URL(cleaned, `${LOCAL_SENTINEL_ORIGIN_B}/`);
    return (
      parsedA.protocol !== 'http:' ||
      parsedB.protocol !== 'http:' ||
      parsedA.origin !== LOCAL_SENTINEL_ORIGIN_A ||
      parsedB.origin !== LOCAL_SENTINEL_ORIGIN_B
    );
  } catch {
    return true;
  }
}

/** 配置里可能承载图片地址的键名。 */
const IMAGE_KEYS = new Set(['image', 'symbol', 'icon', 'avatar']);

interface SanitizeState {
  /** 普通对象/数组 → 已清洗副本：共享引用与循环引用一律复用已清洗副本，绝不漏回原对象。 */
  nodeCache: WeakMap<object, unknown>;
  /** tooltip 对象/数组 → 已清洗 tooltip 副本：独立缓存，避免与普通节点互相污染。 */
  tooltipCache: WeakMap<object, unknown>;
}

function populateSanitizedObject(
  source: Record<string, unknown>,
  target: Record<string, unknown>,
  state: SanitizeState,
  stripExtraCssText: boolean
): void {
  for (const [key, raw] of Object.entries(source)) {
    // 字符串 formatter 一律丢弃：只允许受控 builder 提供的函数 formatter。
    if (key === 'formatter' && typeof raw === 'string') continue;
    if (stripExtraCssText && key === 'extraCssText') continue;
    // 外域 / data: / 非同源协议图片引用直接清空，保留字段形状但不加载任何外部资源。
    if (IMAGE_KEYS.has(key) && isExternalImageReference(raw)) {
      target[key] = '';
      continue;
    }
    if (key === 'tooltip') {
      target[key] = sanitizeTooltip(raw, state);
      continue;
    }
    target[key] = sanitizeNode(raw, state);
  }
}

function sanitizeNode(value: unknown, state: SanitizeState): unknown {
  if (value === null || typeof value !== 'object') return value;
  const cached = state.nodeCache.get(value);
  if (cached !== undefined) return cached;

  if (Array.isArray(value)) {
    const clone: unknown[] = [];
    state.nodeCache.set(value, clone);
    for (const item of value) clone.push(sanitizeNode(item, state));
    return clone;
  }

  const next: Record<string, unknown> = {};
  state.nodeCache.set(value, next);
  populateSanitizedObject(value as Record<string, unknown>, next, state, false);
  return next;
}

/** Tooltip 强制纯文本（richText）渲染，并清掉可注入 CSS 的 `extraCssText`（绝不修改原对象）。 */
function sanitizeTooltip(value: unknown, state: SanitizeState): unknown {
  if (value === null || typeof value !== 'object') return value;
  const cached = state.tooltipCache.get(value);
  if (cached !== undefined) return cached;

  if (Array.isArray(value)) {
    const clone: unknown[] = [];
    state.tooltipCache.set(value, clone);
    for (const item of value) clone.push(sanitizeTooltip(item, state));
    return clone;
  }

  const next: Record<string, unknown> = {};
  state.tooltipCache.set(value, next);
  populateSanitizedObject(value as Record<string, unknown>, next, state, true);
  next.renderMode = 'richText';
  return next;
}

/**
 * 图表配置兜底清洗：返回全新对象，绝不原地修改调用方配置，共享引用与循环引用均复用清洗后副本。
 *
 * <p>即使调用方漏写 `renderMode`，这里也会补齐 `'richText'`；即使误传 HTML 字符串
 * `formatter`，也会被丢弃，从运行时层面阻断 XSS 与静默外域请求。
 */
export function sanitizeChartOption<T>(option: T): T {
  return sanitizeNode(option, {
    nodeCache: new WeakMap(),
    tooltipCache: new WeakMap()
  }) as T;
}

/** 递归收集一组图元里出现的所有 `type`（含 `group.children`）。 */
export function collectGraphicTypes(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) collectGraphicTypes(item, out);
    return out;
  }
  if (node === null || typeof node !== 'object') return out;
  const record = node as Record<string, unknown>;
  if (typeof record.type === 'string') out.push(record.type);
  if (record.children) collectGraphicTypes(record.children, out);
  return out;
}

/** 返回白名单之外的图元类型（去重）；空数组表示全部合规。 */
export function findDisallowedGraphicTypes(node: unknown): string[] {
  const allowed = new Set<string>(GANTT_GRAPHIC_TYPE_WHITELIST);
  return Array.from(new Set(collectGraphicTypes(node))).filter(type => !allowed.has(type));
}
