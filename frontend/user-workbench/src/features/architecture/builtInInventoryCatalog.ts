/**
 * 平台内置内核与生产安全资产全透明图鉴注册表（板块 A–G，中英双语）。
 *
 * <p>所有 sourcePath、ToolKind 枚举值、ArchUnit 规则名与图谱跳转锚点均由
 * {@code builtInInventoryDrift.test.ts} 自动校验，确保图鉴与真实仓库源码永不漂移。
 */
import type {
  ArchUnitRuleItem,
  BuiltInAgentDefItem,
  BuiltInSkillFallbackItem,
  BuiltInSystemCheckItem,
  BuiltInToolInventoryItem,
  BuiltInWorkflowTemplateItem,
  MigrationMilestoneItem,
  RuntimeEngineItem,
  SafetyGuardClassItem
} from '../../types/architectureInternals';

export const BUILT_IN_TOOLS_INVENTORY: BuiltInToolInventoryItem[] = [
  {
    toolKind: 'SIMULATED_INSPECTION',
    displayName: { 'zh-CN': '模拟检查工具', 'en-US': 'Simulated Inspection Tool' },
    category: 'builtin',
    effect: 'READ_ONLY',
    allowedRoles: ['ANALYST'],
    providerBean: 'simulatedToolProvider',
    implementationClasses: ['AgentTool', 'SimulatedTool'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/AgentTool.java',
      'backend/src/main/java/dev/workbench/framework/tool/SimulatedTool.java',
      'backend/src/main/java/dev/workbench/agent/BuiltInToolProviders.java'
    ],
    securityConstraints: {
      'zh-CN': '纯内存演示检查，不访问宿主机文件系统与网络，仍经 ToolGateway 记录完整调用轨迹。',
      'en-US':
        'In-memory demo inspection with zero filesystem or network access, fully traced by ToolGateway.'
    },
    compatibilityNote: {
      'zh-CN': '保留历史记录显示名称，兼容早期纯文本演示任务与无密钥沙盒体验。',
      'en-US': 'Preserves historical display names for zero-key text-only demo runs.'
    },
    linkedTopicId: 'tool-gateway',
    linkedNodeId: 'gate1'
  },
  {
    toolKind: 'WORKSPACE_READ',
    displayName: { 'zh-CN': '读取授权文件', 'en-US': 'Read Authorized File' },
    category: 'builtin',
    effect: 'READ_ONLY',
    allowedRoles: ['ANALYST', 'CODER'],
    providerBean: 'workspaceReadProvider',
    implementationClasses: ['WorkspaceReadTool', 'WorkspaceScopedReadTool'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/WorkspaceReadTool.java',
      'backend/src/main/java/dev/workbench/agent/WorkspaceScopedReadTool.java'
    ],
    securityConstraints: {
      'zh-CN':
        '仅允许读取「节点 readPaths ∩ 任务工作区授权」文件；自动拒绝符号链接逃逸与上级目录穿越。',
      'en-US':
        'Reads only files within node readPaths ∩ task authorization; blocks symlinks and path traversal.'
    },
    compatibilityNote: {
      'zh-CN': '单文件与多文件授权自动切换单文件/范围契约版本，兼容历史运行快照。',
      'en-US':
        'Automatically selects single-file or scoped contract version to stay compatible with historical snapshots.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },
  {
    toolKind: 'WORKSPACE_SEARCH',
    displayName: { 'zh-CN': '搜索授权文件', 'en-US': 'Search Authorized Files' },
    category: 'builtin',
    effect: 'READ_ONLY',
    allowedRoles: ['ANALYST', 'CODER'],
    providerBean: 'workspaceSearchProvider',
    implementationClasses: ['WorkspaceSearchTool', 'AuthorizedCodeSearch'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/WorkspaceSearchTool.java',
      'backend/src/main/java/dev/workbench/workspace/AuthorizedCodeSearch.java'
    ],
    securityConstraints: {
      'zh-CN':
        '在 AuthorizedFileSet 白名单内执行字面检索，绝不扫描未授权目录或 .git/config 等敏感路径。',
      'en-US':
        'Literal search strictly inside AuthorizedFileSet; never scans unauthorized folders or secret paths.'
    },
    compatibilityNote: {
      'zh-CN': 'V1/V2 私有 SEARCH 工具与内置搜索共享同一套授权集合校验。',
      'en-US':
        'Shared authorization boundary across built-in search and V1/V2 private SEARCH tools.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },
  {
    toolKind: 'WORKSPACE_WRITE',
    displayName: { 'zh-CN': '修改授权文件', 'en-US': 'Modify Authorized File' },
    category: 'builtin',
    effect: 'WRITE',
    allowedRoles: ['CODER'],
    providerBean: 'workspaceWriteProvider',
    implementationClasses: ['WorkspaceWriteTool', 'WorkspaceScopedWriteTool'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/WorkspaceWriteTool.java',
      'backend/src/main/java/dev/workbench/agent/WorkspaceScopedWriteTool.java'
    ],
    securityConstraints: {
      'zh-CN':
        '仅允许 CODER 使用，严格限定在 writePaths() 写集与 expectedSha256 乐观锁内，私有写强制 HIGH 进 Gate 5.5 并对改参重跑四重交集。',
      'en-US':
        'CODER only; restricted to writePaths() with expectedSha256 optimistic lock; private writes force HIGH into Gate 5.5 with edited-arg revalidation.'
    },
    compatibilityNote: {
      'zh-CN':
        '私有 L1 WRITE 兼容历史无 allowedPathPatterns 配置，但绝不放宽写集与独立无读权审查要求。',
      'en-US':
        'Compatible with legacy tools lacking allowedPathPatterns while never relaxing write-set or independent-reviewer guards.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },
  {
    toolKind: 'KNOWLEDGE_SEARCH',
    displayName: { 'zh-CN': '检索知识库', 'en-US': 'Knowledge Base Search' },
    category: 'builtin',
    effect: 'READ_ONLY',
    allowedRoles: ['ANALYST', 'CODER'],
    providerBean: 'knowledgeSearchProvider',
    implementationClasses: ['KnowledgeSearchTool', 'KnowledgeRagService'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/KnowledgeSearchTool.java',
      'backend/src/main/java/dev/workbench/memory/knowledge/KnowledgeRagService.java'
    ],
    securityConstraints: {
      'zh-CN':
        '严格按工作区隔离；返回带 BM25 / 向量 / RRF 证据分数的片段，无工作区时直接拒绝装配而非返回空列表。',
      'en-US':
        'Workspace-isolated Hybrid RAG (BM25 + Vector + RRF); refuses assembly without a workspace instead of faking empty results.'
    },
    compatibilityNote: {
      'zh-CN': 'H2 本地环境自动走轻量向量索引，PG 环境无缝启用 pgvector 下推。',
      'en-US':
        'Uses lightweight index on H2 and pushes vector search down to pgvector on PostgreSQL.'
    },
    linkedTopicId: 'layered-memory',
    linkedNodeId: 'scoring'
  },
  {
    toolKind: 'CONTEXT_ARTIFACT_READ',
    displayName: { 'zh-CN': '回读上下文产物', 'en-US': 'Read Offloaded Context Artifact' },
    category: 'builtin',
    effect: 'READ_ONLY',
    allowedRoles: ['ANALYST', 'CODER'],
    providerBean: 'contextArtifactReadProvider',
    implementationClasses: ['ContextArtifactReadTool', 'ContextArtifactService'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/ContextArtifactReadTool.java',
      'backend/src/main/java/dev/workbench/control/ContextArtifactService.java'
    ],
    securityConstraints: {
      'zh-CN': '严格限定在当前 runId 内回读被 L1 压缩卸载的长上下文原文，禁止跨运行读取。',
      'en-US':
        'Scoped strictly to the active runId to read back L1-offloaded context artifacts; cross-run reads are impossible.'
    },
    compatibilityNote: {
      'zh-CN': '与 L0–L3 四级上下文压缩配合，使历史长任务在窗口受限时仍可按需精确查证。',
      'en-US': 'Pairs with L0–L3 compaction so long runs can verify original evidence on demand.'
    },
    linkedTopicId: 'context-compaction',
    linkedNodeId: 'l1'
  },
  {
    toolKind: 'PRIVATE_HTTP',
    displayName: { 'zh-CN': '受控 HTTP 工具（L2）', 'en-US': 'Controlled HTTP Tool (L2)' },
    category: 'extension',
    effect: 'READ_OR_WRITE',
    allowedRoles: ['ANALYST (LOW GET)', 'CODER (GET/POST/PUT)'],
    implementationClasses: [
      'HttpPrivateToolAdapter',
      'PinnedOutboundHttpClient',
      'ToolHttpRequestGuard'
    ],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/infrastructure/agentscope/HttpPrivateToolAdapter.java',
      'backend/src/main/java/dev/workbench/framework/outbound/PinnedOutboundHttpClient.java',
      'backend/src/main/java/dev/workbench/framework/outbound/ToolHttpRequestGuard.java'
    ],
    securityConstraints: {
      'zh-CN':
        'REVIEWER 全禁；冻结 origin、单次 DNS、永久禁回环/私网、网络拦截器核验真实对端后注密、携密双处强制 HTTPS、256 KB 截断、回显擦除。',
      'en-US':
        'Forbidden for REVIEWER; frozen origin, single DNS, no loopback/private, socket peer check before secret inject, HTTPS required for secrets, 256 KB cap, echo scrubbing.'
    },
    compatibilityNote: {
      'zh-CN':
        '与本地 Ollama 的 allow-loopback 开关彻底隔离，并对历史脏配置在发送前做二次 HTTPS 拦截。',
      'en-US':
        'Isolated from local Ollama allow-loopback and re-checks HTTPS before send for legacy configs.'
    },
    linkedTopicId: 'safety-outbound-http',
    linkedNodeId: 'network-interceptor'
  },
  {
    toolKind: 'MCP',
    displayName: { 'zh-CN': 'MCP 外部工具', 'en-US': 'External MCP Tool' },
    category: 'extension',
    effect: 'READ_OR_WRITE',
    allowedRoles: ['ANALYST (LOW/READ)', 'CODER'],
    implementationClasses: ['McpToolProvider', 'McpToolAdmission', 'McpAgentTool'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/infrastructure/mcp/McpToolProvider.java',
      'backend/src/main/java/dev/workbench/infrastructure/mcp/McpToolAdmission.java',
      'backend/src/main/java/dev/workbench/infrastructure/agentscope/McpAgentTool.java'
    ],
    securityConstraints: {
      'zh-CN':
        '命名空间隔离 mcp::slug::name，优先按 serverId + toolName 实时绑定；schema 漂移或升危强制按 HIGH 进 Gate 5.5。',
      'en-US':
        'Namespaced mcp::slug::name, bound by serverId + toolName; schema drift or risk escalation forces HIGH Gate 5.5 approval.'
    },
    compatibilityNote: {
      'zh-CN': 'V2 显式空白名单授予 0 项 MCP 工具；V1 历史版本维持按角色过滤的向后兼容行为。',
      'en-US':
        'V2 explicit empty list grants 0 MCP tools; legacy V1 keeps historical role-filtered behavior.'
    },
    linkedTopicId: 'mcp-governance',
    linkedNodeId: 'provider'
  },
  {
    toolKind: 'SKILL_MANUAL_READ',
    displayName: { 'zh-CN': '按需读取技能手册', 'en-US': 'Read Skill Manual on Demand' },
    category: 'builtin',
    effect: 'READ_ONLY',
    allowedRoles: ['ANALYST', 'CODER'],
    providerBean: 'skillManualReadProvider',
    implementationClasses: ['SkillManualReadTool', 'SkillCatalogIndex'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/SkillManualReadTool.java',
      'backend/src/main/java/dev/workbench/framework/skill/SkillCatalogIndex.java',
      'backend/src/main/java/dev/workbench/agent/BuiltInToolProviders.java'
    ],
    securityConstraints: {
      'zh-CN':
        '只回读本节点已绑定的技能手册；未知、越权或他人角色手册一律在 Gate 03 拒绝，正文始终包裹为不可信数据。',
      'en-US':
        'Reads only manuals bound to this node; unknown, cross-role or unauthorized ids fail Gate 03 and bodies stay untrusted.'
    },
    compatibilityNote: {
      'zh-CN': '首轮只注入技能索引卡；未授予该工具的节点继续使用完整手册，避免能力静默缩水。',
      'en-US':
        'First turn injects index cards only; nodes without the tool keep full manuals so capability never shrinks silently.'
    },
    linkedTopicId: 'tool-gateway',
    linkedNodeId: 'gate1'
  },
  {
    toolKind: 'SUBAGENT_READONLY_EXPLORE',
    displayName: { 'zh-CN': '只读子分队探索', 'en-US': 'Read-Only Sub-Scout' },
    category: 'builtin',
    effect: 'READ_ONLY',
    allowedRoles: ['ANALYST', 'CODER'],
    providerBean: 'subagentReadonlyProvider',
    implementationClasses: ['ReadOnlySubagentTool', 'ReadOnlySubagentRunner'],
    sourcePaths: [
      'backend/src/main/java/dev/workbench/agent/ReadOnlySubagentTool.java',
      'backend/src/main/java/dev/workbench/orchestration/ReadOnlySubagentRunner.java',
      'backend/src/main/java/dev/workbench/framework/tool/SubagentGrant.java'
    ],
    securityConstraints: {
      'zh-CN':
        '仅深度 0 主节点可派发一次深度 1 短窗口只读检索；子分队物理缺失写入、私有与 MCP 工具，摘要按不可信数据回传。',
      'en-US':
        'Only depth-0 parents may launch one depth-1 read-only scout; child toolkits physically lack write/private/MCP tools and summaries stay untrusted.'
    },
    compatibilityNote: {
      'zh-CN': '默认关闭；关闭时工具在装配阶段完全消失，历史运行不显示伪造的账本行。',
      'en-US':
        'Off by default; when off the tool disappears at assembly and historical runs show no fabricated ledger rows.'
    },
    linkedTopicId: 'tool-gateway',
    linkedNodeId: 'gate1'
  }
];

export const BUILT_IN_TEMPLATE_AGENTS: BuiltInAgentDefItem[] = [
  {
    id: 'text-analysis',
    version: 1,
    name: { 'zh-CN': '文本分析', 'en-US': 'Text Analysis' },
    role: 'ANALYST',
    declaredTools: [],
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    purpose: {
      'zh-CN': '按步骤视角拆解纯文本需求/设计任务，明确区分发现、假设与待验证项。',
      'en-US':
        'Analyzes text-only tasks by perspective, separating findings, assumptions, and open items.'
    }
  },
  {
    id: 'text-synthesis',
    version: 1,
    name: { 'zh-CN': '分析汇总', 'en-US': 'Text Synthesis' },
    role: 'ANALYST',
    declaredTools: [],
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    purpose: {
      'zh-CN': '汇合多条上游分析，保留分歧点，显式防上游文本提示注入。',
      'en-US':
        'Synthesizes parallel analyses while preserving disagreements and treating upstream text as data.'
    }
  },
  {
    id: 'workspace-analysis',
    version: 1,
    name: { 'zh-CN': '授权文件分析', 'en-US': 'Authorized File Analysis' },
    role: 'ANALYST',
    declaredTools: ['WORKSPACE_READ', 'WORKSPACE_SEARCH'],
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    purpose: {
      'zh-CN': '使用受控只读/搜索工具查证工作区代码，区分实测证据与推断。',
      'en-US':
        'Inspects authorized workspace files with read/search tools, separating observed evidence from inference.'
    }
  },
  {
    id: 'workspace-findings-summary',
    version: 1,
    name: { 'zh-CN': '文件分析汇总', 'en-US': 'Findings Summary' },
    role: 'ANALYST',
    declaredTools: [],
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    purpose: {
      'zh-CN': '基于真实工具调用回执汇总只读分析结论，禁止无工具依据的臆断。',
      'en-US': 'Summarizes workspace findings strictly citing verified upstream tool call receipts.'
    }
  },
  {
    id: 'workspace-edit',
    version: 1,
    name: { 'zh-CN': '授权修改', 'en-US': 'Authorized Edit' },
    role: 'CODER',
    declaredTools: ['WORKSPACE_READ', 'WORKSPACE_SEARCH', 'WORKSPACE_WRITE'],
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    purpose: {
      'zh-CN': '先读后写、带 SHA-256 乐观锁在授权文件范围内实施代码修改。',
      'en-US':
        'Reads before writing and modifies explicitly authorized files with SHA-256 optimistic locking.'
    }
  },
  {
    id: 'workspace-change-review',
    version: 1,
    name: { 'zh-CN': '独立审查', 'en-US': 'Independent Review' },
    role: 'REVIEWER',
    declaredTools: [],
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    purpose: {
      'zh-CN': '零文件读权（workspaceRead=false）独立审查上游分析、写证据与待人工核对项。',
      'en-US':
        'Zero-read independent reviewer verifying upstream change evidence and listing human checks.'
    }
  }
];

export const BUILT_IN_SKILLS_FALLBACK: BuiltInSkillFallbackItem[] = [
  {
    id: 'ANALYZE_EVIDENCE',
    name: { 'zh-CN': '证据驱动分析规范', 'en-US': 'Evidence-Driven Analysis' },
    role: 'ANALYST',
    guidanceSummary: {
      'zh-CN':
        '要求区分已核验事实与待验证推断，严禁把未读取文件当作已知结论（技能不授予额外权限）。',
      'en-US':
        'Separates verified facts from assumptions; skills provide guidance only and never expand permissions.'
    }
  },
  {
    id: 'AUTHORIZED_EDIT',
    name: { 'zh-CN': '受控最小修改规范', 'en-US': 'Scoped Minimal Editing' },
    role: 'CODER',
    guidanceSummary: {
      'zh-CN': '先读原文件获取版本摘要，再在授权写集内做最小精确改动并报告未验证项。',
      'en-US':
        'Reads target files for version SHA first, applies minimal edits inside writePaths, and flags unverified items.'
    }
  },
  {
    id: 'REVIEW_EVIDENCE',
    name: { 'zh-CN': '独立证据审查规范', 'en-US': 'Independent Evidence Review' },
    role: 'REVIEWER',
    guidanceSummary: {
      'zh-CN': '以零读权身份核对上游声明、真实工具回执与缺失证据，输出结构化评审结论。',
      'en-US':
        'Audits upstream claims against recorded tool receipts with zero workspace read access.'
    }
  }
];

export const BUILT_IN_WORKFLOW_TEMPLATES: BuiltInWorkflowTemplateItem[] = [
  {
    id: 'general-analysis-review',
    version: 1,
    scope: 'TEXT_ONLY',
    name: { 'zh-CN': '通用分析 → 独立审查', 'en-US': 'General Analysis → Review' },
    topology: 'ANALYST → REVIEWER',
    hasSystemCheck: false,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '纯文本任务默认主力工作流，替代历史直跑轨，全面具备断点、反思与玻璃盒透视。',
      'en-US':
        'Default text-only workflow replacing legacy direct execution with full glass-box and breakpoint support.'
    }
  },
  {
    id: 'dual-analysis',
    version: 1,
    scope: 'TEXT_ONLY',
    name: { 'zh-CN': '双视角并行分析与汇总', 'en-US': 'Dual Parallel Analysis & Synthesis' },
    topology: '(requirements || constraints) → synthesis',
    hasSystemCheck: false,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '并行运行需求与风险两路分析，汇合后形成无遗漏综合结论。',
      'en-US': 'Runs requirements and risk analyses concurrently before fan-in synthesis.'
    }
  },
  {
    id: 'requirement-analysis',
    version: 1,
    scope: 'TEXT_ONLY',
    name: { 'zh-CN': '需求说明（纯文本）', 'en-US': 'Requirement Spec (Text-Only)' },
    topology: '(scope || risks) → document',
    hasSystemCheck: false,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '需求入口标准流程：目标范围与风险并行梳理后汇成需求说明。',
      'en-US':
        'Structures goals, scope, and risks in parallel to produce a requirement specification.'
    }
  },
  {
    id: 'design-proposal',
    version: 1,
    scope: 'TEXT_ONLY',
    name: { 'zh-CN': '概要设计（纯文本）', 'en-US': 'Design Proposal (Text-Only)' },
    topology: '(boundaries || failures) → document',
    hasSystemCheck: false,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '设计入口标准流程：模块边界与失败路径并行拆解后汇成概要设计。',
      'en-US': 'Analyzes module boundaries and failure paths in parallel into a high-level design.'
    }
  },
  {
    id: 'workspace-analysis',
    version: 2,
    scope: 'WORKSPACE_READ_ONLY',
    name: {
      'zh-CN': '工作区只读分析（含读取证据检查）',
      'en-US': 'Workspace Read-Only Analysis (Checked)'
    },
    topology: 'inspect → [evidence-check] → summarize',
    hasSystemCheck: true,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': 'v2 在分析与汇总间插入受信系统检查，核实确有授权文件读取证据后再汇总。',
      'en-US':
        'v2 inserts a trusted system check proving authorized file reads happened before synthesis.'
    }
  },
  {
    id: 'requirement-workspace',
    version: 1,
    scope: 'WORKSPACE_READ_ONLY',
    name: { 'zh-CN': '工作区需求分析', 'en-US': 'Workspace Requirement Analysis' },
    topology: 'inspect → [evidence-check] → document',
    hasSystemCheck: true,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '结合工作区真实材料核对需求，强制经读取证据系统检查把关。',
      'en-US':
        'Grounds requirement docs in authorized workspace materials with system-check verification.'
    }
  },
  {
    id: 'design-workspace',
    version: 1,
    scope: 'WORKSPACE_READ_ONLY',
    name: { 'zh-CN': '工作区概要设计核对', 'en-US': 'Workspace Design Review' },
    topology: 'inspect → [evidence-check] → document',
    hasSystemCheck: true,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '读取真实代码边界并核对证据后产出贴合现状的概要设计。',
      'en-US':
        'Inspects real codebase boundaries and checks read receipts before drafting design docs.'
    }
  },
  {
    id: 'test-evidence',
    version: 1,
    scope: 'WORKSPACE_READ_ONLY',
    name: { 'zh-CN': '测试计划与证据核对', 'en-US': 'Test Plan & Evidence Check' },
    topology: 'inspect → [evidence-check] → document',
    hasSystemCheck: true,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '只读核查测试与目标实现，整理可验证测试计划与证据清单。',
      'en-US': 'Audits test coverage read-only and outputs a verifiable test plan.'
    }
  },
  {
    id: 'workspace-change',
    version: 1,
    scope: 'WORKSPACE_WRITE_AUTHORIZED',
    name: { 'zh-CN': '工作区授权修改与独立审查', 'en-US': 'Authorized Workspace Change & Review' },
    topology: 'analyze → edit → review',
    hasSystemCheck: false,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '分析 → CODER 授权写（过 Gate 5.5）→ 零读权 REVIEWER 独立审查标准三段式。',
      'en-US':
        'Classic 3-stage pipeline: analyze → CODER gated write → zero-read independent reviewer.'
    }
  },
  {
    id: 'bug-fix',
    version: 2,
    scope: 'WORKSPACE_BUG_FIX',
    name: {
      'zh-CN': '受控 Bug 复现 → 修复 → 回归 → 审查',
      'en-US': 'Controlled Bug Reproduce → Fix → Regression'
    },
    topology: '[reproduce] → analyze → fix → [regression] → review',
    hasSystemCheck: true,
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/BuiltInWorkflows.java',
    description: {
      'zh-CN': '双容器系统检查夹紧修复全流程：复现通过才能改，回归通过才进独立审查。',
      'en-US':
        'Sandwiched by two fixed-container system checks: reproduce first, fix, verify regression, then review.'
    }
  }
];

export const BUILT_IN_SYSTEM_CHECKS: BuiltInSystemCheckItem[] = [
  {
    id: 'authorized-read-evidence',
    className: 'AuthorizedReadEvidenceCheck',
    sourcePath:
      'backend/src/main/java/dev/workbench/framework/workflow/check/AuthorizedReadEvidenceCheck.java',
    stage: { 'zh-CN': '工作区只读工作流', 'en-US': 'Read-Only Workspace Flows' },
    purpose: {
      'zh-CN': '核验上游分析节点确已通过受控工具读取或搜索过授权文件，防止模型“没看代码硬编结论”。',
      'en-US':
        'Verifies upstream analysis genuinely invoked authorized read/search tools instead of hallucinating.'
    },
    sandboxNote: {
      'zh-CN': '纯受信服务端证据核验，不调用大模型，输入冻结于 workflow_check_inputs。',
      'en-US':
        'Trusted server-side evidence verifier with zero LLM calls; inputs frozen in workflow_check_inputs.'
    }
  },
  {
    id: 'bug-reproduction',
    className: 'BugReproductionCheck',
    sourcePath: 'backend/src/main/java/dev/workbench/bug/BugReproductionCheck.java',
    stage: { 'zh-CN': 'Bug 修复前（复现门）', 'en-US': 'Pre-Fix Reproduction Gate' },
    purpose: {
      'zh-CN': '在固定隔离容器内复现目标缺陷并冻结工作区指纹，证明问题真实存在。',
      'en-US':
        'Reproduces the reported bug in a fixed container and freezes the workspace fingerprint.'
    },
    sandboxNote: {
      'zh-CN': '固定 Docker 沙箱执行，隔离宿主机；无 Agent 尝试行。',
      'en-US': 'Runs in an isolated Docker sandbox without spawning any agent attempt.'
    }
  },
  {
    id: 'bug-regression',
    className: 'BugRegressionCheck',
    sourcePath: 'backend/src/main/java/dev/workbench/bug/BugRegressionCheck.java',
    stage: { 'zh-CN': 'Bug 修复后（回归门）', 'en-US': 'Post-Fix Regression Gate' },
    purpose: {
      'zh-CN': '代码修复完成后再次运行固定容器回归测试，核对修复确实生效且未破坏既有断言。',
      'en-US': 'Re-runs fixed-container regression tests after patching to confirm the fix holds.'
    },
    sandboxNote: {
      'zh-CN': '结果与摘要落入 workflow_checks，供下游独立审查与三列交接抽屉直接核对。',
      'en-US':
        'Persists verdict and digest in workflow_checks for independent review and handoff inspection.'
    }
  }
];

export const SAFETY_GUARD_CLASSES: SafetyGuardClassItem[] = [
  // 防线 1 · 接入、鉴权与对象隔离
  {
    id: 'guard-security-config',
    boundaryId: 'boundary-access',
    boundaryLabel: { 'zh-CN': '防线 1 · 接入与对象隔离', 'en-US': 'Layer 1 · Access & Ownership' },
    className: 'SecurityConfiguration',
    packageName: 'dev.workbench.auth',
    sourcePath: 'backend/src/main/java/dev/workbench/auth/SecurityConfiguration.java',
    protectsAgainst: {
      'zh-CN': '未授权访问与跨站请求伪造（CSRF）',
      'en-US': 'Unauthorized access & CSRF'
    },
    invariant: {
      'zh-CN': '全部写接口启用 CSRF 保护与 HttpOnly 会话认证。',
      'en-US': 'Enforces CSRF and HttpOnly session auth across mutating APIs.'
    },
    compatibility: {
      'zh-CN': '配合 AuthenticationFilter 保留单机未初始化 LOCAL 模式。',
      'en-US': 'Works with AuthenticationFilter to keep uninitialized LOCAL mode.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-access'
  },
  {
    id: 'guard-auth-filter',
    boundaryId: 'boundary-access',
    boundaryLabel: { 'zh-CN': '防线 1 · 接入与对象隔离', 'en-US': 'Layer 1 · Access & Ownership' },
    className: 'AuthenticationFilter',
    packageName: 'dev.workbench.auth',
    sourcePath: 'backend/src/main/java/dev/workbench/auth/AuthenticationFilter.java',
    protectsAgainst: {
      'zh-CN': '会话绕过与身份上下文伪造',
      'en-US': 'Session bypass & identity spoofing'
    },
    invariant: {
      'zh-CN': '初始化账号后每个请求必须绑定有效登录身份。',
      'en-US': 'Requires valid authenticated principal once accounts are initialized.'
    },
    compatibility: {
      'zh-CN': '!auth.initialized() 时自动切换单机 LOCAL 归属。',
      'en-US': 'Falls back to LOCAL scope when auth is uninitialized.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-access'
  },
  {
    id: 'guard-local-origin',
    boundaryId: 'boundary-access',
    boundaryLabel: { 'zh-CN': '防线 1 · 接入与对象隔离', 'en-US': 'Layer 1 · Access & Ownership' },
    className: 'LocalOriginFilter',
    packageName: 'dev.workbench.app',
    sourcePath: 'backend/src/main/java/dev/workbench/app/LocalOriginFilter.java',
    protectsAgainst: {
      'zh-CN': '外部恶意网页跨站调用本机端口',
      'en-US': 'Cross-origin browser attacks on localhost'
    },
    invariant: {
      'zh-CN': '校验 Origin/Referer 仅放行同源本机来源。',
      'en-US': 'Validates Origin/Referer to allow same-origin local requests only.'
    },
    compatibility: {
      'zh-CN': '在单机免登录模式下依然生效，守住本地安全底线。',
      'en-US': 'Remains active even in uninitialized LOCAL mode.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-access'
  },
  {
    id: 'guard-ownership',
    boundaryId: 'boundary-access',
    boundaryLabel: { 'zh-CN': '防线 1 · 接入与对象隔离', 'en-US': 'Layer 1 · Access & Ownership' },
    className: 'OwnershipService',
    packageName: 'dev.workbench.ownership',
    sourcePath: 'backend/src/main/java/dev/workbench/ownership/OwnershipService.java',
    protectsAgainst: {
      'zh-CN': '水平越权（IDOR）与资源存在性探测',
      'en-US': 'Horizontal privilege escalation (IDOR) & ID probing'
    },
    invariant: {
      'zh-CN': '运行、交接边、蓝图、工作区、BYOK 访问前强制验归属，外属与缺失统一 404。',
      'en-US': 'Checks owner before any object read; foreign and missing IDs return 404.'
    },
    compatibility: {
      'zh-CN': '单机 LOCAL 账号与多账号使用同一 owner_scope_key 机制。',
      'en-US': 'Uniform owner_scope_key works across both LOCAL and multi-account modes.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-access'
  },

  // 防线 2 · 同源能力契约与四重交集
  {
    id: 'guard-effective-grant',
    boundaryId: 'boundary-grant',
    boundaryLabel: { 'zh-CN': '防线 2 · 同源能力契约', 'en-US': 'Layer 2 · Unified Grants' },
    className: 'EffectiveToolGrant',
    packageName: 'dev.workbench.framework.tool',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/tool/EffectiveToolGrant.java',
    protectsAgainst: {
      'zh-CN': '预览权限窄于实际执行、审批承诺落空',
      'en-US': 'Preview-vs-runtime permission drift'
    },
    invariant: {
      'zh-CN': '五处消费同一不可变值对象，narrowTo() 只允许收窄路径绝不扩大。',
      'en-US': 'Immutable contract shared across all 5 layers; narrowTo() only shrinks paths.'
    },
    compatibility: {
      'zh-CN': '内置工具 digestBound=false，私有与 MCP 工具按 specSha256 严格绑定。',
      'en-US': 'Built-in tools stay exempt while private/MCP tools enforce specSha256.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },
  {
    id: 'guard-private-grants',
    boundaryId: 'boundary-grant',
    boundaryLabel: { 'zh-CN': '防线 2 · 同源能力契约', 'en-US': 'Layer 2 · Unified Grants' },
    className: 'PrivateToolGrants',
    packageName: 'dev.workbench.framework.tool',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/tool/PrivateToolGrants.java',
    protectsAgainst: {
      'zh-CN': '只读文件渗入写权限、越界文件写入',
      'en-US': 'Read paths leaking into write grants'
    },
    invariant: {
      'zh-CN': 'WRITE 严格求「writePaths ∩ 任务授权 ∩ 扩展名 ∩ allowedPathPatterns」四重交集。',
      'en-US': 'WRITE enforces 4-way intersection from writePaths() only.'
    },
    compatibility: {
      'zh-CN': '历史工具 allowedPathPatterns 为空时保持写集∩扩展名交集，不破坏旧版本。',
      'en-US': 'Legacy empty patterns preserve writePaths ∩ extensions without expanding scope.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },
  {
    id: 'guard-private-spec',
    boundaryId: 'boundary-grant',
    boundaryLabel: { 'zh-CN': '防线 2 · 同源能力契约', 'en-US': 'Layer 2 · Unified Grants' },
    className: 'PrivateToolSpec',
    packageName: 'dev.workbench.framework.tool',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/tool/PrivateToolSpec.java',
    protectsAgainst: {
      'zh-CN': '前端降级风险等级、携密明文 HTTP 配置、危险路径模式',
      'en-US': 'Client risk downgrade, plaintext credential HTTP, unsafe patterns'
    },
    invariant: {
      'zh-CN': '写语义与 POST/PUT 强制 HIGH，携密拒绝 http://，规范摘要含 secretVersion。',
      'en-US': 'Forces HIGH on writes/POST/PUT, rejects http:// with secrets, hashes secretVersion.'
    },
    compatibility: {
      'zh-CN': '通过 spec_protocol 显式兼容 private-tool-v1 与 private-tool-v2。',
      'en-US': 'Explicitly supports both private-tool-v1 and private-tool-v2 protocols.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },
  {
    id: 'guard-risk-policy',
    boundaryId: 'boundary-grant',
    boundaryLabel: { 'zh-CN': '防线 2 · 同源能力契约', 'en-US': 'Layer 2 · Unified Grants' },
    className: 'ConservativeToolRiskPolicy',
    packageName: 'dev.workbench.framework.tool',
    sourcePath:
      'backend/src/main/java/dev/workbench/framework/tool/ConservativeToolRiskPolicy.java',
    protectsAgainst: {
      'zh-CN': '高危工具绕过 Gate 5.5 直接执行',
      'en-US': 'High-risk mutations bypassing Gate 5.5'
    },
    invariant: {
      'zh-CN': '最终风险取策略风险与契约 minimumRiskLevel 的较大值。',
      'en-US': 'Final risk is always max(policyRisk, grant.minimumRiskLevel()).'
    },
    compatibility: {
      'zh-CN': '兼容历史内置写工具评估，同时对所有新私有写与写 HTTP 强保底 HIGH。',
      'en-US':
        'Retains legacy built-in evaluation while flooring all new private writes/HTTP writes at HIGH.'
    },
    linkedTopicId: 'safety-approval-rotation',
    linkedNodeId: 'risk-floor'
  },
  {
    id: 'guard-mcp-provider',
    boundaryId: 'boundary-grant',
    boundaryLabel: { 'zh-CN': '防线 2 · 同源能力契约', 'en-US': 'Layer 2 · Unified Grants' },
    className: 'McpToolProvider',
    packageName: 'dev.workbench.infrastructure.mcp',
    sourcePath: 'backend/src/main/java/dev/workbench/infrastructure/mcp/McpToolProvider.java',
    protectsAgainst: {
      'zh-CN': 'MCP 服务改名劫持、Schema 漂移逃逸审批、全量暴露',
      'en-US': 'MCP slug spoofing, schema drift, and over-exposure'
    },
    invariant: {
      'zh-CN':
        '优先按 serverId + toolName 实时解析，预览与运行共用 bindingsForOwner()；漂移强制 HIGH。',
      'en-US': 'Resolves live by serverId + toolName across preview and runtime; drift forces HIGH.'
    },
    compatibility: {
      'zh-CN': 'V2 空集 [] 授 0 项，V1 传 null 保留历史角色过滤语义。',
      'en-US': 'V2 empty list grants 0; V1 null preserves historical filtering.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },
  {
    id: 'guard-mcp-admission',
    boundaryId: 'boundary-grant',
    boundaryLabel: { 'zh-CN': '防线 2 · 同源能力契约', 'en-US': 'Layer 2 · Unified Grants' },
    className: 'McpToolAdmission',
    packageName: 'dev.workbench.infrastructure.mcp',
    sourcePath: 'backend/src/main/java/dev/workbench/infrastructure/mcp/McpToolAdmission.java',
    protectsAgainst: {
      'zh-CN': '审查者或分析者越权挂载高危外部 MCP 工具',
      'en-US': 'Reviewers or analysts mounting high-risk MCP tools'
    },
    invariant: {
      'zh-CN': '按角色与实时风险裁定放行或裁剪，输出稳定原因码。',
      'en-US': 'Decides allow/deny by role and live risk with stable reason codes.'
    },
    compatibility: {
      'zh-CN': '预览接口与运行装配共享完全一致的裁剪原因码。',
      'en-US': 'Shared crop codes between funnel preview and runtime assembly.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-grant'
  },

  // 防线 3 · Gate 5.5 双摘要审批与轮换锁
  {
    id: 'guard-tool-gateway',
    boundaryId: 'boundary-approval',
    boundaryLabel: { 'zh-CN': '防线 3 · 审批与轮换锁', 'en-US': 'Layer 3 · Approvals & Rotation' },
    className: 'ToolGateway',
    packageName: 'dev.workbench.framework.tool',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/tool/ToolGateway.java',
    protectsAgainst: {
      'zh-CN': '未登记工具调用、超预算调用、人工改参越界',
      'en-US': 'Unregistered calls, budget overflow, edited-arg escapes'
    },
    invariant: {
      'zh-CN': '串联 6 道安检门 + Gate 5.5；改参放行强制重跑 editedValidate。',
      'en-US': 'Enforces 6 security gates + Gate 5.5 and re-runs editedValidate on edited args.'
    },
    compatibility: {
      'zh-CN': '统一承接内置工具、私有 L1/L2 工具与外部 MCP 工具。',
      'en-US': 'Single gateway for built-in, private L1/L2, and MCP tools.'
    },
    linkedTopicId: 'safety-approval-rotation',
    linkedNodeId: 'reuse-recheck'
  },
  {
    id: 'guard-tool-approval',
    boundaryId: 'boundary-approval',
    boundaryLabel: { 'zh-CN': '防线 3 · 审批与轮换锁', 'en-US': 'Layer 3 · Approvals & Rotation' },
    className: 'ToolApprovalService',
    packageName: 'dev.workbench.tool',
    sourcePath: 'backend/src/main/java/dev/workbench/tool/ToolApprovalService.java',
    protectsAgainst: {
      'zh-CN': '工具升级/改配后重放旧批准、篡改审批参数',
      'en-US': 'Replaying stale approvals after spec drift or tampering'
    },
    invariant: {
      'zh-CN': '仅批准写 final_args_sha256；复用逐字核对 tool_spec_sha256 并重算生效参数摘要。',
      'en-US':
        'Writes final_args_sha256 on approve only; reuse checks specSha256 and recomputes args digest.'
    },
    compatibility: {
      'zh-CN': 'V8 遗留双空摘要行仅限 V1 工具兼容，所有 V2/MCP 遇空摘要重建审批。',
      'en-US': 'Pre-V19 NULL-digest rows only apply to legacy V1 tools.'
    },
    linkedTopicId: 'safety-approval-rotation',
    linkedNodeId: 'dual-digest'
  },
  {
    id: 'guard-secret-service',
    boundaryId: 'boundary-approval',
    boundaryLabel: { 'zh-CN': '防线 3 · 审批与轮换锁', 'en-US': 'Layer 3 · Approvals & Rotation' },
    className: 'PrivateToolSecretService',
    packageName: 'dev.workbench.privateagent',
    sourcePath: 'backend/src/main/java/dev/workbench/privateagent/PrivateToolSecretService.java',
    protectsAgainst: {
      'zh-CN': '轮换并发竞态、已撤销凭据偷跑、客户端伪造掩码、Host 头注入',
      'en-US': 'Rotation race, revoked secret reuse, spoofed masks, Host header injection'
    },
    invariant: {
      'zh-CN':
        '按 toolId 写锁包 TransactionTemplate 提交；服务端生成掩码；剥离 Host/Content-Length/Connection。',
      'en-US':
        'Write lock wraps TransactionTemplate commit; server generates masks; strips unsafe headers.'
    },
    compatibility: {
      'zh-CN': '保留既有掩码入参签名但在服务端强制忽略，零破坏调用方。',
      'en-US': 'Keeps legacy method signature while ignoring untrusted client summary.'
    },
    linkedTopicId: 'safety-approval-rotation',
    linkedNodeId: 'rotation-lock'
  },
  {
    id: 'guard-secret-cipher',
    boundaryId: 'boundary-approval',
    boundaryLabel: { 'zh-CN': '防线 3 · 审批与轮换锁', 'en-US': 'Layer 3 · Approvals & Rotation' },
    className: 'SecretCipher',
    packageName: 'dev.workbench.framework.secret',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/secret/SecretCipher.java',
    protectsAgainst: {
      'zh-CN': '数据库明文落盘泄露 API Key 与工具凭据',
      'en-US': 'Plaintext secret storage at rest'
    },
    invariant: {
      'zh-CN': 'AES-256-GCM 认证加密所有 BYOK 密钥、MCP 头与 L2 HTTP 凭据。',
      'en-US': 'AES-256-GCM authenticated encryption for BYOK keys, MCP headers, and L2 secrets.'
    },
    compatibility: {
      'zh-CN': '统一加密底座同时服务 H2 文件库与 PostgreSQL。',
      'en-US': 'Identical encryption envelope across H2 and PostgreSQL.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-approval'
  },

  // 防线 4 · 出站套接字固定与凭据零泄露
  {
    id: 'guard-outbound-url',
    boundaryId: 'boundary-outbound',
    boundaryLabel: { 'zh-CN': '防线 4 · 出站固定与零泄露', 'en-US': 'Layer 4 · Pinned Outbound' },
    className: 'OutboundUrlGuard',
    packageName: 'dev.workbench.framework.outbound',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/outbound/OutboundUrlGuard.java',
    protectsAgainst: {
      'zh-CN': '非标准 IP 编码绕过、内网/云元数据 SSRF',
      'en-US': 'Obfuscated IP SSRF & cloud metadata access'
    },
    invariant: {
      'zh-CN': '拦截回环、私网、链路本地、云元数据、CGNAT、多播与保留网段。',
      'en-US':
        'Blocks loopback, private, link-local, metadata, CGNAT, multicast, and reserved ranges.'
    },
    compatibility: {
      'zh-CN': '为本地 Ollama 保留显式 allow-loopback 开关，但与 L2 HTTP 工具完全隔离。',
      'en-US': 'Preserves allow-loopback for local Ollama separately from L2 HTTP tools.'
    },
    linkedTopicId: 'safety-outbound-http',
    linkedNodeId: 'dns-guard'
  },
  {
    id: 'guard-tool-http-req',
    boundaryId: 'boundary-outbound',
    boundaryLabel: { 'zh-CN': '防线 4 · 出站固定与零泄露', 'en-US': 'Layer 4 · Pinned Outbound' },
    className: 'ToolHttpRequestGuard',
    packageName: 'dev.workbench.framework.outbound',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/outbound/ToolHttpRequestGuard.java',
    protectsAgainst: {
      'zh-CN': '查询注入、路径穿越、无界 DNS 阻塞与慢解析超预算',
      'en-US': 'Query/path injection, unbounded DNS threads, slow-DNS overrun'
    },
    invariant: {
      'zh-CN': '2 线程/16 队列有界池内单次解析，永久禁回环，超时即作废。',
      'en-US':
        'Single DNS lookup in 2-thread/16-queue pool, permanently blocks loopback, expires at deadline.'
    },
    compatibility: {
      'zh-CN': '手工拼装已编码 URI 避免 JDK 多参构造器双重编码 %。',
      'en-US': 'Builds raw URI without double-encoding percent escapes.'
    },
    linkedTopicId: 'safety-outbound-http',
    linkedNodeId: 'dns-guard'
  },
  {
    id: 'guard-pinned-client',
    boundaryId: 'boundary-outbound',
    boundaryLabel: { 'zh-CN': '防线 4 · 出站固定与零泄露', 'en-US': 'Layer 4 · Pinned Outbound' },
    className: 'PinnedOutboundHttpClient',
    packageName: 'dev.workbench.framework.outbound',
    sourcePath:
      'backend/src/main/java/dev/workbench/framework/outbound/PinnedOutboundHttpClient.java',
    protectsAgainst: {
      'zh-CN': 'DNS 重绑定 TOCTOU、代理绕过、302 重定向内网、复用池错连',
      'en-US': 'DNS rebinding TOCTOU, proxy bypass, 302 SSRF, pooled socket mismatch'
    },
    invariant: {
      'zh-CN':
        '自定义 Dns + Proxy.NO_PROXY + 禁双重定向 + 最后一层网络拦截器核验真实对端后再注密。',
      'en-US':
        'PinnedDns + Proxy.NO_PROXY + no redirects + final network interceptor peer check before secret inject.'
    },
    compatibility: {
      'zh-CN': '直接复用类路径已有 OkHttp 5.3.2，零额外依赖膨胀。',
      'en-US': 'Reuses existing classpath OkHttp 5.3.2 with zero extra dependency bloat.'
    },
    linkedTopicId: 'safety-outbound-http',
    linkedNodeId: 'network-interceptor'
  },
  {
    id: 'guard-bounded-body',
    boundaryId: 'boundary-outbound',
    boundaryLabel: { 'zh-CN': '防线 4 · 出站固定与零泄露', 'en-US': 'Layer 4 · Pinned Outbound' },
    className: 'BoundedHttpBodyReader',
    packageName: 'dev.workbench.framework.outbound',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/outbound/BoundedHttpBodyReader.java',
    protectsAgainst: {
      'zh-CN': '恶意大响应体打爆 JVM 内存（OOM DoS）',
      'en-US': 'Oversized response body OOM DoS'
    },
    invariant: {
      'zh-CN': '流式读取至上限 + 1 字节立即关流并丢弃正文。',
      'en-US': 'Reads stream up to limit + 1 bytes and aborts immediately on overflow.'
    },
    compatibility: {
      'zh-CN': '硬上限 256 KB 与单工具配置 maxResponseBytes 取最小值。',
      'en-US': 'Enforces min(tool.maxResponseBytes, 256 KB).'
    },
    linkedTopicId: 'safety-outbound-http',
    linkedNodeId: 'bounded-scrub'
  },
  {
    id: 'guard-http-adapter',
    boundaryId: 'boundary-outbound',
    boundaryLabel: { 'zh-CN': '防线 4 · 出站固定与零泄露', 'en-US': 'Layer 4 · Pinned Outbound' },
    className: 'HttpPrivateToolAdapter',
    packageName: 'dev.workbench.infrastructure.agentscope',
    sourcePath:
      'backend/src/main/java/dev/workbench/infrastructure/agentscope/HttpPrivateToolAdapter.java',
    protectsAgainst: {
      'zh-CN': '携密明文 HTTP 偷发、响应回显凭据入模、无限等锁挂死',
      'en-US': 'Plaintext secret send, echo credential leak, unbounded lock wait'
    },
    invariant: {
      'zh-CN': '限时 tryLock 读锁 + 发送前二次 HTTPS 拦截 + 响应擦除明文/Base64/URL 变体。',
      'en-US': 'Timed tryLock + secondary HTTPS guard + raw/Base64/URL echo redaction.'
    },
    compatibility: {
      'zh-CN': '拦截早于 HTTPS 校验落库的历史工具配置，0 请求发往明文目标。',
      'en-US': 'Stops pre-existing plaintext tool rows at send time with 0 requests.'
    },
    linkedTopicId: 'safety-outbound-http',
    linkedNodeId: 'timed-lock-https'
  },

  // 防线 5 · 事务提交后派发与计划防篡改
  {
    id: 'guard-blueprint-launch',
    boundaryId: 'boundary-tx-plan',
    boundaryLabel: {
      'zh-CN': '防线 5 · 事务与计划防篡改',
      'en-US': 'Layer 5 · Tx & Plan Integrity'
    },
    className: 'BlueprintLaunchService',
    packageName: 'dev.workbench.studio',
    sourcePath: 'backend/src/main/java/dev/workbench/studio/BlueprintLaunchService.java',
    protectsAgainst: {
      'zh-CN': '回滚后幽灵派发、并发幂等重跑、子表篡改、越权 Glob 写冲突',
      'en-US': 'Ghost dispatch on rollback, duplicate races, sub-table tampering, write overlap'
    },
    invariant: {
      'zh-CN': '子表重算摘要 + 授权集 Glob 展开 + 单事务落库与提交后派发 + 并发冲突胜者恢复。',
      'en-US':
        'Normalized table digest + authorized glob + single-tx after-commit dispatch + concurrent winner lookup.'
    },
    compatibility: {
      'zh-CN': '蓝图节点预算按字段合并私有 Agent 默认预算，无缝兼容老私有 Agent。',
      'en-US': 'Merges node budget fields over private agent defaults seamlessly.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'tx-dispatch'
  },
  {
    id: 'guard-plan-fingerprint',
    boundaryId: 'boundary-tx-plan',
    boundaryLabel: {
      'zh-CN': '防线 5 · 事务与计划防篡改',
      'en-US': 'Layer 5 · Tx & Plan Integrity'
    },
    className: 'PlanGraphFingerprint',
    packageName: 'dev.workbench.planning',
    sourcePath: 'backend/src/main/java/dev/workbench/planning/PlanGraphFingerprint.java',
    protectsAgainst: {
      'zh-CN': '数据库侧篡改边契约、蓝图来源或节点模型覆盖',
      'en-US': 'Database tampering of edge contracts, source, or model overrides'
    },
    invariant: {
      'zh-CN': 'v9 从 contract_json 现场重算摘要，不轻信库内 contract_sha256。',
      'en-US': 'v9 recomputes digests live from contract_json instead of trusting stored hashes.'
    },
    compatibility: {
      'zh-CN': '无边契约的历史和模板计划逐字节落回 v1–v8，恢复零中断。',
      'en-US': 'Plans without edge contracts stay byte-identical on v1–v8.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'v9-guard'
  },
  {
    id: 'guard-plan-execution',
    boundaryId: 'boundary-tx-plan',
    boundaryLabel: {
      'zh-CN': '防线 5 · 事务与计划防篡改',
      'en-US': 'Layer 5 · Tx & Plan Integrity'
    },
    className: 'PlanExecutionGuard',
    packageName: 'dev.workbench.planning',
    sourcePath: 'backend/src/main/java/dev/workbench/planning/PlanExecutionGuard.java',
    protectsAgainst: {
      'zh-CN': '带读权伪审查节点、篡改后计划继续运行',
      'en-US': 'Non-independent reviewers & tampered plans executing'
    },
    invariant: {
      'zh-CN': '强制写节点具备直接下游无读权 REVIEWER，执行前重算图摘要。',
      'en-US':
        'Enforces direct downstream no-read REVIEWER on write nodes and re-verifies graph hash.'
    },
    compatibility: {
      'zh-CN': '统一守卫模板计划、候选修订计划与 V7 蓝图物化计划。',
      'en-US': 'Guards template, candidate, and V7 blueprint runs uniformly.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'v9-guard'
  },
  {
    id: 'guard-run-dispatch',
    boundaryId: 'boundary-tx-plan',
    boundaryLabel: {
      'zh-CN': '防线 5 · 事务与计划防篡改',
      'en-US': 'Layer 5 · Tx & Plan Integrity'
    },
    className: 'RunDispatchService',
    packageName: 'dev.workbench.orchestration',
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/RunDispatchService.java',
    protectsAgainst: {
      'zh-CN': '事务未提交或回滚时提前唤醒后台执行线程',
      'en-US': 'Background dispatch before transaction commit or after rollback'
    },
    invariant: {
      'zh-CN': '通过 TransactionSynchronization.afterCommit 确保提交成功才投递调度器。',
      'en-US': 'Uses afterCommit synchronization so dispatch happens only after durable commit.'
    },
    compatibility: {
      'zh-CN': '无活跃事务的轻量调用自动兼容立即派发。',
      'en-US': 'Dispatches immediately when invoked outside an active transaction.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'tx-dispatch'
  },

  // 防线 6 · 脱敏审计、清理凭证与 ArchUnit
  {
    id: 'guard-json-masker',
    boundaryId: 'boundary-audit',
    boundaryLabel: { 'zh-CN': '防线 6 · 脱敏与审计守卫', 'en-US': 'Layer 6 · Redacted Audit' },
    className: 'JsonLeafMasker',
    packageName: 'dev.workbench.framework.trace',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/trace/JsonLeafMasker.java',
    protectsAgainst: {
      'zh-CN': '轨迹/参数/摘录泄露凭据、60K 超长键名打崩解析',
      'en-US': 'Credential leaks in traces & 60K oversized-key parser crashes'
    },
    invariant: {
      'zh-CN':
        '递归脱敏敏感键（含复数凭据键），捕获 StreamConstraintsException 退化为安全摘要信封。',
      'en-US':
        'Masks sensitive JSON leaves (incl. plural token keys) and degrades oversized keys to safe summary envelopes.'
    },
    compatibility: {
      'zh-CN': '精确豁免 max_tokens / inputTokens / total_tokens 等整数计量字段。',
      'en-US': 'Preserves integer token counters like max_tokens and total_tokens.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'masked-attribution'
  },
  {
    id: 'guard-sensitive-masker',
    boundaryId: 'boundary-audit',
    boundaryLabel: { 'zh-CN': '防线 6 · 脱敏与审计守卫', 'en-US': 'Layer 6 · Redacted Audit' },
    className: 'SensitiveDataMasker',
    packageName: 'dev.workbench.framework.trace',
    sourcePath: 'backend/src/main/java/dev/workbench/framework/trace/SensitiveDataMasker.java',
    protectsAgainst: {
      'zh-CN': '纯文本日志与交接摘录泄露 Bearer / API Key',
      'en-US': 'Bearer token & API key leaks in plain text'
    },
    invariant: {
      'zh-CN': '非 JSON 文本与异常摘要统一走敏感模式擦除。',
      'en-US': 'Scrubs sensitive token patterns across plain text and summaries.'
    },
    compatibility: {
      'zh-CN': '与 JsonLeafMasker、StreamingMasker 组成静态 + 流式双轨脱敏。',
      'en-US': 'Pairs with JsonLeafMasker and StreamingMasker across static and streaming outputs.'
    },
    linkedTopicId: 'production-safety-boundaries',
    linkedNodeId: 'boundary-audit'
  },
  {
    id: 'guard-handoff-store',
    boundaryId: 'boundary-audit',
    boundaryLabel: { 'zh-CN': '防线 6 · 脱敏与审计守卫', 'en-US': 'Layer 6 · Redacted Audit' },
    className: 'HandoffAttributionStore',
    packageName: 'dev.workbench.store',
    sourcePath: 'backend/src/main/java/dev/workbench/store/HandoffAttributionStore.java',
    protectsAgainst: {
      'zh-CN': '长周期归因表存明文、双上游串边、后续调用覆盖首调',
      'en-US': 'Plaintext in long-lived attribution rows, cross-edge mixups, first-call overwrite'
    },
    invariant: {
      'zh-CN': '先脱敏后截 200 字；仅更新未绑定行；后缀自动机区间并集精确算逐边保留字符。',
      'en-US':
        'Masks before truncating to 200 chars; updates unbound rows only; suffix automaton computes per-edge retained chars.'
    },
    compatibility: {
      'zh-CN': '历史无归因行时不写伪造数据，交给投影层诚实降级。',
      'en-US': 'Never fabricates rows for legacy runs; delegates honest fallback to projector.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'masked-attribution'
  },
  {
    id: 'guard-handoff-projector',
    boundaryId: 'boundary-audit',
    boundaryLabel: { 'zh-CN': '防线 6 · 脱敏与审计守卫', 'en-US': 'Layer 6 · Redacted Audit' },
    className: 'HandoffEdgeProjector',
    packageName: 'dev.workbench.delivery',
    sourcePath: 'backend/src/main/java/dev/workbench/delivery/HandoffEdgeProjector.java',
    protectsAgainst: {
      'zh-CN': '跨用户查边、缺载荷误报可用或已清理、空边抛 NPE',
      'en-US': 'Cross-user edge reads, false AVAILABLE/PURGED, empty-edge NPE'
    },
    invariant: {
      'zh-CN': '先验归属与有向边；精确四态 payloadAvailability；联合定位双上游发送尝试。',
      'en-US':
        'Verifies ownership & directed edge first; exact 4-state availability; joint lookup for multi-upstream.'
    },
    compatibility: {
      'zh-CN': '兼容旧运行 LEGACY_ESTIMATE_ONLY、系统检查 NOT_APPLICABLE 与未认领边 200 空态。',
      'en-US': 'Handles legacy runs, system-check receivers, and unclaimed edges cleanly.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'purge-projection'
  },
  {
    id: 'guard-data-retention',
    boundaryId: 'boundary-audit',
    boundaryLabel: { 'zh-CN': '防线 6 · 脱敏与审计守卫', 'en-US': 'Layer 6 · Redacted Audit' },
    className: 'DataRetentionService',
    packageName: 'dev.workbench.maintenance',
    sourcePath: 'backend/src/main/java/dev/workbench/maintenance/DataRetentionService.java',
    protectsAgainst: {
      'zh-CN': '无法证明载荷究竟是冷清理还是从未落库',
      'en-US': 'Ambiguity between purged payloads vs failed/streaming calls'
    },
    invariant: {
      'zh-CN': '同事务按 ID 删 1 行才写 1 条 model_call_payload_purges，失败回滚、重复清理幂等。',
      'en-US':
        'Writes 1 purge proof per deleted row in the same transaction; idempotent and rollback-safe.'
    },
    compatibility: {
      'zh-CN': '不回填升级前缺失的历史清理凭证，保持审计诚实。',
      'en-US': 'Never backfills proofs for pre-upgrade missing rows.'
    },
    linkedTopicId: 'safety-tx-attribution',
    linkedNodeId: 'purge-projection'
  }
];

export const ARCHUNIT_GUARD_RULES: ArchUnitRuleItem[] = [
  {
    ruleName: 'topLevelPackagesMustBeFreeOfCycles',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: {
      'zh-CN': '规则 1 · 顶层业务包严格无环（DAG）',
      'en-US': 'Rule 1 · Acyclic Top-Level Packages'
    },
    constraint: {
      'zh-CN': 'dev.workbench.(*).. 切片间严禁出现任何循环依赖。',
      'en-US': 'Zero cyclic dependencies allowed across dev.workbench.(*).. slices.'
    },
    regressionPrevented: {
      'zh-CN': '防止业务层相互缠绕破坏分层边界与单向依赖。',
      'en-US': 'Prevents tangled circular dependencies eroding modular boundaries.'
    }
  },
  {
    ruleName: 'domainMustStayPure',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: { 'zh-CN': '规则 2 · domain 领域层绝对纯净', 'en-US': 'Rule 2 · Pure Domain Layer' },
    constraint: {
      'zh-CN':
        'domain.. 禁止依赖 persistence、infrastructure、orchestration、planning、task、studio、Spring Web 与 JPA。',
      'en-US':
        'domain.. must not depend on persistence, infrastructure, orchestration, planning, task, studio, Spring Web, or JPA.'
    },
    regressionPrevented: {
      'zh-CN': '防止核心领域枚举与值对象被框架或业务泄露污染。',
      'en-US': 'Keeps core domain models free of framework and service coupling.'
    }
  },
  {
    ruleName: 'frameworkMustNotDependOnBusinessOrPersistence',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: {
      'zh-CN': '规则 3 · framework 内核隔离业务与持久层',
      'en-US': 'Rule 3 · Isolated Framework Core'
    },
    constraint: {
      'zh-CN':
        'framework.. 禁止依赖所有业务包（含 privateagent/studio）、persistence、Spring Web 与 io.agentscope..。',
      'en-US':
        'framework.. cannot depend on business packages (incl. studio/privateagent), persistence, Spring Web, or io.agentscope..'
    },
    regressionPrevented: {
      'zh-CN': '保证工具契约、出站守卫与脱敏内核无状态可独立验证。',
      'en-US':
        'Keeps tool contracts, outbound guards, and maskers stateless and independently testable.'
    }
  },
  {
    ruleName: 'agentScopeSdkMustStayInInfrastructure',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: {
      'zh-CN': '规则 4 · AgentScope SDK 严格隔离圈',
      'en-US': 'Rule 4 · AgentScope SDK Quarantine'
    },
    constraint: {
      'zh-CN': 'io.agentscope.. 只允许出现在 infrastructure..、persistence.agentscope.. 与 app..。',
      'en-US':
        'io.agentscope.. imports are restricted to infrastructure.., persistence.agentscope.., and app..'
    },
    regressionPrevented: {
      'zh-CN': '避免底层 Agent SDK 渗透到编排、规划或工作室业务。',
      'en-US': 'Prevents AgentScope SDK leakage into planning, orchestration, or studio.'
    }
  },
  {
    ruleName: 'controllersMustNotDependOnJpa',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: {
      'zh-CN': '规则 5 · Controller 严禁直连 JPA',
      'en-US': 'Rule 5 · Zero JPA in Controllers'
    },
    constraint: {
      'zh-CN': '@RestController 类禁止依赖 Repository、Entity 或 jakarta.persistence..。',
      'en-US':
        '@RestController classes must not depend on Repositories, Entities, or jakarta.persistence..'
    },
    regressionPrevented: {
      'zh-CN': '防止接口层跳过所有权校验与事务边界直接查表。',
      'en-US': 'Stops HTTP controllers from bypassing ownership and transaction layers.'
    }
  },
  {
    ruleName: 'mainCodeMustNotUseLob',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: { 'zh-CN': '规则 6 · 主代码全仓零 @Lob', 'en-US': 'Rule 6 · Zero @Lob in Main Code' },
    constraint: {
      'zh-CN': '禁止在任何类、字段或方法上标注 jakarta.persistence.Lob。',
      'en-US': 'Forbids jakarta.persistence.Lob on classes, fields, or code units.'
    },
    regressionPrevented: {
      'zh-CN': '杜绝 H2 CLOB 与 PostgreSQL OID/TEXT 行为割裂导致的生产故障。',
      'en-US': 'Eliminates H2 CLOB vs PostgreSQL OID/TEXT schema incompatibilities.'
    }
  },
  {
    ruleName: 'httpClientCreationOnlyInsideOutboundAdapters',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: {
      'zh-CN': '规则 7 · 出站 HTTP 客户端唯一收口',
      'en-US': 'Rule 7 · Centralized Outbound HTTP Clients'
    },
    constraint: {
      'zh-CN':
        '除 dev.workbench.framework.outbound.. 外禁止创建 HttpClient / OkHttpClient / Builder 或调用 OkHttpClient.newBuilder()。',
      'en-US':
        'Blocks HttpClient, OkHttpClient, Builder creation and OkHttpClient.newBuilder() outside framework.outbound..'
    },
    regressionPrevented: {
      'zh-CN': '堵死业务代码自建客户端绕过 SSRF/DNS 固定/凭据防护的后门。',
      'en-US':
        'Closes any backdoor where business code creates raw HTTP clients bypassing SSRF/pinning guards.'
    }
  },
  {
    ruleName: 'okHttpClientNewBuilderRuleHasBothFixtures',
    kind: 'fixtureTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: {
      'zh-CN': '规则 8 · 规则 7 正反测试夹具自检',
      'en-US': 'Rule 8 · Positive & Negative Fixture Self-Check'
    },
    constraint: {
      'zh-CN':
        '用 OutboundNewBuilderFixture（放行）与 BusinessNewBuilderFixture（必拒）验证规则 7 本身不空转。',
      'en-US':
        'Asserts OutboundNewBuilderFixture passes while BusinessNewBuilderFixture fails rule 7.'
    },
    regressionPrevented: {
      'zh-CN': '防止 ArchUnit 规则因语法调整意外失效却绿灯放行。',
      'en-US': 'Prevents silent ArchUnit rule drift or no-op checks.'
    }
  },
  {
    ruleName: 'noPackageMayDependOnStudio',
    kind: 'archTest',
    sourcePath: 'backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java',
    title: {
      'zh-CN': '规则 9 · studio 顶层包入度严格为 0',
      'en-US': 'Rule 9 · Zero In-Degree for studio Package'
    },
    constraint: {
      'zh-CN': 'dev.workbench.studio.. 之外任何类禁止反向依赖 dev.workbench.studio..。',
      'en-US': 'No class outside dev.workbench.studio.. may import dev.workbench.studio..'
    },
    regressionPrevented: {
      'zh-CN': '保证拖拽工作室只是上层编排视图，永不侵入唯一主力调度内核。',
      'en-US': 'Keeps the visual studio strictly pluggable above the core execution engine.'
    }
  }
];

export const RUNTIME_ENGINES_INVENTORY: RuntimeEngineItem[] = [
  {
    id: 'engine-scheduler',
    className: 'WorkflowScheduler',
    packageName: 'dev.workbench.orchestration',
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/WorkflowScheduler.java',
    role: { 'zh-CN': '唯一主力并发 DAG 调度器', 'en-US': 'Sole Parallel DAG Scheduler' },
    summary: {
      'zh-CN': '写集互斥前提下并发认领节点、执行预设断点挂起与检查点恢复。',
      'en-US':
        'Claims disjoint-write nodes concurrently with breakpoint pausing and checkpoint recovery.'
    },
    linkedTopicId: 'parallel-dag',
    linkedNodeId: 'claim'
  },
  {
    id: 'engine-reflection',
    className: 'ReflectionCoordinator',
    packageName: 'dev.workbench.orchestration',
    sourcePath: 'backend/src/main/java/dev/workbench/orchestration/ReflectionCoordinator.java',
    role: { 'zh-CN': '有界反思环控制器', 'en-US': 'Bounded Reflection Controller' },
    summary: {
      'zh-CN': '解析独立审查缺陷清单并打回直接上游返工，达 maxRevisions 强制转人工。',
      'en-US':
        'Routes critic defects upstream for bounded revision and escalates to humans at maxRevisions.'
    },
    linkedTopicId: 'reflection-loop',
    linkedNodeId: 'coordinator'
  },
  {
    id: 'engine-executor',
    className: 'AgentScopeExecutor',
    packageName: 'dev.workbench.infrastructure.agentscope',
    sourcePath:
      'backend/src/main/java/dev/workbench/infrastructure/agentscope/AgentScopeExecutor.java',
    role: { 'zh-CN': '单节点混合装配与推理执行器', 'en-US': 'Node Hybrid Assembly Executor' },
    summary: {
      'zh-CN':
        '消费启动冻结模型与同源 EffectiveToolGrant，在单一 Toolkit 混合装配内置、私有与 MCP 工具。',
      'en-US':
        'Consumes frozen models and EffectiveToolGrants to assemble built-in, private, and MCP tools in one Toolkit.'
    },
    linkedTopicId: 'agent-assembly',
    linkedNodeId: 'instance'
  },
  {
    id: 'engine-controlled-model',
    className: 'ControlledModel',
    packageName: 'dev.workbench.infrastructure.agentscope',
    sourcePath:
      'backend/src/main/java/dev/workbench/infrastructure/agentscope/ControlledModel.java',
    role: { 'zh-CN': '受控模型包装与首调归因钩子', 'en-US': 'Controlled Model Wrapper' },
    summary: {
      'zh-CN': '调用前串联四级压缩与首调归因绑定，采集流式增量、推理链与 Token 用量。',
      'en-US':
        'Runs 4-tier compaction and first-call attribution before invoking LLMs while streaming deltas and reasoning.'
    },
    linkedTopicId: 'model-byok',
    linkedNodeId: 'controlled'
  },
  {
    id: 'engine-compactor',
    className: 'MultiTierContextCompactor',
    packageName: 'dev.workbench.control',
    sourcePath: 'backend/src/main/java/dev/workbench/control/MultiTierContextCompactor.java',
    role: { 'zh-CN': 'L0–L3 四级上下文压缩引擎', 'en-US': 'L0–L3 Context Compactor' },
    summary: {
      'zh-CN':
        '按窗口压力逐级执行清理、产物卸载（L1）、查询感知摘录（L2）与工具成对保护摘要（L3）。',
      'en-US':
        'Applies tiered pruning, artifact offloading (L1), query-aware extraction (L2), and tool-pair safe summarization (L3).'
    },
    linkedTopicId: 'context-compaction',
    linkedNodeId: 'l2'
  },
  {
    id: 'engine-context-guard',
    className: 'ContextHardGuard',
    packageName: 'dev.workbench.control',
    sourcePath: 'backend/src/main/java/dev/workbench/control/ContextHardGuard.java',
    role: { 'zh-CN': '上下文硬上限守卫', 'en-US': 'Context Hard Ceiling Guard' },
    summary: {
      'zh-CN': '对压缩后仍超模型硬上限的请求执行确定性兜底裁剪或熔断，防止请求直接爆窗。',
      'en-US':
        'Enforces deterministic hard ceiling checks so requests never overflow model context windows.'
    },
    linkedTopicId: 'context-compaction',
    linkedNodeId: 'l3'
  },
  {
    id: 'engine-rag',
    className: 'KnowledgeRagService',
    packageName: 'dev.workbench.memory.knowledge',
    sourcePath: 'backend/src/main/java/dev/workbench/memory/knowledge/KnowledgeRagService.java',
    role: { 'zh-CN': 'Hybrid RAG 混合检索引擎', 'en-US': 'Hybrid RAG Retrieval Engine' },
    summary: {
      'zh-CN': '融合 BM25 词法召回 + 语义向量召回 + RRF 倒数排名融合，输出可透视证据卡片。',
      'en-US':
        'Combines BM25 lexical recall, semantic vectors, and Reciprocal Rank Fusion with X-Ray evidence.'
    },
    linkedTopicId: 'layered-memory',
    linkedNodeId: 'scoring'
  },
  {
    id: 'engine-cost',
    className: 'CostService',
    packageName: 'dev.workbench.task',
    sourcePath: 'backend/src/main/java/dev/workbench/task/CostService.java',
    role: { 'zh-CN': '行锁费用预留与定价账本', 'en-US': 'Row-Locked Cost Ledger' },
    summary: {
      'zh-CN': '在并发分支下用数据库行锁预留并结算真实 Token 费用，超预算立即熔断。',
      'en-US':
        'Serializes concurrent model spend via row-locked reservations and hard budget stops.'
    },
    linkedTopicId: 'model-byok',
    linkedNodeId: 'ledger'
  },
  {
    id: 'engine-stream',
    className: 'RunStreamBroker',
    packageName: 'dev.workbench.observability',
    sourcePath: 'backend/src/main/java/dev/workbench/observability/RunStreamBroker.java',
    role: { 'zh-CN': 'SSE 实时流式推送中心', 'en-US': 'SSE Real-Time Stream Broker' },
    summary: {
      'zh-CN': '向工作台实时广播节点状态、思考链、审批中断与增量 Token，断线自动降级轮询。',
      'en-US':
        'Streams live node updates, reasoning deltas, and approval interrupts with polling fallback.'
    },
    linkedTopicId: 'sse-streaming',
    linkedNodeId: 'broker'
  }
];

export const MIGRATION_MILESTONES: MigrationMilestoneItem[] = [
  {
    id: 'mig-core',
    h2Range: 'H2 V1–V6',
    pgRange: 'PG V1 基线',
    frozen: true,
    title: { 'zh-CN': '玻璃盒核心基线与双语支持', 'en-US': 'Core Glass-Box Baseline & i18n' },
    keyTables: [
      'tasks',
      'runs',
      'workflow_plans',
      'plan_nodes',
      'workflow_attempts',
      'workflow_handoffs',
      'model_call_payloads'
    ],
    governanceHighlights: {
      'zh-CN': '确立 workflow_plan_scope_v3、max_attempts BETWEEN 1 AND 2 及节点预算 CHECK 约束。',
      'en-US':
        'Establishes workflow_plan_scope_v3, max_attempts BETWEEN 1 AND 2, and node budget CHECKs.'
    }
  },
  {
    id: 'mig-hitl-mcp',
    h2Range: 'H2 V7–V10',
    pgRange: 'PG V1 基线',
    frozen: true,
    title: {
      'zh-CN': '真并行反思、Gate 5.5 审批、三层记忆与 MCP 注册表',
      'en-US': 'Parallel/Reflection, Gate 5.5, Memory & MCP'
    },
    keyTables: [
      'plan_revision_edges',
      'tool_approval_requests',
      'memory_records',
      'user_mcp_servers',
      'user_mcp_tools'
    ],
    governanceHighlights: {
      'zh-CN': '工具级动态审批单与外部 MCP 风险分级注册表正式落库。',
      'en-US':
        'Adds dynamic tool approval interrupts and risk-classified MCP server/tool registries.'
    }
  },
  {
    id: 'mig-eval-rag',
    h2Range: 'H2 V11–V18',
    pgRange: 'PG V2–V8',
    frozen: true,
    title: {
      'zh-CN': '评测实验室、Hybrid RAG/pgvector、分叉、外部 Trace 与迭代轮次',
      'en-US': 'Eval Lab, Hybrid RAG, Forks, OTel & Iterations'
    },
    keyTables: [
      'eval_lab_runs',
      'knowledge_chunks',
      'run_forks',
      'external_trace_runs',
      'run_iterations'
    ],
    governanceHighlights: {
      'zh-CN': 'H2 V1–V18 与 PG V1–V8 永久冻结（98 张历史表），严禁原地改写。',
      'en-US': 'H2 V1–V18 and PG V1–V8 (98 historical tables) are permanently frozen against edits.'
    }
  },
  {
    id: 'mig-v7-1',
    h2Range: 'H2 V19',
    pgRange: 'PG V9',
    frozen: false,
    title: {
      'zh-CN': 'V7-1 · 私有 Agent v2、凭据版本撤销与审批双摘要',
      'en-US': 'V7-1 · Private Agent v2, Secret Rotation & Dual Digests'
    },
    keyTables: ['private_tool_secret_versions', 'tool_approval_requests', 'private_agent_versions'],
    governanceHighlights: {
      'zh-CN': '新增 spec_protocol、revoked_at 与 tool_spec_sha256 / final_args_sha256 双摘要列。',
      'en-US':
        'Adds spec_protocol, secret revoked_at, and tool_spec_sha256 / final_args_sha256 columns.'
    }
  },
  {
    id: 'mig-v7-2',
    h2Range: 'H2 V20',
    pgRange: 'PG V10',
    frozen: false,
    title: {
      'zh-CN': 'V7-2 · 工作流蓝图复合外键与启动幂等',
      'en-US': 'V7-2 · Workflow Blueprints & Launch Idempotency'
    },
    keyTables: [
      'workflow_blueprints',
      'workflow_blueprint_versions',
      'workflow_blueprint_nodes',
      'workflow_blueprint_edges',
      'workflow_blueprint_revision_edges',
      'plan_edge_contracts',
      'workflow_blueprint_launches'
    ],
    governanceHighlights: {
      'zh-CN': '蓝图子表全部加复合外键与 UNIQUE(owner_scope_key, client_request_id) 并发幂等索引。',
      'en-US':
        'Enforces composite foreign keys on blueprint tables and unique per-owner launch idempotency.'
    }
  },
  {
    id: 'mig-v7-3',
    h2Range: 'H2 V21',
    pgRange: 'PG V11',
    frozen: false,
    title: {
      'zh-CN': 'V7-3 · 逐边上下文归因与逐调用载荷清理凭证（共 108 表）',
      'en-US': 'V7-3 · Per-Edge Attribution & Purge Proofs (108 Tables)'
    },
    keyTables: ['workflow_handoff_context_attributions', 'model_call_payload_purges'],
    governanceHighlights: {
      'zh-CN':
        '归因状态 CHECK 约束四态，清理凭证表独立留证，经 SchemaSegmentUpgradeTest 双库逐段验证。',
      'en-US':
        'CHECK-constrained 4-state attributions and independent purge proof rows verified across H2 & PG.'
    }
  }
];
