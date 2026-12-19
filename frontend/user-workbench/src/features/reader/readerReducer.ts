import type { ReaderScope } from '../../api/reader';

/**
 * 04 §2 阅读位置锚点与状态机：
 * 选中位置与历史返回栈仅归本 reducer，与实时运行流完全解耦。
 */
export interface FieldAnchor {
  recordId: string;
  revision: number;
  blockId?: string | null;
  path?: string | null;
  startByte?: string | null;
  endByte?: string | null;
}

export interface ReadingAnchor {
  accountEpoch: number;
  runId: string;
  scope?: ReaderScope;
  actionId: string;
  actionRevision: number;
  occurrenceId?: string | null;
  field?: FieldAnchor | null;
  view: 'STEP' | 'RECORD' | 'MECHANISMS' | 'EXPERIMENT' | 'CONTRAST';
  source: string;
  focusKey: string;
  firstVisibleKey?: string | null;
  offset: number;
  viewStateKey?: string | null;
}

export interface ReaderState {
  mode: 'FOLLOW' | 'PIN';
  current?: ReadingAnchor;
  stack: ReadingAnchor[];
  activeBranch: string;
  generation: number;
  accessEpoch: number;
  latestActionId?: string;
  unseenStepsSincePin: number;
}

export type ReaderAction =
  | { type: 'RESET_FOR_RUN'; runId: string; accountEpoch: number; branch?: string }
  | { type: 'SELECT_ACTION'; anchor: ReadingAnchor; pushToStack?: boolean }
  | { type: 'PIN_AT'; anchor: ReadingAnchor; pushToStack?: boolean }
  | { type: 'FOLLOW_LIVE'; anchor?: ReadingAnchor; pushCurrent?: boolean }
  | { type: 'POP_BACK' }
  | { type: 'SET_BRANCH'; branch: string }
  | { type: 'LIVE_WATERMARK_ADVANCED'; latestActionId?: string }
  | { type: 'REVOKE_OR_ACCOUNT_CHANGED'; accountEpoch: number };

export function initialReaderState(_runId = '', accountEpoch = 0): ReaderState {
  return {
    mode: 'FOLLOW',
    current: undefined,
    stack: [],
    activeBranch: 'main',
    generation: 1,
    accessEpoch: accountEpoch,
    latestActionId: undefined,
    unseenStepsSincePin: 0
  };
}

function sameAnchorLocation(a?: ReadingAnchor, b?: ReadingAnchor): boolean {
  if (!a || !b) return false;
  return (
    a.runId === b.runId &&
    a.actionId === b.actionId &&
    a.actionRevision === b.actionRevision &&
    (a.occurrenceId ?? null) === (b.occurrenceId ?? null) &&
    (a.field?.recordId ?? null) === (b.field?.recordId ?? null) &&
    (a.field?.blockId ?? null) === (b.field?.blockId ?? null) &&
    (a.field?.path ?? null) === (b.field?.path ?? null) &&
    a.view === b.view
  );
}

function pushAnchor(stack: ReadingAnchor[], current?: ReadingAnchor): ReadingAnchor[] {
  if (!current) return stack;
  const top = stack[stack.length - 1];
  if (sameAnchorLocation(top, current)) return stack;
  return [...stack, current];
}

export function readerReducer(state: ReaderState, action: ReaderAction): ReaderState {
  switch (action.type) {
    case 'RESET_FOR_RUN':
      return {
        mode: 'FOLLOW',
        current: undefined,
        stack: [],
        activeBranch: action.branch || 'main',
        generation: state.generation + 1,
        accessEpoch: action.accountEpoch,
        latestActionId: undefined,
        unseenStepsSincePin: 0
      };
    case 'REVOKE_OR_ACCOUNT_CHANGED':
      return {
        mode: 'FOLLOW',
        current: undefined,
        stack: [],
        activeBranch: 'main',
        generation: state.generation + 1,
        accessEpoch: action.accountEpoch,
        latestActionId: undefined,
        unseenStepsSincePin: 0
      };
    case 'SELECT_ACTION': {
      const nextStack =
        action.pushToStack && state.current && !sameAnchorLocation(state.current, action.anchor)
          ? pushAnchor(state.stack, state.current)
          : state.stack;
      return {
        ...state,
        mode: 'PIN',
        current: action.anchor,
        stack: nextStack,
        generation: state.generation + 1
      };
    }
    case 'PIN_AT': {
      const nextStack =
        action.pushToStack && state.current && !sameAnchorLocation(state.current, action.anchor)
          ? pushAnchor(state.stack, state.current)
          : state.stack;
      return {
        ...state,
        mode: 'PIN',
        current: action.anchor,
        stack: nextStack,
        generation: state.generation + 1
      };
    }
    case 'FOLLOW_LIVE': {
      const nextStack =
        action.pushCurrent && state.current ? pushAnchor(state.stack, state.current) : state.stack;
      return {
        ...state,
        mode: 'FOLLOW',
        current: action.anchor ?? state.current,
        stack: nextStack,
        unseenStepsSincePin: 0,
        generation: state.generation + 1
      };
    }
    case 'POP_BACK': {
      if (state.stack.length === 0) return state;
      const previous = state.stack[state.stack.length - 1];
      return {
        ...state,
        mode: 'PIN',
        current: previous,
        stack: state.stack.slice(0, -1),
        generation: state.generation + 1
      };
    }
    case 'SET_BRANCH':
      return {
        ...state,
        activeBranch: action.branch || 'main',
        generation: state.generation + 1
      };
    case 'LIVE_WATERMARK_ADVANCED': {
      if (state.mode === 'FOLLOW') {
        return {
          ...state,
          latestActionId: action.latestActionId ?? state.latestActionId,
          unseenStepsSincePin: 0
        };
      }
      return {
        ...state,
        latestActionId: action.latestActionId ?? state.latestActionId,
        unseenStepsSincePin: state.unseenStepsSincePin + 1
      };
    }
    default:
      return state;
  }
}
