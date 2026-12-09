/**
 * V7 契约：三栏工作室（`/studio`）、私有 Agent 工坊 v2 与运行交接透视。
 *
 * <p>字段名一字不差地对应后端 record 的 JSON 字段名：
 *
 * <ul>
 *   <li>`GET|POST|PUT /api/studio/blueprints*` → `studio/BlueprintModels`（Draft / BlueprintView / VersionView /
 *       ValidationResult / LaunchRequest / LaunchView）。
 *   <li>`/api/my/agents*`、`/api/my/tools*` → `privateagent/PrivateComponentModels`（v2 字段为增量部分）。
 *   <li>`GET /api/runs/{id}/execution-view/handoff-edges/...` → `delivery/HandoffEdgeProjector`
 *       （Occurrence / Detail / Column）。
 * </ul>
 *
 * <p>与 `types/workbench.ts` 的分工：那里是运行观测的既有投影，这里只放 V7 新增的线上形状。三个交接列
 * （`upstream` / `platform` / `receiver`）的 `values` 键随接收类型变化，因此保留为 `Record<string, unknown>`，
 * 读取一律走 `features/runs/handoffView.ts` 里的安全读取函数，不做类型断言。
 */

import type { JsonObject } from './workbench';

// ───────────────────────────── 蓝图：枚举与草稿 ─────────────────────────────

/** 蓝图必需授权范围；与后端 `BlueprintGraph.SCOPES` 一致。 */
export type StudioScope = 'TEXT_ONLY' | 'WORKSPACE_READ_ONLY' | 'WORKSPACE_WRITE_AUTHORIZED';

/** 画布语义角色；只影响视觉分组，权限以绑定 Agent 的真实角色为准。 */
export type StudioSemanticRole = 'COORDINATOR' | 'WORKER' | 'REVIEWER';

/** 节点绑定的 Agent 种类；`private` 表示我的私有 Agent（必须固定版本）。 */
export type StudioAgentKind = 'analyst' | 'coder' | 'reviewer' | 'private';

/** 蓝图状态；后端当前使用 `DRAFT` / `ARCHIVED`。 */
export type BlueprintStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | string;

/** 节点预算；`null` 字段表示继承 Agent 默认预算。 */
export interface StudioBudget {
  maxModelCalls: number | null;
  maxToolCalls: number | null;
}

/** 节点模型覆盖；`mode` 为 `mock` / `deepseek` / `user`。 */
export interface StudioModelOverride {
  mode: string;
  connectionId: string | null;
}

/** 画布节点（`BlueprintModels.Node`）。 */
export interface StudioNode {
  key: string;
  label: string;
  semanticRole: StudioSemanticRole | string;
  agentKind: StudioAgentKind | string;
  definitionId: string | null;
  definitionVersion: number | null;
  readPatterns: string[];
  writePatterns: string[];
  outputs: string[];
  budget: StudioBudget | null;
  modelOverride: StudioModelOverride | null;
  breakpointBefore: boolean;
  posX: number | null;
  posY: number | null;
}

/** 交接边的契约：期望产物 + 摘要提示。 */
export interface StudioHandoffContract {
  expectedArtifacts: string[];
  summaryHint: string | null;
}

/**
 * 交接边（`BlueprintModels.Edge`）。
 *
 * <p>`breakpointOnHandoff` 在服务端归一为接收节点的 `breakpointBefore`：发布后断点一定停在接收节点启动前。
 */
export interface StudioEdge {
  from: string;
  to: string;
  handoffContract: StudioHandoffContract | null;
  breakpointOnHandoff: boolean;
}

/** 有界反思回边；同一审查节点只允许一条。 */
export interface StudioRevisionEdge {
  reviewer: string;
  target: string;
  maxRevisions: number;
}

/** 整图草稿：保存、校验、发布都只接受这一种形状。 */
export interface StudioDraft {
  name: string;
  description: string | null;
  requiredScope: StudioScope | string;
  maxAttempts: number | null;
  nodes: StudioNode[];
  edges: StudioEdge[];
  revisionEdges: StudioRevisionEdge[];
}

/** 列表/详情视图。 */
export interface BlueprintView {
  id: string;
  name: string;
  description: string | null;
  status: BlueprintStatus;
  currentVersion: number;
  draftSha256: string;
  updatedAt: string | null;
  archivedAt: string | null;
  draft: StudioDraft;
}

/** 已发布版本视图；`snapshot` 是发布时的只读图。 */
export interface BlueprintVersionView {
  blueprintId: string;
  version: number;
  requiredScope: StudioScope | string;
  maxAttempts: number;
  graphSha256: string;
  createdAt: string | null;
  snapshot: StudioDraft;
}

/** 只读校验结果；`draftSha256` 只在 `valid` 为 true 时下发。 */
export interface BlueprintValidationResult {
  valid: boolean;
  draftSha256: string | null;
  errors: string[];
  warnings: string[];
}

/** 条件更新请求体：摘要不匹配时服务端返回 409。 */
export interface BlueprintUpdatePayload {
  expectedDraftSha256: string;
  draft: StudioDraft;
}

/** 启动请求；`clientRequestId` 是幂等键。 */
export interface BlueprintLaunchPayload {
  workspaceId: string | null;
  goal: string | null;
  modelMode: string;
  modelConnectionId: string | null;
  clientRequestId?: string | null;
  constraints: string[];
  acceptanceCriteria: string[];
  /** 可选费用硬预算（微单位）；null/undefined 表示不启用，绝不强加平台默认预算。 */
  maxCostMicros?: number | null;
}

/** 启动结果；`replayed` 为 true 表示同一幂等键命中已有运行。 */
export interface BlueprintLaunchView {
  runId: string;
  taskId: string | null;
  workspaceId: string | null;
  replayed: boolean;
}

// ───────────────────────────── 运行交接透视 ─────────────────────────────

/** 接收方种类：Agent 尝试或系统检查。 */
export type HandoffReceiverKind = 'AGENT' | 'SYSTEM_CHECK';

/**
 * 交接边的一次出现。
 *
 * <p>`receiverId` 在 `AGENT` 下是接收尝试 ID，在 `SYSTEM_CHECK` 下是 `workflow_checks.id`；
 * 两者不可互换，选择轮次时必须连同 `receiverKind` 一起带。
 */
export interface HandoffEdgeOccurrence {
  receiverKind: HandoffReceiverKind | string;
  receiverId: string;
  receiverAttemptNo: number | null;
  sourceKind: string | null;
  sourceRunId: string | null;
  acceptedAt: string | null;
}

/** 不带轮次选择时的响应：全部出现 + 最新一条。 */
export interface HandoffEdgeList {
  occurrences: HandoffEdgeOccurrence[];
  latest: HandoffEdgeOccurrence | null;
}

/** 三列中的一列：键随接收类型变化，值可能是任意 JSON。 */
export interface HandoffEdgeColumn {
  values: JsonObject;
  notes: string[];
}

/** 单轮三列透视。 */
export interface HandoffEdgeDetail {
  occurrence: HandoffEdgeOccurrence;
  upstream: HandoffEdgeColumn;
  platform: HandoffEdgeColumn;
  receiver: HandoffEdgeColumn;
  notes: string[];
}

/** `receiver.attribution` 的线上取值。 */
export type HandoffAttribution = 'ACCEPTED_NO_MODEL_CALL' | 'LEGACY_ESTIMATE_ONLY' | string;

/** `receiver.payloadAvailability` 的线上取值。 */
export type HandoffPayloadAvailability =
  'AVAILABLE' | 'PAYLOAD_PURGED' | 'UNAVAILABLE' | 'NOT_APPLICABLE' | string;

// ───────────────────────────── 私有 Agent / 工具 v2 ─────────────────────────────

/** 内置工具白名单取值（`private-agent-v2`）。 */
export type BuiltinToolKind =
  | 'WORKSPACE_READ'
  | 'WORKSPACE_SEARCH'
  | 'WORKSPACE_WRITE'
  | 'SIMULATED_INSPECTION'
  | 'KNOWLEDGE_SEARCH'
  | 'CONTEXT_ARTIFACT_READ';

/** 私有工具执行器；v2 扩展了 `WRITE` 与 `HTTP`。 */
export type PrivateToolExecutor = 'READ' | 'SEARCH' | 'WRITE' | 'HTTP';

/** 模型连接选项（`GET /api/model-connections` 的 `connections[]`），只声明选择器用到的列。 */
export interface StudioModelConnection {
  id: string;
  displayName: string | null;
  modelName: string | null;
}

/** 风险等级；MCP 工具固定风险快照也用它。 */
export type PrivateRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

/** 规格协议：v1 沿用历史推导，v2 按白名单精确授予。 */
export type PrivateSpecProtocol = 'private-agent-v1' | 'private-agent-v2';

/** Agent 默认预算。 */
export interface PrivateBudgetSpec {
  maxModelCalls: number | null;
  maxToolCalls: number | null;
}

/** MCP 工具引用：固定服务器 + 工具名 + schema/风险快照。 */
export interface PrivateMcpToolRef {
  serverId: string;
  serverSlug: string | null;
  toolName: string;
  pinnedSchemaSha256: string | null;
  pinnedRiskLevel: string | null;
}

/** 结构化 Prompt 四段。 */
export interface PrivatePromptSections {
  context?: string;
  method?: string;
  constraints?: string;
  output?: string;
}

/** 组件引用（发布时固定版本）。 */
export interface PrivateComponentRef {
  id: string;
  version: number | null;
}

/** 私有 Skill 行。 */
export interface PrivateSkillView {
  id: string;
  name: string;
  summary: string | null;
  usageNotes: string | null;
  inputContract: string | null;
  outputContract: string | null;
  contentMd: string | null;
  status: string;
  currentVersion: number;
  draftChanged: boolean;
  archivedAt: string | null;
  updatedAt: string | null;
}

/** 私有工具行；凭据只有版本号与掩码摘要。 */
export interface PrivateToolView {
  id: string;
  name: string;
  description: string | null;
  executorKind: PrivateToolExecutor | string;
  executorLabel: string | null;
  fileExtensions: string[];
  status: string;
  currentVersion: number;
  draftChanged: boolean;
  archivedAt: string | null;
  updatedAt: string | null;
  specProtocol: string;
  riskLevel: PrivateRiskLevel | string;
  configJson: string | null;
  secretVersion: number | null;
  secretMaskedSummary: string | null;
  targetOrigin: string | null;
  method: string | null;
}

/** 私有 Agent 行（含 v2 增量字段）。 */
export interface PrivateAgentView {
  id: string;
  name: string;
  description: string | null;
  responsibility: string | null;
  outputRequirements: string | null;
  permissionRole: string;
  recommendable: boolean;
  modelMode: string;
  modelStrategy: string;
  skills: PrivateComponentRef[];
  tools: PrivateComponentRef[];
  status: string;
  currentVersion: number;
  draftChanged: boolean;
  archivedAt: string | null;
  updatedAt: string | null;
  definitionRef: string | null;
  specSha256: string | null;
  specProtocol: PrivateSpecProtocol | string;
  builtinTools: string[];
  mcpTools: PrivateMcpToolRef[];
  defaultBudget: PrivateBudgetSpec | null;
  promptSections: PrivatePromptSections | null;
}

/** 漏斗预览请求：与运行期使用同一份授权解析。 */
export interface PrivateFunnelPreviewPayload {
  agentId: string;
  version: number;
  permissionRole: string;
  readPaths: string[];
  writePaths: string[];
  mcpToolNames: string[];
}

/** 已授予的工具契约。 */
export interface PrivateFunnelGrant {
  exposedName: string;
  sourceKind: string;
  sourceId: string;
  sourceVersion: number;
  kind: string;
  effect: string;
  minimumRiskLevel: PrivateRiskLevel | string;
  specSha256: string;
  allowedPaths: string[];
  allowedExtensions: string[];
}

/** 被裁剪的工具与稳定原因码。 */
export interface PrivateFunnelCropped {
  exposedName: string;
  sourceKind: string;
  sourceId: string;
  reasonCode: string;
  reason: string;
}

/** 漏斗预览结果。 */
export interface PrivateFunnelPreview {
  agentId: string;
  version: number;
  permissionRole: string;
  specSha256: string;
  granted: PrivateFunnelGrant[];
  cropped: PrivateFunnelCropped[];
  notes: string[];
}

/** 配方中的单个工具行：HTTP 只暴露 origin 与方法，凭据只给版本号。 */
export interface PrivateToolRecipe {
  id: string;
  version: number;
  name: string;
  executorKind: string;
  riskLevel: string;
  fileExtensions: string[];
  specSha256: string;
  origin: string | null;
  method: string | null;
  pathTemplate: string | null;
  secretVersion: number | null;
  secretMaskedSummary: string | null;
}

/** 无密钥配方：固定版本的声明与摘要，绝不含凭据密文。 */
export interface PrivateRecipe {
  agentId: string;
  version: number;
  name: string;
  specProtocol: string;
  specSha256: string;
  permissionRole: string;
  modelStrategy: string;
  modelMode: string;
  responsibility: string | null;
  outputRequirements: string | null;
  builtinTools: string[];
  skills: PrivateComponentRef[];
  tools: PrivateComponentRef[];
  mcpTools: PrivateMcpToolRef[];
  defaultBudget: PrivateBudgetSpec | null;
  promptSections: PrivatePromptSections;
  toolRecipes: PrivateToolRecipe[];
  notes: string[];
}

/** 轮换凭据请求：只提交明文一次，响应只回掩码摘要。 */
export interface PrivateRotateSecretPayload {
  secretJson: string;
  maskedSummary: string | null;
}

/** HTTP 工具的 `configJson` 结构（序列化后作为字符串提交）。 */
export interface PrivateToolHttpConfig {
  origin: string;
  method: 'GET' | 'POST' | 'PUT';
  pathTemplate: string;
  allowedQueryKeys: string[];
  allowedPathPatterns: string[];
  maxBytes: number;
  timeoutMs: number;
  maxResponseBytes: number;
}

/** 私有工具 v2 可编辑草稿（保存时序列化成 `ToolRequest`）。 */
export interface PrivateToolDraft {
  name: string;
  description: string;
  executorKind: PrivateToolExecutor | string;
  fileExtensions: string[];
  specProtocol: string;
  riskLevel: PrivateRiskLevel | string;
  configJson: string | null;
  secretJson: string | null;
  secretMaskedSummary: string | null;
}

/** 私有 Agent v2 可编辑草稿（保存时序列化成 `AgentRequest`）。 */
export interface PrivateAgentDraft {
  name: string;
  description: string;
  responsibility: string;
  outputRequirements: string;
  permissionRole: string;
  recommendable: boolean;
  modelStrategy: string;
  modelMode: string;
  skills: PrivateComponentRef[];
  tools: PrivateComponentRef[];
  specProtocol: PrivateSpecProtocol | string;
  builtinTools: string[];
  mcpTools: PrivateMcpToolRef[];
  defaultBudget: PrivateBudgetSpec | null;
  promptSections: PrivatePromptSections;
}
