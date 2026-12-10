import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nProvider';
import ApprovalFloatingSheet from './ApprovalFloatingSheet';

const approval = {
  id: 'ap-1',
  toolName: 'write_authorized_file',
  riskLevel: 'HIGH',
  riskReason: '写入受保护文件',
  expiresAt: '2026-12-09T17:00:00Z',
  originalArgsJson: '{\n  "path": "a.txt",\n  "content": "old"\n}'
};

function setup(overrides = {}) {
  const onDecide = vi.fn().mockResolvedValue({ accepted: true });
  const view = render(
    <I18nProvider initialLocale="zh-CN">
      <ApprovalFloatingSheet approval={approval} onDecide={onDecide} {...overrides} />
    </I18nProvider>
  );
  return { ...view, onDecide };
}

describe('ApprovalFloatingSheet', () => {
  it('改参后隐藏批准原参数，仅保留放弃修改与复验放行', () => {
    setup();
    expect(screen.getByTestId('approval-approve-original')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('参数 JSON'), {
      target: { value: '{\n  "path": "a.txt",\n  "content": "new"\n}' }
    });
    expect(screen.queryByTestId('approval-approve-original')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-discard-edits')).toBeInTheDocument();
    expect(screen.getByTestId('approval-revalidate')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('approval-discard-edits'));
    expect(screen.getByLabelText('参数 JSON')).toHaveValue(approval.originalArgsJson);
    expect(screen.getByTestId('approval-approve-original')).toBeInTheDocument();
  });

  it('POST 400 保留改参草稿并高亮字段，允许修改后重提', async () => {
    const onDecide = vi.fn().mockRejectedValue({ message: '路径越权', field: 'path' });
    setup({ onDecide });
    const draft = '{\n  "path": "../secret",\n  "content": "new"\n}';
    fireEvent.change(screen.getByLabelText('参数 JSON'), { target: { value: draft } });
    fireEvent.click(screen.getByTestId('approval-revalidate'));
    await screen.findByTestId('approval-error');
    expect(screen.getByLabelText('参数 JSON')).toHaveValue(draft);
    expect(screen.getByTestId('approval-error')).toHaveTextContent('路径越权');
    expect(screen.getByTestId('approval-error')).toHaveTextContent('path');
    expect(screen.getByTestId('approval-floating-sheet')).toHaveAttribute('data-phase', 'editing');
  });

  it('POST 200 仅展示已受理，绝不提前宣称复验通过', async () => {
    let resolve: ((value: { accepted: boolean }) => void) | undefined;
    const pending = new Promise<{ accepted: boolean }>(done => {
      resolve = done;
    });
    setup({ onDecide: vi.fn(() => pending) });
    fireEvent.change(screen.getByLabelText('参数 JSON'), {
      target: { value: '{"path":"a.txt","content":"new"}' }
    });
    fireEvent.click(screen.getByTestId('approval-revalidate'));
    resolve?.({ accepted: true });
    await screen.findByTestId('approval-accepted');
    expect(screen.getByTestId('approval-accepted')).toHaveTextContent('已受理');
    expect(screen.queryByTestId('approval-revalidated')).not.toBeInTheDocument();
  });

  it('只有 SSE 复验通过/执行期拒绝才切换终态', () => {
    const { rerender } = setup();
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <ApprovalFloatingSheet approval={approval} onDecide={vi.fn()} phase="revalidated" />
      </I18nProvider>
    );
    expect(screen.getByTestId('approval-revalidated')).toHaveTextContent('复验通过');
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <ApprovalFloatingSheet approval={approval} onDecide={vi.fn()} phase="revalidation_denied" />
      </I18nProvider>
    );
    expect(screen.getByTestId('approval-revalidation-denied')).toHaveTextContent('执行期复验拒绝');
  });

  it('切换审批单后 A 的迟到响应被 approvalEpochRef 丢弃', async () => {
    let resolveA: ((value: { accepted: boolean }) => void) | undefined;
    const pendingA = new Promise<{ accepted: boolean }>(done => {
      resolveA = done;
    });
    const { rerender } = setup({ onDecide: vi.fn(() => pendingA) });
    fireEvent.change(screen.getByLabelText('参数 JSON'), {
      target: { value: '{"path":"a.txt","content":"new"}' }
    });
    fireEvent.click(screen.getByTestId('approval-revalidate'));

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <ApprovalFloatingSheet
          approval={{ ...approval, id: 'ap-2', originalArgsJson: '{"path":"b.txt"}' }}
          onDecide={vi.fn()}
        />
      </I18nProvider>
    );
    await waitFor(() => expect(screen.getByLabelText('参数 JSON')).toHaveValue('{"path":"b.txt"}'));

    resolveA?.({ accepted: true });
    await waitFor(() =>
      expect(screen.getByTestId('approval-floating-sheet')).toHaveAttribute(
        'data-approval-id',
        'ap-2'
      )
    );
    expect(screen.queryByTestId('approval-accepted')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-approve-original')).not.toBeDisabled();
  });

  it('切换审批单复位改参草稿与终态', async () => {
    const { rerender } = setup();
    fireEvent.change(screen.getByLabelText('参数 JSON'), {
      target: { value: '{"path":"a.txt","content":"dirty"}' }
    });
    expect(screen.getByTestId('approval-revalidate')).toBeInTheDocument();
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <ApprovalFloatingSheet
          approval={{ ...approval, id: 'ap-2', originalArgsJson: '{"path":"b.txt"}' }}
          onDecide={vi.fn()}
        />
      </I18nProvider>
    );
    await waitFor(() => expect(screen.getByLabelText('参数 JSON')).toHaveValue('{"path":"b.txt"}'));
  });

  it('英文环境按钮与无服务端 message 的兜底文案全部使用英文', async () => {
    const onDecide = vi.fn().mockRejectedValue({});
    render(
      <I18nProvider initialLocale="en-US">
        <ApprovalFloatingSheet
          approval={{ ...approval, riskReason: 'Protected file write' }}
          onDecide={onDecide}
        />
      </I18nProvider>
    );
    expect(screen.getByRole('button', { name: 'Approve original args' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Arguments JSON'), {
      target: { value: '{"path":"a.txt","content":"new"}' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Revalidate & release ✓' }));
    expect(await screen.findByTestId('approval-error')).toHaveTextContent('Precheck failed');
  });
});
