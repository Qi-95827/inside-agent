import type {
  ReaderActionSummary,
  ReaderRecordSummary,
  ReaderRelationEndpoint
} from '../../../api/reader';
import type { ReadingAnchor } from '../readerReducer';
import type { TeachingMaterialOpenRequest } from '../TeachingContrastPanel';

export const TERMINAL_PHASES = new Set([
  'COMPLETED',
  'FAILED',
  'LIMITED',
  'CANCELLED',
  'BLOCKED',
  'INTERRUPTED'
]);

export function buildAnchor(
  accountEpoch: number,
  runId: string,
  action: ReaderActionSummary,
  view: ReadingAnchor['view'] = 'STEP',
  fieldRecord?: { recordId: string; revision: number; blockId?: string | null } | null
): ReadingAnchor {
  return {
    accountEpoch,
    runId,
    scope: action.scope,
    actionId: action.actionId,
    actionRevision: action.revision,
    field: fieldRecord
      ? {
          recordId: fieldRecord.recordId,
          revision: fieldRecord.revision,
          blockId: fieldRecord.blockId ?? null
        }
      : null,
    view,
    source: action.kind,
    focusKey: `${action.actionId}:${fieldRecord?.blockId ?? 'root'}`,
    offset: 0
  };
}

/** 根据关系端点匹配真实动作（严格按 ID 或调用序号，不做文本相似猜边）。 */
export function matchEndpointAction(
  actions: ReaderActionSummary[],
  endpoint: ReaderRelationEndpoint
): ReaderActionSummary | undefined {
  return actions.find(
    act =>
      act.actionId === endpoint.sourceId ||
      (endpoint.sourceKind === 'MODEL_CALL' &&
        act.kind === 'MODEL_CALL' &&
        act.args.modelCallId === endpoint.sourceId &&
        act.args.dispatchOrdinal === endpoint.dispatchOrdinal) ||
      (endpoint.sourceKind === 'TOOL_CALL' &&
        act.kind === 'TOOL_EXECUTION' &&
        act.args.toolCallId === endpoint.sourceId)
  );
}

/** 为教学对照打开材料弹窗构造最小记录占位。 */
export function createPlaceholderRecord(request: TeachingMaterialOpenRequest): ReaderRecordSummary {
  return {
    recordId: request.recordId,
    revision: request.revision,
    sourceKind: '',
    sourceId: '',
    dispatchOrdinal: 0,
    direction: request.direction ?? '',
    representation: '',
    format: '',
    captureState: '',
    maskVersion: '',
    storedBytes: '0',
    blocks: []
  };
}
