import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import CacheBillingPanel, { CacheBillingChips } from './CacheBillingPanel';

const model = overrides => ({
  id: 'm1',
  inputTokens: 100,
  outputTokens: 20,
  ...overrides
});

const sha = seed => seed.repeat(64);

describe('CacheBillingPanel 诚实双账单', () => {
  it('厂商未上报时只显示诚实空态，绝不把本地命中率填入账单 A', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            cacheBillingSource: 'UNREPORTED',
            localPrefixHitRatio: 0.75,
            prefixSha256: sha('a'),
            prefixBreakBlockIndex: 3
          })
        ]}
      />
    );

    expect(screen.getByTestId('cache-vendor-unreported')).toHaveTextContent(
      '当前模型未上报缓存账单'
    );
    expect(screen.getByTestId('cache-vendor-unreported')).toHaveTextContent(
      '本地命中率只属于账单 B'
    );
    // 账单 A 的任何数值位都不得出现：没有来源、没有命中/未命中/写入。
    expect(screen.queryByTestId('cache-vendor-hit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cache-vendor-miss')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cache-vendor-write')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cache-vendor-source-UNREPORTED')).not.toBeInTheDocument();
    expect(screen.getByTestId('microscope-p3-vendor')).not.toHaveTextContent(/75/);
    // 本地诊断仍然完整可见（两份账单互不吞并）。
    expect(screen.getByTestId('cache-prefix-block-m1-0')).toHaveAttribute('data-hit', 'true');
    expect(screen.getByTestId('cache-prefix-block-m1-2')).toHaveAttribute('data-hit', 'true');
    expect(screen.getByTestId('cache-prefix-block-m1-3')).toHaveAttribute('data-hit', 'false');
    expect(screen.getByTestId('cache-prefix-break-m1')).toHaveTextContent('第 3 块断层');
  });

  it('厂商实报时只汇总 A 账单字段', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            cacheBillingSource: 'VENDOR_API_DEEPSEEK',
            vendorCacheHitTokens: 10,
            vendorCacheMissTokens: 5,
            vendorCacheWriteTokens: null
          })
        ]}
      />
    );

    expect(screen.getByTestId('cache-vendor-source-VENDOR_API_DEEPSEEK')).toBeInTheDocument();
    expect(screen.getByTestId('cache-vendor-hit')).toHaveTextContent('命中 10');
    expect(screen.getByTestId('cache-vendor-miss')).toHaveTextContent('未命中 5');
    // 厂商没有上报写入时保持「—」：折叠成 0 等于伪造一次真实的零写入。
    expect(screen.getByTestId('cache-vendor-write')).toHaveTextContent('写入 —');
  });

  it('只有命中一项实报时，未上报的字段逐项保持未知而不是 0', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            cacheBillingSource: 'VENDOR_API_OPENAI',
            vendorCacheHitTokens: 0,
            vendorCacheMissTokens: null,
            vendorCacheWriteTokens: null
          })
        ]}
      />
    );

    // 显式上报的 0 是真实账单，允许显示；未上报的 miss/write 不允许被折叠成 0。
    expect(screen.getByTestId('cache-vendor-hit')).toHaveTextContent('命中 0');
    expect(screen.getByTestId('cache-vendor-miss')).toHaveTextContent('未命中 —');
    expect(screen.getByTestId('cache-vendor-write')).toHaveTextContent('写入 —');
  });

  it('多轮调用时账单 A 只累加已实报的调用，本地诊断逐轮并列', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            id: 'm1',
            cacheBillingSource: 'UNREPORTED',
            localPrefixHitRatio: 0.5,
            prefixSha256: sha('c')
          }),
          model({
            id: 'm2',
            cacheBillingSource: 'VENDOR_API_DEEPSEEK',
            vendorCacheHitTokens: 30,
            vendorCacheMissTokens: 70,
            localPrefixHitRatio: 1,
            prefixSha256: sha('d')
          })
        ]}
      />
    );

    expect(screen.getByTestId('cache-vendor-hit')).toHaveTextContent('命中 30');
    expect(screen.getByTestId('cache-vendor-miss')).toHaveTextContent('未命中 70');
    expect(screen.queryByTestId('cache-vendor-source-UNREPORTED')).not.toBeInTheDocument();
    expect(screen.getByTestId('cache-vendor-source-VENDOR_API_DEEPSEEK')).toBeInTheDocument();
    expect(screen.getByTestId('cache-prefix-band-m1')).toBeInTheDocument();
    expect(screen.getByTestId('cache-prefix-full-m2')).toHaveTextContent('全前缀命中');
  });

  it('首轮前缀分析诚实标首轮而非 0%，光带不染命中也不染断层', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            cacheBillingSource: 'UNREPORTED',
            localPrefixHitRatio: null,
            prefixSha256: sha('b'),
            prefixBreakBlockIndex: null
          })
        ]}
      />
    );

    expect(screen.getByText('首轮，无前序可比')).toBeInTheDocument();
    expect(screen.queryByText(/前缀命中 0%/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('cache-prefix-break-m1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cache-prefix-full-m1')).not.toBeInTheDocument();
    for (const blockIndex of [0, 1, 2, 3]) {
      expect(screen.getByTestId(`cache-prefix-block-m1-${blockIndex}`)).toHaveAttribute(
        'data-tone',
        'gap'
      );
    }
  });

  it('全前缀命中时四块全绿并给出全命中标签', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            cacheBillingSource: 'UNREPORTED',
            localPrefixHitRatio: 1,
            prefixSha256: sha('e'),
            prefixBreakBlockIndex: null
          })
        ]}
      />
    );

    for (const blockIndex of [0, 1, 2, 3]) {
      expect(screen.getByTestId(`cache-prefix-block-m1-${blockIndex}`)).toHaveAttribute(
        'data-tone',
        'hit'
      );
    }
    expect(screen.getByTestId('cache-prefix-full-m1')).toHaveTextContent('全前缀命中');
  });

  it('断层块只染红断层那一块，断层索引与标签永远指向同一块', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            cacheBillingSource: 'UNREPORTED',
            localPrefixHitRatio: 0.75,
            prefixSha256: sha('f'),
            prefixBreakBlockIndex: 3
          })
        ]}
      />
    );

    expect(screen.getByTestId('cache-prefix-block-m1-0')).toHaveAttribute('data-tone', 'hit');
    expect(screen.getByTestId('cache-prefix-block-m1-1')).toHaveAttribute('data-tone', 'hit');
    expect(screen.getByTestId('cache-prefix-block-m1-2')).toHaveAttribute('data-tone', 'hit');
    expect(screen.getByTestId('cache-prefix-block-m1-3')).toHaveAttribute('data-tone', 'break');
    expect(screen.getByTestId('cache-prefix-break-m1')).toHaveTextContent('第 3 块断层');
  });

  it('坏数据下断层标签与红块仍指向同一块，不被命中比例覆盖', () => {
    render(
      <CacheBillingPanel
        models={[
          model({
            cacheBillingSource: 'UNREPORTED',
            localPrefixHitRatio: 1,
            prefixSha256: sha('0'),
            prefixBreakBlockIndex: 1
          })
        ]}
      />
    );

    expect(screen.getByTestId('cache-prefix-block-m1-1')).toHaveAttribute('data-tone', 'break');
    expect(screen.getByTestId('cache-prefix-break-m1')).toHaveTextContent('第 1 块断层');
  });

  it('未记录前缀分析时明确标未记录，不伪造任何光带', () => {
    render(<CacheBillingPanel models={[model({ cacheBillingSource: 'VENDOR_API_OPENAI' })]} />);

    expect(screen.getByText('未记录前缀分析。')).toBeInTheDocument();
    expect(screen.queryByTestId('cache-prefix-m1')).not.toBeInTheDocument();
    expect(screen.getByTestId('cache-vendor-hit')).toHaveTextContent('命中 —');
  });
});

describe('CacheBillingChips 每次调用双账单标签', () => {
  it('未上报时只标未上报，不把本地命中率塞进厂商标签', () => {
    render(
      <CacheBillingChips
        call={model({
          id: 'mc-3',
          cacheBillingSource: 'UNREPORTED',
          localPrefixHitRatio: 0.75,
          prefixSha256: sha('7')
        })}
      />
    );

    const vendor = screen.getByTestId('llm-vendor-cache-mc-3');
    expect(vendor).toHaveTextContent('未上报缓存账单');
    expect(vendor).not.toHaveTextContent(/75/);
    expect(screen.getByTestId('llm-prefix-cache-mc-3')).toHaveTextContent('前缀命中 75%');
  });

  it('实报时标签带来源与命中数', () => {
    render(
      <CacheBillingChips
        call={model({
          id: 'mc-4',
          cacheBillingSource: 'VENDOR_API_DEEPSEEK',
          vendorCacheHitTokens: 12
        })}
      />
    );

    expect(screen.getByTestId('llm-vendor-cache-mc-4')).toHaveTextContent(
      'VENDOR_API_DEEPSEEK · 12'
    );
    // 没有前缀分析就没有账单 B 标签。
    expect(screen.queryByTestId('llm-prefix-cache-mc-4')).not.toBeInTheDocument();
  });

  it('首轮只标首轮，不写 0%', () => {
    render(
      <CacheBillingChips
        call={model({
          id: 'mc-5',
          cacheBillingSource: 'UNREPORTED',
          localPrefixHitRatio: null,
          prefixSha256: sha('8')
        })}
      />
    );

    expect(screen.getByTestId('llm-prefix-cache-mc-5')).toHaveTextContent('首轮');
    expect(screen.getByTestId('llm-prefix-cache-mc-5')).not.toHaveTextContent('0%');
  });
});
