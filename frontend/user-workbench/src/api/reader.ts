import { get as clientGet, post as clientPost } from './client';
import type { RequestOptions } from './runs';

const get = clientGet as <T>(path: string, options?: RequestOptions) => Promise<T>;
const post = clientPost as <T>(
  path: string,
  data?: unknown,
  options?: RequestOptions
) => Promise<T>;

export interface ReaderScope {
  planVersionId?: string | null;
  nodeId?: string | null;
  attemptId?: string | null;
  agentId?: string | null;
  branchId?: string | null;
}

export interface ReaderRef {
  ref: string;
  recordId: string;
  revision: number;
  direction: string;
  blockId?: string | null;
  coverage: string;
  referenceIntact: boolean;
}

export interface ReaderModuleOccurrence {
  occurrenceId: string;
  scope: ReaderScope;
  actionId: string;
  moduleKey: string;
  role?: string | null;
  reactionKey: string;
  inputRefs: string[];
  decisionRefs: string[];
  outputRefs: string[];
  ruleVersion: string;
}

export interface ReaderFlowEdge {
  from: string;
  to: string;
  kind: string;
  basisRefs: string[];
  visibility: string;
  gap?: string | null;
  orderBasis: string;
}

export interface ReaderTeachingOpportunity {
  templateId: string;
  questionKey: string;
  priority: number;
  targetRefs: string[];
  experiment?: string | null;
  unavailableReason?: string | null;
}

export interface ReaderActionSummary {
  actionId: string;
  revision: number;
  scope: ReaderScope;
  kind: string;
  titleKey: string;
  args: Record<string, unknown>;
  state: string;
  gapCodes: string[];
}

export interface ReaderActionsPage {
  items: ReaderActionSummary[];
  prev?: string | null;
  next?: string | null;
  snapshot: {
    evidenceVersion: string;
    lastRunSeq: string;
    totalActions: number;
  };
}

export interface PlanStageSummary {
  nodeId: string;
  sequence: number;
  key?: string | null;
  label?: string | null;
  phase?: string | null;
  role?: string | null;
  status: string;
  workspaceRead: boolean;
  workspaceWrite: boolean;
}

export interface PendingDecisionItem {
  kind: 'TOOL_APPROVAL' | 'PLAN_CONFIRMATION' | string;
  id: string;
  branchId?: string | null;
  attempt?: number | null;
  expectedRevision: number;
  decisionToken: string;
  expiresAt?: string | null;
  allowedDecisions: string[];
  argsSummary?: string | null;
  scope?: string | null;
  toolName?: string | null;
  planVersionId?: string | null;
  [key: string]: unknown;
}

export interface ReaderOverview {
  runId: string;
  goal: string;
  phase: string;
  workspaceScope: {
    workspaceId?: string | null;
    fileScopes?: string[];
    writeEnabled?: boolean;
  };
  lastRunSeq: string;
  evidenceVersion: string;
  branches: string[];
  pending: PendingDecisionItem[];
  actionsPage: ReaderActionsPage;
  capabilities: {
    hasStructuredEvidence?: boolean;
    contentChunked?: boolean;
    relationsSupported?: boolean;
    searchSupported?: boolean;
    compareSupported?: boolean;
    commandsSupported?: boolean;
    experimentsSupported?: boolean;
    lessonTemplateId?: string | null;
    lessonLaunchId?: string | null;
    planStages?: PlanStageSummary[];
  };
}

export interface ReaderBlockMeta {
  blockId: string;
  messageIndex: number;
  blockIndex: number;
  role: string;
  blockKind: string;
  requestRef?: string | null;
  providerToolCallId?: string | null;
  sourceToolCallId?: string | null;
  digest: string;
  startByte?: string | null;
  endByte?: string | null;
  coverage: string;
}

export interface ReaderRecordSummary {
  recordId: string;
  revision: number;
  sourceKind: string;
  sourceId: string;
  dispatchOrdinal: number;
  direction: string;
  representation: string;
  format: string;
  captureState: string;
  maskVersion: string;
  storedBytes: string;
  originalBytes?: string | null;
  gapCode?: string | null;
  blocks: ReaderBlockMeta[];
}

export interface ReaderActionDetail {
  summary: ReaderActionSummary;
  refs: ReaderRef[];
  modules: ReaderModuleOccurrence[];
  edges: ReaderFlowEdge[];
  changes: unknown[];
  opportunities: ReaderTeachingOpportunity[];
  records: ReaderRecordSummary[];
  impacts: Record<string, unknown>[];
  gaps: string[];
}

export interface ReaderRecordMeta {
  recordId: string;
  revision: number;
  representation: string;
  format: string;
  captureState: string;
  maskVersion: string;
  storedBytes: string;
  originalBytes?: string | null;
  blocksPage: {
    items: ReaderBlockMeta[];
    next?: string | null;
    totalBlocks: number;
  };
  contentCursor?: string | null;
  gaps: string[];
}

export interface ReaderContentSlice {
  startByte: string;
  endByte: string;
  text: string;
  nextCursor?: string | null;
  coverage: string;
  atStoredEnd: boolean;
}

export interface ReaderRelationEndpoint {
  recordId: string;
  revision: number;
  blockId?: string | null;
  sourceKind: string;
  sourceId: string;
  dispatchOrdinal: number;
  direction: string;
  blockKind?: string | null;
  requestRef?: string | null;
  providerToolCallId?: string | null;
  sourceToolCallId?: string | null;
  captureState: string;
  coverage: string;
  referenceIntact: boolean;
}

export interface ReaderRelationEdge {
  linkId: string;
  hop: number;
  direction: string;
  kind: string;
  basisRef: string;
  ruleVersion: string;
  from: ReaderRelationEndpoint;
  to: ReaderRelationEndpoint;
}

export interface ReaderRelationsResponse {
  anchor: ReaderRelationEndpoint;
  confirmed: ReaderRelationEdge[];
  candidate: ReaderRelationEdge[];
  gaps: string[];
  nextCursor?: string | null;
}

export interface MechanismDefinition {
  topicKey: string;
  moduleKey: string;
  locale: string;
  title: string;
  why: string;
  limits: string;
  sourceSymbol: string;
  supportedVersions: string[];
  legacyNames: string[];
}

export interface ContextSegmentBreakdown {
  segment: string;
  tokens?: number;
  bytes?: number;
  label?: string;
}

export interface ContextDetailsView {
  appliedTier?: string;
  segments?: Record<string, number> | ContextSegmentBreakdown[];
  totalInputTokens?: number;
  totalSentTokens?: number;
  budgetTokens?: number;
  compactionStages?: {
    tier?: string;
    tokensBefore?: number;
    tokensAfterL1?: number;
    tokensAfterL2?: number;
    mergedFrom?: number;
    mergedTo?: number;
    mergedMessageCount?: number;
    offloadCount?: number;
    protectedToolCallIds?: string[];
  };
  prefixAnalysis?: {
    prefixSha256?: string;
    localPrefixHitRatio?: number;
    matchedBlocks?: number;
    totalBlocks?: number;
    prefixBreakBlockIndex?: number | null;
    blockNames?: string[];
    comparedToActionId?: string | null;
  };
  vendorCacheUsage?: {
    status?: 'REPORTED' | 'UNREPORTED' | string;
    hitTokens?: number | null;
    missTokens?: number | null;
    writeTokens?: number | null;
    billingSource?: string | null;
  };
  [key: string]: unknown;
}

export interface MechanismOccurrenceRef {
  actionId: string;
  occurrenceId: string;
  reactionKey: string;
  inputRefs: string[];
  decisionRefs: string[];
  outputRefs: string[];
  ruleVersion: string;
  inputSummary?: string | null;
  decisionSummary?: string | null;
  outputImpact?: string | null;
  contextDetails?: ContextDetailsView | null;
}

export interface SearchHitAnchor {
  ref: string;
  recordId: string;
  revision: number;
  direction: string;
  blockId?: string | null;
  coverage: string;
  referenceIntact: boolean;
  path?: string | null;
  startByte?: string | null;
  endByte?: string | null;
}

export interface SearchRequest {
  recordId: string;
  revision?: number;
  literal: string;
  cursor?: string | null;
  limit?: number;
}

export interface SearchResponse {
  hits: SearchHitAnchor[];
  scannedRanges: [string, string][];
  next?: string | null;
  scanComplete: boolean;
  coverage: string;
}

export interface CompareEndpoint {
  actionId: string;
  revision?: number;
  recordId?: string;
  recordRevision?: number;
}

export interface CompareRequest {
  left: CompareEndpoint;
  right: CompareEndpoint;
  cursor?: string | null;
  hideUnchanged?: boolean;
}

export interface CompareEligibility {
  comparable: boolean;
  reasonCode:
    | 'COMPARABLE'
    | 'INELIGIBLE_KIND'
    | 'INELIGIBLE_BRANCH'
    | 'INELIGIBLE_ORDER'
    | 'MISSING_INPUT_RECORD'
    | string;
  leftActionId?: string | null;
  rightActionId?: string | null;
}

export interface CompareChangeItem {
  left?: { blockId: string; path?: string };
  right?: { blockId: string; path?: string };
  decisive?: boolean;
  kind: 'SAME' | 'ADDED' | 'REMOVED' | 'MODIFIED' | 'UNALIGNED' | 'UNKNOWN' | string;
  path?: string | null;
  blockId?: string | null;
  leftSummary?: string | null;
  rightSummary?: string | null;
  leftRef?: string | null;
  rightRef?: string | null;
  [key: string]: unknown;
}

export interface CompareResponse {
  eligibility: CompareEligibility;
  prefixCount?: number | null;
  changes: CompareChangeItem[];
  coverage: string;
  next?: string | null;
}

export interface ToolApprovalCommandRequest {
  expectedRevision: number;
  decisionToken: string;
  decision: 'APPROVE' | 'EDIT_AND_APPROVE' | 'REJECT';
  editedArgsJson?: string | null;
  reason?: string | null;
}

export interface PlanConfirmationCommandRequest {
  planVersionId: string;
  expectedRevision: number;
  decisionToken: string;
  decision: 'APPROVE' | 'REJECT';
}

export interface RunControlCommandRequest {
  action: 'PAUSE' | 'RESUME' | 'CANCEL';
  expectedRunSeq: string;
  expectedStatus: string;
  previewOnly: boolean;
}

export interface CommandResult {
  accepted: boolean;
  previewOnly: boolean;
  kind: string;
  targetId?: string | null;
  status: string;
  lastRunSeq: string;
  affectedScope: string[];
  possibleOutboundCalls: string[];
  reasonCode?: string | null;
}

export interface ExperimentRequest {
  actionId: string;
  actionRevision?: number;
  occurrenceId?: string | null;
  ruleVersion: string;
  kind: 'E01' | 'E02' | string;
  change: string;
}

export interface ExperimentBranchResult {
  decision: string;
  stopAt?: string | null;
  reasonKey: string;
  basisRefs: string[];
  tools: string[];
  itemReasons: Record<string, string>;
}

export interface ExperimentResponse {
  actionId: string;
  actionRevision: number;
  ruleVersion: string;
  kind: string;
  boundary: string;
  baseline: ExperimentBranchResult;
  alternative: ExperimentBranchResult;
  unprovableConsequences: string[];
  basisRefs: string[];
}

export interface RunMechanismItem {
  definition: MechanismDefinition;
  availability: 'OBSERVED' | 'DISABLED' | 'NOT_TRIGGERED' | string;
  statusReason: string;
  occurrences: MechanismOccurrenceRef[];
}

export interface RunMechanismIndex {
  runId: string;
  evidenceVersion: string;
  items: RunMechanismItem[];
}

export const readerApi = {
  overview: (
    runId: string,
    params?: { branch?: string; limit?: number; aroundAction?: string },
    options?: RequestOptions
  ) => {
    const q = new URLSearchParams();
    if (params?.branch) q.set('branch', params.branch);
    if (params?.limit) q.set('limit', String(params.limit));
    if (params?.aroundAction) q.set('aroundAction', params.aroundAction);
    const qs = q.toString();
    return get<ReaderOverview>(
      `/runs/${encodeURIComponent(runId)}/reader${qs ? `?${qs}` : ''}`,
      options
    );
  },
  actions: (
    runId: string,
    params?: { cursor?: string; aroundAction?: string; branch?: string; limit?: number },
    options?: RequestOptions
  ) => {
    const q = new URLSearchParams();
    if (params?.cursor) q.set('cursor', params.cursor);
    if (params?.aroundAction) q.set('aroundAction', params.aroundAction);
    if (params?.branch) q.set('branch', params.branch);
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return get<ReaderActionsPage>(
      `/runs/${encodeURIComponent(runId)}/reader/actions${qs ? `?${qs}` : ''}`,
      options
    );
  },
  actionDetail: (runId: string, actionId: string, revision?: number, options?: RequestOptions) =>
    get<ReaderActionDetail>(
      `/runs/${encodeURIComponent(runId)}/reader/actions/${encodeURIComponent(actionId)}${revision ? `?revision=${revision}` : ''}`,
      options
    ),
  recordMeta: (
    runId: string,
    recordId: string,
    params?: { revision?: number; blockId?: string; limit?: number },
    options?: RequestOptions
  ) => {
    const q = new URLSearchParams();
    if (params?.revision) q.set('revision', String(params.revision));
    if (params?.blockId) q.set('blockId', params.blockId);
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return get<ReaderRecordMeta>(
      `/runs/${encodeURIComponent(runId)}/reader/records/${encodeURIComponent(recordId)}${qs ? `?${qs}` : ''}`,
      options
    );
  },
  recordContent: (
    runId: string,
    recordId: string,
    params?: { revision?: number; startByte?: string; maxBytes?: number; cursor?: string },
    options?: RequestOptions
  ) => {
    const q = new URLSearchParams();
    if (params?.revision) q.set('revision', String(params.revision));
    if (params?.startByte) q.set('startByte', params.startByte);
    if (params?.maxBytes) q.set('maxBytes', String(params.maxBytes));
    if (params?.cursor) q.set('cursor', params.cursor);
    const qs = q.toString();
    return get<ReaderContentSlice>(
      `/runs/${encodeURIComponent(runId)}/reader/records/${encodeURIComponent(recordId)}/content${qs ? `?${qs}` : ''}`,
      options
    );
  },
  relations: (
    runId: string,
    payload: {
      anchor: { recordId: string; revision?: number; blockId?: string | null };
      direction?: 'UPSTREAM' | 'DOWNSTREAM' | 'BOTH';
      kind?: string;
    },
    options?: RequestOptions
  ) =>
    post<ReaderRelationsResponse>(
      `/runs/${encodeURIComponent(runId)}/reader/relations`,
      payload,
      options
    ),
  mechanisms: (runId: string, locale?: string, options?: RequestOptions) =>
    get<RunMechanismIndex>(
      `/runs/${encodeURIComponent(runId)}/reader/mechanisms${locale ? `?locale=${encodeURIComponent(locale)}` : ''}`,
      options
    ),
  staticMechanisms: (locale?: string, options?: RequestOptions) =>
    get<MechanismDefinition[]>(
      `/mechanisms${locale ? `?locale=${encodeURIComponent(locale)}` : ''}`,
      options
    ),
  search: (runId: string, payload: SearchRequest, options?: RequestOptions) =>
    post<SearchResponse>(`/runs/${encodeURIComponent(runId)}/reader/search`, payload, options),
  compare: (runId: string, payload: CompareRequest, options?: RequestOptions) =>
    post<CompareResponse>(`/runs/${encodeURIComponent(runId)}/reader/compare`, payload, options),
  toolApprovalCommand: (
    runId: string,
    approvalId: string,
    payload: ToolApprovalCommandRequest,
    options?: RequestOptions
  ) =>
    post<CommandResult>(
      `/runs/${encodeURIComponent(runId)}/reader/commands/tool-approvals/${encodeURIComponent(approvalId)}`,
      payload,
      options
    ),
  planConfirmationCommand: (
    runId: string,
    payload: PlanConfirmationCommandRequest,
    options?: RequestOptions
  ) =>
    post<CommandResult>(
      `/runs/${encodeURIComponent(runId)}/reader/commands/plan-confirmations`,
      payload,
      options
    ),
  runControlCommand: (runId: string, payload: RunControlCommandRequest, options?: RequestOptions) =>
    post<CommandResult>(
      `/runs/${encodeURIComponent(runId)}/reader/commands/control`,
      payload,
      options
    ),
  experiment: (runId: string, payload: ExperimentRequest, options?: RequestOptions) =>
    post<ExperimentResponse>(
      `/runs/${encodeURIComponent(runId)}/reader/experiments`,
      payload,
      options
    )
};
