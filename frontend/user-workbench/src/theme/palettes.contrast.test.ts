/**
 * 双主题色板可读性校核（V9 Phase 3A）。
 *
 * <p>把「WCAG AA 对比度」从口头承诺变成可执行断言：
 * - 正文与标签：`>= 4.5:1`；
 * - 状态图标、聚焦环与图表主色：`>= 3:1`（非文本图形阈值）；
 * - 装饰性分隔线不追求 3:1（`DESIGN.md` 要求以 1px 低对比描边分层，不靠重阴影），
 *   因此只断言「可辨认」的下限，并在下方注释里明确这条边界，避免把装饰线误当信息载体。
 */

import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  darkSyntax,
  darkTokens,
  getChartPalette,
  getDiagramPalette,
  getResolvedTokens,
  getTimelinePalette,
  iaVarName,
  lightSyntax,
  lightTokens,
  parseHexColor,
  relativeLuminance,
  tokenDeclarations,
  type WorkbenchTokens
} from './palettes';

/** 取两位小数，失败信息里直接给出真实比值，便于定位。 */
function ratio(foreground: string, background: string): number {
  return Math.round(contrastRatio(foreground, background) * 100) / 100;
}

const AA_TEXT = 4.5;
const AA_GRAPHIC = 3;

const CASES: Array<{ mode: 'light' | 'dark'; tokens: WorkbenchTokens }> = [
  { mode: 'light', tokens: lightTokens },
  { mode: 'dark', tokens: darkTokens }
];

describe('色板基础能力', () => {
  it('十六进制解析支持 3 位与 6 位，非法输入返回 null', () => {
    expect(parseHexColor('#fff')).toEqual([255, 255, 255]);
    expect(parseHexColor('#1A73E8')).toEqual([26, 115, 232]);
    expect(parseHexColor('var(--wb-primary)')).toBeNull();
    expect(parseHexColor('#12345')).toBeNull();
  });

  it('相对亮度与对比度符合 WCAG 定义（黑白极值为 21:1）', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 5);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 2);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });

  it('Light / Dark 令牌键集合完全一致', () => {
    expect(Object.keys(darkTokens).sort()).toEqual(Object.keys(lightTokens).sort());
  });

  it('双轨令牌声明：--wb-* 与 --ia-* 同源输出且数量一致', () => {
    const light = tokenDeclarations('light');
    const dark = tokenDeclarations('dark');
    expect(Object.keys(lightTokens).length).toBeGreaterThan(100);
    expect(Object.keys(light).length).toBe(Object.keys(lightTokens).length * 2);
    expect(light['--wb-surface-glass']).toBe(lightTokens.surfaceGlass);
    expect(light['--ia-surface-glass']).toBe(lightTokens.surfaceGlass);
    expect(light[iaVarName('ctaBg')]).toBe(lightTokens.ctaBg);
    expect(dark['--ia-surface-glass']).toBe(darkTokens.surfaceGlass);
    expect(dark[iaVarName('glassBlurLg')]).toBe(darkTokens.glassBlurLg);
  });
});

describe.each(CASES)('$mode 模式可读性', ({ mode, tokens }) => {
  it('正文与次级文字在画布与纸面上均达到 AA 正文阈值', () => {
    expect(ratio(tokens.text, tokens.canvas)).toBeGreaterThanOrEqual(7);
    expect(ratio(tokens.text, tokens.surface)).toBeGreaterThanOrEqual(7);
    expect(ratio(tokens.textSecondary, tokens.surface)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.textSecondary, tokens.canvas)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.textStrong, tokens.surface)).toBeGreaterThanOrEqual(7);
  });

  it('强调色作为文字/图标时达到 AA', () => {
    expect(ratio(tokens.primary, tokens.surface)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.primary, tokens.canvas)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.primaryDeep, tokens.surface)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.link, tokens.surface)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('实心强调底上的文字达到 AA（浅色白字 / 深色深墨字）', () => {
    expect(ratio(tokens.textOnAccent, tokens.primarySolid)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('语义状态底色与前景文字达到 AA', () => {
    expect(ratio(tokens.successFg, tokens.successBg)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.warningFg, tokens.warningBg)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.errorFg, tokens.errorBg)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.infoFg, tokens.primarySofter)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.purpleFg, tokens.purpleBg)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.primaryText, tokens.primarySoft)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.neutralFg, tokens.neutralBg)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('状态图标与聚焦环达到非文本图形阈值', () => {
    expect(ratio(tokens.successAccent, tokens.surface)).toBeGreaterThanOrEqual(AA_GRAPHIC);
    expect(ratio(tokens.warningAccent, tokens.surface)).toBeGreaterThanOrEqual(AA_GRAPHIC);
    expect(ratio(tokens.errorAccent, tokens.surface)).toBeGreaterThanOrEqual(AA_GRAPHIC);
    expect(ratio(tokens.edgeActive, tokens.surface)).toBeGreaterThanOrEqual(AA_GRAPHIC);
  });

  it('装饰性描边保持可辨认但明确不承担信息（>= 1.2:1）', () => {
    // 设计红线要求「1px 语义边框 + 低对比分层」，因此这里给的是下限而非 AA 图形阈值。
    expect(ratio(tokens.outline, tokens.surface)).toBeGreaterThanOrEqual(1.2);
    expect(ratio(tokens.outlineStrong, tokens.surface)).toBeGreaterThanOrEqual(1.2);
  });

  it('浮层（Tooltip）文字与其底色达到 AA', () => {
    expect(ratio(tokens.tooltipFg, tokens.tooltipBg)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('液态玻璃令牌：CTA 与降级不透明底达到 AA，模糊半径可注入', () => {
    expect(ratio(tokens.ctaFg, tokens.ctaBg)).toBeGreaterThanOrEqual(AA_TEXT);
    // reduced-transparency 降级后必须仍然可读：正文与强调色都落在不透明底上。
    expect(ratio(tokens.text, tokens.surfaceGlassSolid)).toBeGreaterThanOrEqual(7);
    expect(ratio(tokens.accentMain, tokens.surfaceGlassSolid)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(ratio(tokens.textSecondary, tokens.surfaceGlassSolid)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(parseHexColor(tokens.surfaceGlassSolid), '降级底必须是不透明真实色值').not.toBeNull();
    expect(tokens.glassBlurSm).toMatch(/^\d+px$/);
    expect(tokens.glassBlurLg).toMatch(/^\d+px$/);
  });

  it('图表色板全部为可交给 Canvas 的真实十六进制色值', () => {
    const chart = getChartPalette(mode);
    const flat = [
      chart.primary,
      chart.primarySoft,
      chart.success,
      chart.successSoft,
      chart.warning,
      chart.warningSoft,
      chart.error,
      chart.errorSoft,
      chart.neutral,
      chart.neutralSoft,
      chart.purple,
      chart.teal,
      chart.orange,
      chart.axis,
      chart.splitLine,
      chart.tooltipBg,
      chart.tooltipFg,
      ...chart.series
    ];
    expect(flat.length).toBeGreaterThan(20);
    for (const color of flat) {
      expect(parseHexColor(color), `图表色必须是真实色值：${color}`).not.toBeNull();
    }
    expect(ratio(chart.tooltipFg, chart.tooltipBg)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(
      ratio(chart.axis, mode === 'dark' ? darkTokens.surface : lightTokens.surface)
    ).toBeGreaterThanOrEqual(AA_GRAPHIC);
  });

  it('甘特与图谱色板覆盖全部泳道/色调且均为真实色值', () => {
    const timeline = getTimelinePalette(mode);
    const diagram = getDiagramPalette(mode);
    expect(Object.keys(timeline.lanes).sort()).toEqual([
      'APPROVAL',
      'ATTEMPT',
      'CHECKPOINT',
      'COMPACTION',
      'MODEL',
      'NODE',
      'TOOL'
    ]);
    for (const color of [
      ...Object.values(timeline.lanes),
      ...Object.values(diagram.blue),
      diagram.grid
    ]) {
      expect(parseHexColor(color), `必须是真实色值：${color}`).not.toBeNull();
    }
    for (const tone of ['blue', 'green', 'amber', 'purple', 'red', 'gray'] as const) {
      const toneColors = diagram[tone];
      expect(parseHexColor(toneColors.accent)).not.toBeNull();
      expect(parseHexColor(toneColors.soft)).not.toBeNull();
      // 色调文字必须能在自己的柔底上读清：这是架构图谱卡片的最小可读性要求。
      expect(ratio(toneColors.text, toneColors.surface)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it('语法高亮在画布底上达到 AA', () => {
    const syntax = mode === 'dark' ? darkSyntax : lightSyntax;
    for (const [name, color] of Object.entries(syntax)) {
      expect(
        ratio(color, tokens.canvas),
        `语法令牌 ${name} 在画布底上对比度不足`
      ).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it('按模式取令牌与显式色板一致', () => {
    expect(getResolvedTokens(mode)).toEqual(mode === 'dark' ? darkTokens : lightTokens);
  });
});
