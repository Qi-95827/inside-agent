import type { ReaderActionSummary as Action } from '../../api/reader';
import { humanActionTitle } from './readerCopy';

type Translate = (key: string, params?: Record<string, unknown>) => string;
export interface WriteFacts {
  change?: 'CHANGED' | 'SAME';
  gate?: 'PASS' | 'DENY';
  expected?: string;
  observed?: string;
  before?: string;
  after?: string;
  readback?: 'MATCH' | 'MISMATCH';
  conflictingEvidence?: boolean;
}
export interface Consumption {
  kind: string;
  position: string;
  resource?: string;
  tool: string;
  recordId: string;
  revision: number;
  blockId: string;
  actionId: string;
  coverage: string;
}
export const writes = (action: Action) => action.args.writeFacts as WriteFacts | undefined;
export const inputs = (action: Action) => (action.args.consumed ?? []) as Consumption[];
export function phase(state: string, t: Translate) {
  const key = 'learn.phase.' + state;
  return t(key) === key ? state : t(key);
}
export function changeLabel(action: Action, t: Translate) {
  const fact = writes(action);
  if (fact?.conflictingEvidence) return t('learn.conflict');
  if (action.state !== 'COMPLETED') return phase(action.state, t);
  return t(
    fact?.change === 'SAME'
      ? 'learn.same'
      : fact?.change === 'CHANGED'
        ? 'learn.changed'
        : 'learn.unknown'
  );
}
export function teachingTitle(action: Action, t: Translate) {
  const { args: a, state, kind } = action;
  if (kind === 'OUTCOME') {
    const count = Number(a.writtenCount);
    if (count > 0)
      return Number(a.changedWrites) + Number(a.unchangedWrites) === count
        ? t('learn.summary', { writes: count, changed: a.changedWrites })
        : t('learn.partialSummary', { count });
    if (Number(a.completedReadCount) > 0)
      return t('learn.readSummary', { count: a.completedReadCount });
    if (typeof a.hasModelOutput === 'boolean')
      return t(a.hasModelOutput ? 'learn.reply' : 'learn.noReply');
    return t('learn.outcome');
  }
  if (kind === 'MODEL_CALL') {
    if (inputs(action).length && a.modelRound)
      return t('learn.linked', { round: a.modelRound, count: inputs(action).length });
    if (a.requestedToolCount) return t('learn.calls', { count: a.requestedToolCount });
    if (a.hasTextResponse) return t('learn.reply');
  }
  if (kind === 'TOOL_EXECUTION') {
    const name = String(a.resource || t('learn.subject'));
    const fact = writes(action);
    if (fact?.conflictingEvidence) return t('learn.conflict');
    if (state === 'COMPLETED' && a.effect === 'WRITE')
      return t(
        fact?.change === 'SAME'
          ? 'learn.sameTitle'
          : fact?.change === 'CHANGED'
            ? 'learn.changedTitle'
            : 'learn.unknownTitle',
        { name }
      );
    return [
      a.effect === 'READ'
        ? t('learn.read')
        : a.effect === 'SEARCH'
          ? t('learn.search')
          : a.toolName || t('learn.tool'),
      a.resource,
      phase(state, t)
    ]
      .filter(Boolean)
      .join(' · ');
  }
  if (kind === 'TOOL_REQUEST') return t('learn.request') + (a.toolName ? ' · ' + a.toolName : '');
  return humanActionTitle(action, t);
}

// 只折叠确证的一对一请求。分支、尝试与模型派发保持独立，原动作可随时展开。
export function moments(actions: Action[]) {
  const owner = new Map<string, string>(),
    requests = new Map<string, Action[]>();
  const ids = new Map(actions.map(a => [a.actionId, a]));
  for (const a of actions) {
    if (a.kind !== 'TOOL_REQUEST' || !a.args.toolCallId || !a.args.requestRef) continue;
    const key = 'act_tc_' + a.args.toolCallId;
    const group = requests.get(key) ?? [];
    group.push(a);
    requests.set(key, group);
  }
  const same = (a: Action, b: Action) =>
    a.scope.branchId === b.scope.branchId &&
    a.scope.attemptId === b.scope.attemptId &&
    a.scope.nodeId === b.scope.nodeId &&
    a.scope.agentId === b.scope.agentId;
  for (const [id, list] of requests) {
    const target = ids.get(id),
      req = list[0];
    if (
      list.length !== 1 ||
      !target ||
      !same(req, target) ||
      target.state !== 'COMPLETED' ||
      req.args.requestRef !== target.args.requestRef
    )
      continue;
    owner.set(req.actionId, id);
  }
  const models = new Map<string, Action>();
  for (const a of actions)
    if (a.kind === 'MODEL_CALL' && a.args.modelCallId)
      models.set(JSON.stringify([a.args.modelCallId, a.args.dispatchOrdinal]), a);
  for (const a of actions) {
    if (!owner.has(a.actionId)) continue;
    const m = models.get(JSON.stringify([a.args.modelCallId, a.args.dispatchOrdinal]));
    if (
      m &&
      m.state === 'COMPLETED' &&
      m.args.requestedToolCount === 1 &&
      same(m, a) &&
      !inputs(m).length &&
      !m.gapCodes.length
    )
      owner.set(m.actionId, owner.get(a.actionId)!);
  }
  const groups = new Map<string, Action[]>();
  for (const a of actions) {
    const key = owner.get(a.actionId) ?? a.actionId;
    const group = groups.get(key) ?? [];
    group.push(a);
    groups.set(key, group);
  }
  return [...groups].map(([id, items]) => ({ main: ids.get(id)!, items }));
}
