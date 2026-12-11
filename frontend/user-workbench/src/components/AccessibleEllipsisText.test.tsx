import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import AccessibleEllipsisText from './AccessibleEllipsisText';

describe('AccessibleEllipsisText', () => {
  it('视觉单行截断时仍保留完整 title 与可访问名称', () => {
    const long = '非常长的任务标题'.repeat(20);
    render(<AccessibleEllipsisText text={long} testId="long-title" />);
    const node = screen.getByTestId('long-title');
    expect(node).toHaveAttribute('title', long);
    expect(node).toHaveAttribute('aria-label', long);
    expect(node).toHaveTextContent(long);
  });
});
