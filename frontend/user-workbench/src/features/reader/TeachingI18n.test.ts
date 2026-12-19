import { describe, expect, it } from 'vitest';
import zhCN from '../../i18n/locales/zh-CN.json';
import enUS from '../../i18n/locales/en-US.json';

const zh = zhCN as Record<string, string>;
const en = enUS as Record<string, string>;

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
}

describe('2.2 teaching 词典', () => {
  it('zh-CN / en-US 的 teaching.* 键 1:1 且占位符一致', () => {
    const zhKeys = Object.keys(zh)
      .filter(key => key.startsWith('teaching.'))
      .sort();
    const enKeys = Object.keys(en)
      .filter(key => key.startsWith('teaching.'))
      .sort();
    expect(zhKeys).toEqual(enKeys);
    expect(zhKeys.length).toBeGreaterThan(180);
    for (const key of zhKeys) {
      expect(zh[key].trim().length, key).toBeGreaterThan(0);
      expect(en[key].trim().length, key).toBeGreaterThan(0);
      expect(placeholders(zh[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('运行期动态拼出的状态、选项和规则后缀都已有双语翻译', () => {
    for (const prefix of [
      'teaching.t01.title.completed',
      'teaching.t01.title.failed',
      'teaching.t01.title.cancelled',
      'teaching.t01.title.limited',
      'teaching.t01.title.blocked',
      'teaching.t01.title.interrupted',
      'teaching.choice.option.1',
      'teaching.choice.option.2',
      'teaching.choice.option.3',
      'teaching.rule.T01',
      'teaching.rule.V01',
      'teaching.rule.S03',
      'teaching.rule.W01',
      'teaching.rule.S04',
      'teaching.rule.B01'
    ]) {
      expect(zh[prefix], `${prefix} zh-CN`).toBeTruthy();
      expect(en[prefix], `${prefix} en-US`).toBeTruthy();
    }
  });
});
