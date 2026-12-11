import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import SkillJitLedger from './SkillJitLedger';
import { setModuleLocale } from '../../../i18n';

const recorded = [
  {
    number: 2,
    assembly: {
      components: {
        skillIndexCards: [
          {
            skillId: 'ANALYZE_EVIDENCE',
            name: '问题分析',
            summary: '先拆分三类信息。',
            source: 'BUILTIN'
          }
        ],
        assemblyDurationMs: 42,
        estimatedFirstTurnSavedTokens: 88
      }
    }
  }
];

describe('SkillJitLedger（P5 JIT 一行账）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
  });

  it('有真实翻阅记录时展示本数、装配耗时与估算节省', () => {
    render(<SkillJitLedger attempts={recorded} openedSkillIds={['ANALYZE_EVIDENCE']} />);

    const line = screen.getByTestId('microscope-p5-jit');
    expect(line).toHaveTextContent('JIT 翻书 1 本');
    expect(line).toHaveTextContent('装配 42 ms');
    expect(line).toHaveTextContent('首轮约省 88 Token');
  });

  it('没有翻阅记录时明说未触发，不显示成 0 本已翻阅', () => {
    render(<SkillJitLedger attempts={recorded} openedSkillIds={[]} />);

    expect(screen.getByTestId('microscope-p5-jit-none')).toHaveTextContent('本节点未触发按需翻书');
    expect(screen.queryByTestId('microscope-p5-jit')).not.toBeInTheDocument();
  });

  it('旧快照未采集 JIT 时同样如实标注未触发', () => {
    render(<SkillJitLedger attempts={[{ number: 1, assembly: { components: {} } }]} />);

    expect(screen.getByTestId('microscope-p5-jit-none')).toHaveTextContent('本节点未触发按需翻书');
  });

  it('英文环境使用英文账目文案', () => {
    setModuleLocale('en-US');
    render(<SkillJitLedger attempts={recorded} openedSkillIds={['ANALYZE_EVIDENCE']} />);

    expect(screen.getByTestId('microscope-p5-jit')).toHaveTextContent('JIT manuals opened: 1');
  });
});
