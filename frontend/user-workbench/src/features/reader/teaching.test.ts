import { describe, it, expect } from 'vitest';
import type { ReaderActionSummary as Action } from '../../api/reader';
import { moments, teachingTitle, changeLabel } from './teaching';
const t = (key: string) => key;
const step = (kind: string, actionId: string, args: Action['args']): Action => ({
  kind,
  actionId,
  args,
  revision: 1,
  titleKey: '',
  scope: { branchId: 'main' },
  state: 'COMPLETED',
  gapCodes: []
});
const req = step('TOOL_REQUEST', 'q', { requestRef: 'r', toolCallId: 't' });
const exec = step('TOOL_EXECUTION', 'act_tc_t', { requestRef: 'r' });
describe('evidence-driven reading', () => {
  it('folds only unique successful pairs in one scope', () => {
    expect(moments([req, exec])[0].items).toEqual([req, exec]);
    for (const changed of [
      { state: 'FAILED' },
      { scope: { branchId: 'other' } },
      { scope: { attemptId: 'retry' } },
      { args: { requestRef: 'wrong' } }
    ])
      expect(moments([req, { ...exec, ...changed }])).toHaveLength(2);
    expect(moments([req, { ...req, actionId: 'q2' }, exec])).toHaveLength(3);
  });
  it('does not hide rounds receiving a previous result', () => {
    const m = step('MODEL_CALL', 'm', {
      modelCallId: 'm',
      dispatchOrdinal: 0,
      requestedToolCount: 1
    });
    const r = { ...req, args: { ...req.args, modelCallId: 'm', dispatchOrdinal: 0 } };
    expect(moments([m, r, exec])).toHaveLength(1);
    expect(moments([{ ...m, args: { ...m.args, consumed: [{}] } }, r, exec])).toHaveLength(2);
  });
  it('withdraws totals with missing comparisons or conflicting evidence', () => {
    const a = step('OUTCOME', 'end', { writtenCount: 2, changedWrites: 1, unchangedWrites: 1 });
    expect(teachingTitle(a, t)).toBe('learn.summary');
    a.args.unchangedWrites = 0;
    expect(teachingTitle(a, t)).toBe('learn.partialSummary');
    expect(changeLabel({ ...exec, args: { writeFacts: { conflictingEvidence: true } } }, t)).toBe(
      'learn.conflict'
    );
  });
  it('distinguishes a text reply from a stopped run with no answer', () => {
    for (const value of [true, false])
      expect(teachingTitle(step('OUTCOME', 'x', { hasModelOutput: value }), t)).toBe(
        value ? 'learn.reply' : 'learn.noReply'
      );
  });
});
