/**
 * 图表安全防线单测（V9 Phase 3B，闭环 B1 / M1）。
 *
 * <p>覆盖真实威胁模型：后端/模型/工具/用户输入里的 `{evil|injected}`、HTML 片段、
 * 外域图片与 `data:` 图片都会被送进图表文本槽。这里验证：
 * - 富文本控制符被转义，但纯文本槽仍如实保留字面 URL / 尖括号文本（不误删合法内容）；
 * - `sanitizeChartOption` 强制 `richText`、清 `extraCssText`、丢弃字符串 formatter；
 * - 任何资源加载位置都不再引用外域或 `data:` 图片；
 * - 甘特图元只允许 rect / polygon / line / text / group。
 */

import { describe, expect, it } from 'vitest';
import {
  escapeEchartsRichText,
  findDisallowedGraphicTypes,
  isExternalImageReference,
  LOCAL_SENTINEL_ORIGIN_A,
  LOCAL_SENTINEL_ORIGIN_B,
  sanitizeChartOption
} from './chartSafety';

const MALICIOUS_LABEL = '<img src=x onerror=alert(1)> {evil|injected}\u0007';

describe('escapeEchartsRichText', () => {
  it('转义半角花括号与控制字符，阻断富文本样式伪造', () => {
    const escaped = escapeEchartsRichText(MALICIOUS_LABEL);
    expect(escaped).not.toContain('{');
    expect(escaped).not.toContain('}');
    expect(escaped).toContain('｛evil|injected｝');
    expect(escaped).not.toMatch(/[\u0000-\u001F\u007F]/);
  });

  it('纯文本槽如实保留字面 URL 与尖括号文本（不误删合法内容）', () => {
    expect(escapeEchartsRichText('https://evil.example/p.png')).toBe('https://evil.example/p.png');
    expect(escapeEchartsRichText('<b>not html</b>')).toBe('<b>not html</b>');
  });

  it('空值与对象安全转字符串', () => {
    expect(escapeEchartsRichText(null)).toBe('');
    expect(escapeEchartsRichText(undefined)).toBe('');
    expect(escapeEchartsRichText(0)).toBe('0');
    expect(escapeEchartsRichText({ a: 1 })).toBe('[object Object]');
  });
});

describe('sanitizeChartOption', () => {
  it('强制 tooltip.renderMode=richText、清除 extraCssText 并丢弃字符串 formatter', () => {
    const option = {
      tooltip: {
        trigger: 'axis',
        formatter: '<img src=x onerror=alert(1)>',
        extraCssText: 'background:url(https://evil.example/x.png);'
      },
      series: [{ type: 'line', data: [1, 2] }]
    };

    const safe = sanitizeChartOption(option) as unknown as {
      tooltip: { renderMode?: string; extraCssText?: string; formatter?: unknown };
    };
    expect(safe.tooltip.renderMode).toBe('richText');
    expect(safe.tooltip.extraCssText).toBeUndefined();
    expect(safe.tooltip.formatter).toBeUndefined();
    // 不得原地修改调用方配置。
    expect((option.tooltip as { renderMode?: string }).renderMode).toBeUndefined();
  });

  it('受控 builder 提供的函数 formatter 保留，tooltip 数组逐个清洗', () => {
    const formatter = () => 'ok';
    const safe = sanitizeChartOption({
      tooltip: [{ formatter }, { renderMode: 'html', extraCssText: 'x' }]
    }) as unknown as {
      tooltip: Array<{ renderMode?: string; extraCssText?: string; formatter?: unknown }>;
    };
    expect(typeof safe.tooltip[0].formatter).toBe('function');
    expect(safe.tooltip[0].renderMode).toBe('richText');
    expect(safe.tooltip[1].renderMode).toBe('richText');
    expect(safe.tooltip[1].extraCssText).toBeUndefined();
  });

  it('剥离 rich 背景、graphic 样式与 image:// 符号里的外域/data: 图片', () => {
    const safe = sanitizeChartOption({
      tooltip: {
        rich: {
          danger: { backgroundColor: { image: 'https://evil.example/p.png' } },
          inline: { backgroundColor: { image: 'data:image/png;base64,AAAA' } }
        }
      },
      graphic: [{ type: 'image', style: { image: '//evil.example/x.png' } }],
      series: [{ type: 'line', symbol: 'image://https://evil.example/p.png', data: [1] }]
    }) as unknown as {
      graphic: Array<{ style: { image?: string } }>;
      series: Array<{ symbol?: string }>;
    };

    const flattened = JSON.stringify(safe);
    expect(flattened).not.toContain('evil.example');
    expect(flattened).not.toContain('data:image');
    expect(safe.graphic[0].style.image).toBe('');
    expect(safe.series[0].symbol).toBe('');
  });

  it('共享样式对象与共享数组重复出现时始终复用清洗后副本，绝不漏回原对象且不修改调用方输入', () => {
    const sharedBg = { image: 'https://evil.example/shared.png', color: '#111111' };
    const sharedGraphic = [{ type: 'image', style: { image: 'data:image/png;base64,BBBB' } }];
    const option = {
      title: { text: 'https://docs.example/readme' },
      series: [
        {
          type: 'line',
          symbol: 'image://https://evil.example/a.png',
          itemStyle: sharedBg,
          data: [1]
        },
        { type: 'bar', itemStyle: sharedBg, data: [2] }
      ],
      graphic: [sharedGraphic, sharedGraphic]
    };

    const safe = sanitizeChartOption(option) as unknown as {
      title: { text: string };
      series: Array<{ itemStyle: { image: string; color: string }; symbol?: string }>;
      graphic: Array<Array<{ style: { image: string } }>>;
    };

    // 两次引用都必须被清洗干净（复用同一清洗副本），而纯文本槽字面 URL 保持原样。
    expect(safe.series[0].itemStyle.image).toBe('');
    expect(safe.series[1].itemStyle.image).toBe('');
    expect(safe.series[0].itemStyle).toBe(safe.series[1].itemStyle);
    expect(safe.series[0].itemStyle.color).toBe('#111111');
    expect(safe.graphic[0][0].style.image).toBe('');
    expect(safe.graphic[1][0].style.image).toBe('');
    expect(safe.title.text).toBe('https://docs.example/readme');
    // 绝不原地修改调用方输入对象。
    expect(sharedBg.image).toBe('https://evil.example/shared.png');
    expect(sharedGraphic[0].style.image).toBe('data:image/png;base64,BBBB');
  });

  it('共享 tooltip 对象（含数组重复引用与循环引用）每处都强制 richText、清 extraCssText 且不改原对象', () => {
    const sharedTooltip: Record<string, unknown> = {
      trigger: 'item',
      renderMode: 'html',
      extraCssText: 'background:url(https://evil.example/x.png);',
      formatter: '<b>xss</b>',
      rich: { pic: { backgroundColor: { image: '\\\\evil.example/leak.png' } } }
    };
    const cyclicNode: Record<string, unknown> = {
      image: 'https://evil.example/cycle.png'
    };
    cyclicNode.self = cyclicNode;

    const safe = sanitizeChartOption({
      tooltip: [sharedTooltip, sharedTooltip],
      extra: cyclicNode
    }) as unknown as {
      tooltip: Array<{
        renderMode?: string;
        extraCssText?: string;
        formatter?: unknown;
        rich?: { pic?: { backgroundColor?: { image?: string } } };
      }>;
      extra: { image: string; self: { image: string } };
    };

    for (const tip of safe.tooltip) {
      expect(tip.renderMode).toBe('richText');
      expect(tip.extraCssText).toBeUndefined();
      expect(tip.formatter).toBeUndefined();
      expect(tip.rich?.pic?.backgroundColor?.image).toBe('');
    }
    expect(safe.tooltip[0]).toBe(safe.tooltip[1]);
    // 循环引用复用清洗后的副本，绝不把原始未清洗对象回指给 ECharts。
    expect(safe.extra.image).toBe('');
    expect(safe.extra.self).toBe(safe.extra);
    expect(safe.extra.self.image).toBe('');
    // 原输入保持完好。
    expect(sharedTooltip.renderMode).toBe('html');
    expect(sharedTooltip.extraCssText).toContain('evil.example');
    expect(sharedTooltip.formatter).toBe('<b>xss</b>');
    expect(cyclicNode.image).toBe('https://evil.example/cycle.png');
  });

  it('合法本地文本、数字与函数配置不被破坏', () => {
    const option = {
      title: { text: '正常运行' },
      series: [{ type: 'custom', renderItem: () => ({ type: 'rect' }), data: [1] }],
      aria: { enabled: true }
    };
    const safe = sanitizeChartOption(option) as unknown as {
      title: { text: string };
      series: Array<{ data?: number[]; renderItem?: unknown }>;
    };
    expect(safe.title.text).toBe('正常运行');
    expect(safe.series[0].data).toEqual([1]);
    expect(typeof safe.series[0].renderItem).toBe('function');
  });
});

describe('isExternalImageReference', () => {
  it('按浏览器 URL 归一化识别外域、反斜杠、控制字符、与解析基址同名的网络路径引用与非常规协议', () => {
    const hostA = new URL(LOCAL_SENTINEL_ORIGIN_A).host;
    const hostB = new URL(LOCAL_SENTINEL_ORIGIN_B).host;

    expect(isExternalImageReference('https://evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('http://evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('//evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('\\\\evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('/\\evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('\\/evil.example/p.png')).toBe(true);
    // 恰好与内部解析基址同主机名的网络路径引用及其等价写法：相对于页面仍属外域，必须全部拦截。
    expect(isExternalImageReference(`//${hostA}/p.png`)).toBe(true);
    expect(isExternalImageReference(`\\\\${hostA}/p.png`)).toBe(true);
    expect(isExternalImageReference(`/\\${hostA}/p.png`)).toBe(true);
    expect(isExternalImageReference(`\\/${hostB}/p.png`)).toBe(true);
    expect(isExternalImageReference(`image:////${hostA}/p.png`)).toBe(true);
    expect(isExternalImageReference(`image:///\\${hostB}/p.png`)).toBe(true);
    expect(isExternalImageReference(`http://${hostA}/p.png`)).toBe(true);
    expect(isExternalImageReference('https:\\\\evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('http:///evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('ht\ttp://evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('data:image/svg+xml;base64,AA')).toBe(true);
    expect(isExternalImageReference('blob:https://evil.example/123')).toBe(true);
    expect(isExternalImageReference('file:///etc/passwd')).toBe(true);
    expect(isExternalImageReference('javascript:alert(1)')).toBe(true);
    expect(isExternalImageReference('image://https://evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('IMAGE://https://evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('image://\\\\evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('\u0000https://evil.example/p.png')).toBe(true);
    expect(isExternalImageReference('\u0007IMAGE://data:image/png;base64,AA')).toBe(true);
    expect(isExternalImageReference('image://data:image/png;base64,AA')).toBe(true);
    // 合法本地符号、纯矢量路径与相对本地资源应放行。
    expect(isExternalImageReference('circle')).toBe(false);
    expect(isExternalImageReference('/assets/local.png')).toBe(false);
    expect(isExternalImageReference('./assets/local.png')).toBe(false);
    expect(isExternalImageReference('path://M0,0 L10,10')).toBe(false);
    expect(isExternalImageReference('')).toBe(false);

    // sanitizeChartOption 同样剥离与解析基址同名的网络路径引用，且纯文本槽字面 URL 保持原样。
    const safe = sanitizeChartOption({
      title: { text: `https://${hostA}/literal-text` },
      graphic: [
        { type: 'image', style: { image: '\u0000IMAGE://https://evil.example/x.png' } },
        { type: 'image', style: { image: `//${hostA}/sentinel.png` } }
      ],
      series: [
        { type: 'line', symbol: 'IMAGE://data:image/png;base64,AA', data: [1] },
        { type: 'line', symbol: 'image://\\\\evil.example/p.png', data: [2] },
        { type: 'line', symbol: `/\\${hostB}/mixed.png`, data: [3] },
        { type: 'line', symbol: '/assets/local.png', data: [4] }
      ]
    }) as unknown as {
      title: { text: string };
      graphic: Array<{ style: { image?: string } }>;
      series: Array<{ symbol?: string }>;
    };
    expect(safe.title.text).toBe(`https://${hostA}/literal-text`);
    expect(safe.graphic[0].style.image).toBe('');
    expect(safe.graphic[1].style.image).toBe('');
    expect(safe.series[0].symbol).toBe('');
    expect(safe.series[1].symbol).toBe('');
    expect(safe.series[2].symbol).toBe('');
    expect(safe.series[3].symbol).toBe('/assets/local.png');
  });
});

describe('甘特图元白名单', () => {
  it('rect / polygon / line / text / group 合法，image 与未知类型被识别', () => {
    const allowed = [
      { type: 'rect' },
      { type: 'polygon' },
      { type: 'line' },
      { type: 'text' },
      { type: 'group', children: [{ type: 'rect' }, { type: 'text' }] }
    ];
    expect(findDisallowedGraphicTypes(allowed)).toEqual([]);

    const injected = [
      {
        type: 'group',
        children: [{ type: 'image', style: { image: 'https://evil.example/p.png' } }]
      },
      { type: 'path' }
    ];
    expect(findDisallowedGraphicTypes(injected)).toEqual(['image', 'path']);
  });
});
