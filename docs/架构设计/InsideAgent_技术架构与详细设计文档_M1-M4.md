# InsideAgent · 技术架构与详细设计文档（HLD / LLD · M1–M4 分期实施方案）

> **文档版本**：v1.4.1（在 v1.4 基础上补充 M4 §5.3 离线 0-Key 可复现标本诚实口径：无外部付费模型调用时账单 A 保持 `UNREPORTED` 不伪造，同步收录真实账单 B 本地前缀诊断与只读 Subagent 账本）  
> **制定日期**：2026-12-08  
> **上游权威基线与配套调研**：
> - 现状实码调研报告：[InsideAgent 现状代码基线与缺口调研报告 v1.3](./InsideAgent_现状代码基线与缺口调研报告.md)（`AuthenticationFilter` / `OwnershipService` RBAC 实测、8 处后端模型/费用入口、`ModelKind`/`CostService` 双校验、真实门序/审批异步边界与 14 项缺口总矩阵）
> - 产品需求母本：[InsideAgent 全透明工作台与 Harness 平台 PRD v1.2](../产品文档/InsideAgent_全透明工作台与Harness平台_PRD.md)（严格对齐 §8 与 §9.1 分期）
> - 交互与视觉规范：[InsideAgent 交互与视觉设计文档 v1.3](../产品文档/InsideAgent_交互与视觉设计文档.md)
> - Figma 审校索引：[InsideAgent Figma 设计审校与交付记录 v2.3](../产品文档/InsideAgent_Figma设计审校与交付记录.md)
> - 前端既有守卫基线：[frontend/DESIGN.md](../../frontend/DESIGN.md)（本文 §1.3 定义面向 InsideAgent 的演进覆盖矩阵）
> **真实代码工程基线**：
> - **后端**：Java 21 + Spring Boot 3.5.7 + AgentScope 2.0.4 + ArchUnit 1.4.1 + 40 个业务 `@RestController` + Flyway 双库迁移（H2 21 份最新 `V21` / PostgreSQL 11 份最新 `V11`），既有 264 个测试文件 / 1,164 用例全绿。
> - **前端**：React 19.1 + Vite 6.3 + MUI 9.5 (CSS Variables) + TanStack Query 5 + React Flow 13 + CodeMirror 6 + ECharts 6 + `cmdk` + `motion` + `sonner`，11 条懒加载 `HashRouter` 路由，既有 109 测试文件 / 801 用例 / 2,527 对 1:1 中英词条 / 0 硬编码十六进制色守卫全绿。

---

## 零、架构宪章与工程左移硬不变量（全阶段强制约束）

本章节是 **M1–M4 每一阶段开发与独立静态复审的否决级红线**，必须在写第一行代码前锁定：

### 0.1 后端架构与安全硬红线（自动化由 `ArchitectureGuardTest` 强制执行）

1. **8 条 ArchUnit 分层铁律**（见 [ArchitectureGuardTest.java](../../backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java)）：
   - `dev.workbench.*` 顶层业务包构成严格 DAG（**0 循环依赖**；特别注意 `evaluation` 已依赖 `bug`，故 `bug` 禁止反向依赖 `evaluation`）；
   - `dev.workbench.domain..` 保持纯粹领域模型，禁止依赖持久化、基础设施、编排、Web 与 JPA；
   - `dev.workbench.framework..` 仅存放无状态引擎契约与值对象，禁止依赖业务包、`org.springframework.web..` 与 `io.agentscope..`；
   - `io.agentscope..` SDK **仅允许** 出现在 `dev.workbench.infrastructure..`、`dev.workbench.persistence.agentscope..`、`dev.workbench.app..`；
   - `@RestController` 禁止直接依赖 JPA Repository 或 Entity（严格 `Controller -> Service -> Repository` 单向分层）；
   - 主代码 **严禁使用 `@Lob`**，大正文走受控列或受控 Artifact 文件；
   - 出站 `HttpClient` / `OkHttpClient` 只能在 `dev.workbench.framework.outbound..` 创建，所有外部请求经过 `OutboundUrlGuard`；
   - `in-degree(dev.workbench.studio) == 0`。
2. **双库 Flyway 迁移严格同步**：本仓同时维护 H2（`backend/src/main/resources/db/migration/`，当前最新 `V21`）与 PostgreSQL（`backend/src/main/resources/db/migration-pg/`，当前最新 `V11`），且 `spring.jpa.hibernate.ddl-auto=none`。**M1 与 M2 保持 0 DDL；M3 同步提交 H2 `V22` / PG `V12`（1 列布尔授权开关）；M4 同步提交 H2 `V23` / PG `V13`（KV Cache 与只读 Subagent 账本）**，全部新增列均可空或带安全默认值以 100% 兼容历史数据。
3. **零宿主机 RCE 与零明文密钥**：声明式安全 Hook 严禁执行 Shell/脚本/SpEL；所有 API Key / MCP 凭据仅以 `SecretCipher`（AES-256-GCM）落库、接口返回只含掩码；日志与快照统一经 `SensitiveDataMasker` 脱敏。
4. **Java 时间与集合纪律**：新增后端代码统一使用 `java.time.Instant` / `LocalDateTime`（或既有 `WorkbenchTime.now()` UTC 契约），禁止 `java.util.Date` / `Calendar`；禁止 `@SneakyThrows`；集合返回严禁 `null`。

### 0.2 前端守卫与安全硬红线（自动化由 `frontendGuardrails.test.js` 强制执行）

1. **零硬编码色与零静态近白 `rgba`**：[frontendGuardrails.test.js](../../frontend/user-workbench/src/test/frontendGuardrails.test.js)（L58）锁死硬编码色基线 `0`，并禁止 `src/theme/**` 之外出现 RGB 三通道均 `>= 224` 的静态 `rgba(...)`。InsideAgent 全部液态玻璃表面、高光描边、光晕与阴影变量 **只能** 定义在 `src/theme/palettes.ts` 与 `src/theme/workbenchTheme.ts` 中，业务组件一律消费 `var(--ia-*)` / `var(--wb-*)`。
2. **薄封装与不可信内容零 XSS**：100% 遵守 `src/components/` 10 个薄封装边界；全仓 `0` `dangerouslySetInnerHTML`、`0` `rehype-raw`、`0` 外网 CDN；URL 解析前剥离控制字符并仅放行显式协议白名单（`http:`/`https:`/`mailto:`/`#/`）；Markdown 远程图片与 `data:` 图片默认阻断；图表禁用 HTML 字符串 Tooltip。
3. **Vite 分包闭合红线**：[vite.config.js](../../frontend/user-workbench/vite.config.js) 已拆分 7 个 `manualChunks`，**首屏 `/`（`HomePage` + 全局壳层）的静态依赖闭包必须保持 0 引用 `editor`、`charts`、`markdown` chunk**。
4. **中英 i18n 1:1 零漂移**：同步维护 `zh-CN.json` 与 `en-US.json` 严格 1:1 键集（当前 2,527 对），遵守英文短标硬限（灵动岛拨片 `<= 10` 字符、显微镜原语 `P1 Gates / P2 Context / P3 Cache / P4 Mem/ACL / P5 Handoff / P6 Track`、390px 底栏 `Home / Runs / Repo / Build / Lab`）。

### 0.3 异步生命周期、数据保真与反 Mock 真实集成不变量

1. **单调代际号 `epoch` 防竞态**：凡涉及异步加载、对象切换、弹窗重开或保存提交的链路（`InlineModelConnectPopover`、`TaskIdeaDialog`、`PlanCandidateDialog`、`ApprovalFloatingSheet`、`WorkspaceFileEditor`、`AgentsPage`、`RunDetailPage`），必须使用单调递增 `epoch`（配合 `AbortController`）隔离迟到响应，覆盖正文、错误条、焦点与导航副作用；卸载与切换时同步清定时器与加载态。
2. **存量保留不可静默破坏**：11 条既有 `HashRouter` 路由与 `/workspace -> /`、`* -> NotFound`、历史 `MOCK` 运行/候选/评测只读回看能力、10 个薄封装组件对外签名与既有 `AuthGate` / `TopBar` 双区计数机制均严禁破坏。
3. **反 Mock 真实集成测试 DoD**：每个阶段核心新封装与关键交互流必须至少包含 1 条**不 Mock 被测组件本体**的真实渲染集成测试，显式覆盖负向路径与竞态路径。

---

## 一、总体系统架构与技术底座演进（HLD）

### 1.1 系统分层与核心数据流总图

```mermaid
flowchart TB
  subgraph FE["前端工作台 · React 19 + Vite 6 + MUI 9 CSS Variables"]
    Shell["全局液态玻璃壳\n5 图标悬浮 Dock >=760px / 5 标签底栏 <760px\n极轻顶栏(移除冗余模型胶囊) + ⌘K 多层焦点栈"]
    Guard["AuthGate + RequireAdmin\n会话身份闸门 · 换号 cancelQueries+removeQueries"]
    Depth["四层光学景深引擎\n表层交付/发起 -> 空间画布 -> 右侧浮空检视片 -> 同平面 6 原语显微镜"]
    Adapters["前端投影适配层\ngatewayCheckProjection (实码语义不嫁接 + 01-08/H1)\ncompactionProjection (L1阶段 vs L1+L2累计)\nevalAttributionGuard (多变量未分离护栏)"]
    Wrappers["既有安全薄封装层\nCM6 / MarkdownView / ReasoningCollapsible / ECharts / cmdk / Motion / VirtualList"]
  end

  subgraph BE["后端内核 · Java 21 + Spring Boot 3.5.7 + AgentScope 2.0.4"]
    Filter["AuthenticationFilter + SecurityConfiguration\nADMIN_ONLY 前缀(含 /api/eval-lab) + 精确 (GET,/api/evaluations/bug-evidence) 例外"]
    API["REST & SSE 控制器层（严格零 JPA 依赖）\nAuth / ModelConnections / Samples / Tasks / Runs / ExecutionView\nToolApprovals(同步预检) / ContextArtifacts / Workspaces / Knowledge / Studio / Monitoring / EvalLab"]
    Policy["统一服务端策略与出站守卫\nModelPolicyService (覆盖全部 8 处模型/费用入口)\nModelConnectionService.resolveAndValidateEndpoint (5 路径防旧密文泄露)\nOutboundUrlGuard"]
    Engine["Harness 执行内核\nToolGateway (前置守卫 + 01-02 -> H1槽位 -> 03-08 + 改参最终复验)\nMultiTierContextCompactor (afterL1/afterL2)\nKnowledgeRagService (allowEmbedding 显式授权闸门)\nControlledModel (KV Cache 双账单) + ReadOnlySubagent(depth=1) + JIT Skills"]
    Store["双库持久化与可追溯标本\nH2 (V1..V21 -> M3 V22 -> M4 V23) / PG (V1..V11 -> M3 V12 -> M4 V13)\nRecordedSampleCatalog (带 provenance 元数据的只读 JSON)"]
  end

  Shell --> Guard --> Depth --> Adapters --> Wrappers
  FE <-->|"REST JSON + SSE (Same-Origin Cookie + CSRF)"| Filter
  Filter --> API --> Policy & Engine --> Store
```

### 1.2 双主题液态玻璃令牌桥接架构（`--ia-*` ↔ `--wb-*`）

1. **单一色彩真理源留在 [palettes.ts](../../frontend/user-workbench/src/theme/palettes.ts)**：
   - 在 `WorkbenchTokens` 中增量定义 InsideAgent 液态玻璃语义字段（Porcelain Light `#F4F5F8`/`#FFFFFF`/`rgba(255,255,255,0.72)` 与 Obsidian Dark `#090B10`/`#131722`/`rgba(18,22,31,0.72)`，以及 `surfaceGlassSolid`、`ctaBg`/`ctaFg`、`accentMain`/`accentSoft`、`glassBorder`/`glassHighlight`/`glassBlurSm`/`glassBlurLg`）；
   - `tokenDeclarations(mode)` 同时输出 `--wb-*` 与 `--ia-*` 两组 CSS 变量，实现旧页面零破坏换肤、新组件直接消费 `var(--ia-*)`；
   - 在 [workbenchTheme.ts](../../frontend/user-workbench/src/theme/workbenchTheme.ts) 的 `MuiCssBaseline` 中声明 `@media (prefers-reduced-transparency: reduce)` 自动将 `--ia-surface-glass` 降级为不透明 `var(--ia-surface-glass-solid)` 且 `backdrop-filter: none`；高频 SSE 流式正文区恒定 `backdrop-filter: none`；
   - 同步更新 [palettes.contrast.test.ts](../../frontend/user-workbench/src/theme/palettes.contrast.test.ts) 锁定全对 WCAG AA 对比度断言（正文 `>= 4.5:1`，图标/边框 `>= 3:1`）。

### 1.3 与 V9 `frontend/DESIGN.md` 的正式演进覆盖清单

| 条款 | V9 旧基线（被覆盖） | InsideAgent 封板新基线（M1 生效） | 工程与安全红线状态 |
|---|---|---|---|
| 视觉材质（`§2.2`） | 禁止玻璃拟态模糊 | 允许克制 Apple Liquid Glass（仅限悬浮 Dock、灵动岛、右侧浮空检视片、轻浮层，统一经 `var(--ia-surface-glass)` + `prefers-reduced-transparency` 降级；严禁霓虹渐变与高频文本区模糊） | `frontendGuardrails.test.js:58` 静态浅底 `rgba(>=224)` 守卫 100% 保留 |
| 圆角几何（`§2.1`） | 禁止全局 `9999` 胶囊 | 同心圆角层级：岛 `22px`、卡片 `16px`、晶片 `12px`、输入/次按钮 `10px`、仅筛选胶囊与 Dock 端点 `9999px` | `tabular-nums` 与 `lucide-react` 保留 |
| 信息披露（`§1`） | 3 级抽屉（L1/L2/L3） | 4 层光学景深剥离（交付表层 → 空间画布 → 右侧浮空检视片 → 同平面 6 原语显微镜），`>=760px` 检视片永不掉底，移动断点统一 `<760px` | 零 XSS/零 CDN/薄封装/i18n 1:1 100% 强制保留 |

### 1.4 全局 7 对象标识链（对齐 PRD PD-04）

| 对象标识 | URL 查询键 | 权威后端来源 | 典型往返闭环 |
|---|---|---|---|
| `runId` | `/runs/:runId` | `runs.id`（或 `sample_*` 只读标本 ID） | 收件箱 `R1` ↔ 运行舞台 `R2`–`R6` ↔ 解剖 `L1` |
| `nodeId` | `?nodeId=` | `plan_nodes.id` / `NodeView.id` | 空间晶片 `R3` ↔ 检视片 ↔ 显微镜 `M1`–`M4` |
| `attemptNo` | `?attempt=` | `workflow_attempts.attempt_no` | 重试/反思轮次定位 |
| `callId` | `?callId=` | `tool_call_traces` / `model_invocations.id` | `R4`/`L2` 异常诊断 → `M1` (`P1`) 门禁对照 |
| `handoffId` | `?handoffId=` | `workflow_handoffs.id` | `R3` 交接胶囊 / `R6` 泳道 05 → `M4` (`P5`) 5 格解剖 |
| `artifactSha256` | `?artifactRef=` / `?artifactSha=` | `context_artifacts` / `RunDeliveryFile.sha256` | `M2`/`M4` 文件柜胶囊 → 鉴权原文抽屉 → `Esc` 原位归还 |
| `memoryId@v` | `?memoryRef=` | `memory_records.id` + `version` | `M3` 冻结记忆 → `W2` 版本演化史 → 后退无损回 `M3` |

---

## 二、M1 详细设计：门面与模型收口（双主题液态玻璃壳、RBAC 闭环、统一 BYOK/Ollama 策略与可追溯标本）

> **对齐 PRD §8 & §9.1（M1 · 0 DDL）**：完成双主题液态玻璃底座、5 图标悬浮 Dock、去冗余顶栏、RBAC 精准闭环、全量 8 处后端入口的模型与费用策略统一、Ollama 5 路径防泄露校验、可追溯 0-Key 只读标本以及首页 `H1`–`H5` / 运行主轴 `R1`–`R3` 骨架。

### 2.1 后端详细设计（M1）

#### 2.1.1 RBAC 过滤器与 `bug-evidence` 精确例外契约（关闭 B1）

基于已核验的 [AuthenticationFilter.java](../../backend/src/main/java/dev/workbench/auth/AuthenticationFilter.java)（L27–L39, L78）与 ArchUnit 依赖方向（[BugEvidenceAssessmentService.java](../../backend/src/main/java/dev/workbench/evaluation/BugEvidenceAssessmentService.java) L3 依赖 `dev.workbench.bug.BugService`，因此不把该端点迁入 `BugController` 以避免 `bug <-> evaluation` 循环依赖）：

1. **管理员前缀清单补齐 `/api/eval-lab`**：在 `AuthenticationFilter.ADMIN_ONLY` 中新增 `"/api/eval-lab"`，使其与既有的 `/api/audit`、`/api/monitoring`、`/api/system`、`/api/evaluations`、`/api/cost/`、`/api/admin/`、`/api/external-actions`、`/api/rag-embedding`、`/api/evaluation-datasets` 保持一致（未初始化单机模式 `!auth.initialized()` 继续放行，兼容 `WorkbenchIntegrationTest`；`AuthenticatedEndToEndWorkflowAndEvalTest` 已使用 `admin` 会话）。
2. **精确到 HTTP 方法与完整路径的已认证例外**：
   - 在 `AuthenticationFilter.java` 定义白名单常量 `AUTHENTICATED_USER_EXCEPTIONS`，仅包含唯一条目 **`("GET", "/api/evaluations/bug-evidence")`**；
   - 判定位于 L60–L69 **会话登录校验通过之后**、L78 `ADMIN_ONLY` 拦截之前：仅当 `request.getMethod().equals("GET") && "/api/evaluations/bug-evidence".equals(path)`（精确相等，不含子路径或尾部斜杠绕过）时跳过 `ADMIN_ONLY` 检查，放行至 Controller；
   - 在 [EvaluationController.java](../../backend/src/main/java/dev/workbench/evaluation/EvaluationController.java)（L82 `assessBugEvidence(@RequestParam String runId)`）注入 [OwnershipService.java](../../backend/src/main/java/dev/workbench/ownership/OwnershipService.java) 并调用 **`ownership.requireRun(runId)`**，**严格沿用全站既有 `OwnershipService` + [ApiExceptionHandler.java](../../backend/src/main/java/dev/workbench/app/ApiExceptionHandler.java)（L14–33）异常映射语义**：运行记录不存在抛 `EmptyResultDataAccessException` 返回 **`404 Not Found`**；运行记录存在但归属他人时 `requireRun -> requireTask` 抛 `AccessDeniedException` 返回 **`403 Forbidden`**。
3. **B1 强制验收矩阵（`auth.initialized() == true`，与 `OwnershipService` / `ApiExceptionHandler` 原生语义 100% 一致）**：

| 场景 | 请求身份 | 目标方法与路径 | 预期响应 | 判定来源 |
|---|---|---|---|---|
| ① 本人可读 | 普通 `USER`（Alice） | `GET /api/evaluations/bug-evidence?runId={aliceRunId}` | **`200 OK`** | 过滤器精确例外放行 + `ownership.requireRun` 通过 |
| ② 他人已存在运行被拒 / 不存在运行 | 普通 `USER`（Alice） | `GET /api/evaluations/bug-evidence?runId={bobRunId}` / `runId={nonexistent}` | 他人已存在 **`403 Forbidden`**；不存在 **`404 Not Found`** | `ownership.requireRun -> requireTask` 抛 `AccessDeniedException` (403) / `EmptyResultDataAccessException` (404) |
| ③ 匿名被拒 | 未登录会话 | `GET /api/evaluations/bug-evidence?runId={any}` | **`401 AUTH_REQUIRED`** | `AuthenticationFilter` L66 会话检查先于例外执行 |
| ④ 越权管理被拒 | 普通 `USER`（Alice） | `/api/monitoring/**`、`/api/system/**`、`/api/eval-lab/**`、`GET /api/evaluations`、`GET /api/evaluations/{id}`、`POST /api/evaluations/bug-evidence`、`/api/evaluations/bug-evidence/extra` | **`403 ACCESS_DENIED`** | `AuthenticationFilter` L78 `ADMIN_ONLY` 前缀拦截 |

#### 2.1.2 全量 8 处服务端入口统一模型与费用策略（关闭 B2）

新增统一策略组件 **`ModelPolicyService`**（位于 `dev.workbench.modelconnection` 包，与既有包依赖方向一致，0 循环依赖），由开关 `workbench.model.allow-mock-runs`（`application.properties` 默认 `false`）与 `workbench.model.allow-host-legacy-key`（默认 `false`）驱动，**全量覆盖 8 处服务端入口，杜绝策略分叉**：

| 服务端入口 | 源码文件 | 显式连接与所有权规则 | `MOCK` / `DEEPSEEK` 处置（生产默认关） | 节点级 `FIXED` 覆写与费用预算（`maxCostMicros`）规则 |
|---|---|---|---|---|
| **1. 直接创建运行** | [RunCreationService.java](../../backend/src/main/java/dev/workbench/orchestration/RunCreationService.java) | 必须显式传 `modelMode=USER` + `modelConnectionId` 并通过 `requireEnabledOwned()`；绝不静默回退 `defaultConnectionId()` 或 `MOCK`；连接停用/不存在即 400/404 停在当前步 | `MOCK` → `400 MODEL_CONNECTION_REQUIRED`；`DEEPSEEK` → `400 HOST_LEGACY_KEY_DISABLED` | 放开 L131 禁令：走统一 BYOK 参考单价预算校验（见下方四态表） |
| **2. 候选确认物化运行** | [PlanCandidateConfirmationService.java](../../backend/src/main/java/dev/workbench/planning/PlanCandidateConfirmationService.java)（L83–106, L165）& [PlanCandidateController.java](../../backend/src/main/java/dev/workbench/planning/PlanCandidateController.java)（L68–89，真实路由 `POST /api/plan-candidates/{id}/runs`） | **与入口 1 完全一致**：撤销 L84 缺模式取 `"mock"` 与 L89 静默回退 `defaultConnectionId()`；强制显式 `modelConnectionId` + `requireEnabledOwned()`；在 `ConfirmRequest` 新增可选 `Long maxReportedTokens`（非空须 `>= 1`，透传覆盖 `RunLimits.maxReportedTokens()`；为空则沿用 `defaultRunLimits()` 不设 Token 封顶） | 同上；且扫描 `actualModes(validated.nodes(), requestedMode)`：**任一节点 `FIXED` 绑定为 `MOCK` 或 `DEEPSEEK` 即直接拒绝确认并指明节点名** | 撤销 L100 禁令：与入口 1 调用同一按连接绑定的 BYOK 参考单价预算校验；若多节点绑定连接币种不一致返回 `400 INCONSISTENT_BUDGET_CURRENCY` |
| **3. Studio 蓝图启动** | [BlueprintLaunchService.java](../../backend/src/main/java/dev/workbench/studio/BlueprintLaunchService.java)（L457–481） | 任务级与每个节点级 `USER` 连接均须显式提供并通过 `requireEnabledOwned()` | 任务级或任一 `FIXED` 节点命中 `MOCK`/`DEEPSEEK` 即拒绝启动 | 统一接入 `ModelPolicyService` 与参考单价预算校验 |
| **4. 检查点分叉** | [RunForkService.java](../../backend/src/main/java/dev/workbench/planning/RunForkService.java)（L706–733） | 若显式传 `modelConnectionId` 则校验 `requireEnabledOwned()`；若未覆写且源任务为 `USER`，必须重新校验 `requireEnabledOwned(source.modelConnectionId())`（源连接失效即报错，不静默切 `defaultConnectionId()`） | 源运行为历史 `MOCK`/`DEEPSEEK` 且分叉未显式覆写为有效 `USER` 连接时，直接返回 `400 MODEL_CONNECTION_REQUIRED`（不阻断历史回看，仅阻断继续假跑） | 继承/覆写预算遵守同一参考单价规则 |
| **5. 运行迭代调改** | [RunIterationService.java](../../backend/src/main/java/dev/workbench/orchestration/RunIterationService.java)（L256–279） | 同入口 4：禁止回退 `defaultConnectionId()`；源连接或显式覆写连接必须 `requireEnabledOwned()` | 源运行为历史 `MOCK`/`DEEPSEEK` 且未显式覆写为有效 `USER` 连接时拒绝启动新一轮 | 同上 |
| **6. 一句话想法整理** | [TaskIdeaController.java](../../backend/src/main/java/dev/workbench/planning/TaskIdeaController.java)（L17）& [TaskIdeaService.java](../../backend/src/main/java/dev/workbench/planning/TaskIdeaService.java)（L35, L64–73） | **`DraftMode` 枚举迁移**：在 `{LOCAL, DEEPSEEK}` 基础上新增 **`USER`**；`LOCAL`/空 = 0 外呼离线规则；`USER` 强制要求非空 `modelConnectionId` 且 `requireEnabledOwned()`（绝不回退 `defaultConnectionId()` 或宿主机 Key） | `DEEPSEEK` 在 `allow-host-legacy-key=false` 下直接返回 `400 HOST_LEGACY_KEY_DISABLED` | 整理不创建运行，无运行期预算 |
| **7. 候选计划生成** | [PlanCandidateGenerationService.java](../../backend/src/main/java/dev/workbench/planning/PlanCandidateGenerationService.java)（L136–157） | 仅允许显式 `LOCAL`（离线确定性草案）或 `USER` + 显式 `modelConnectionId`（`requireEnabledOwned()`） | 拒绝 `MOCK` 与 `DEEPSEEK` | 规划阶段无运行期费用预算 |
| **8. 私有 Agent 思路草稿** | [PrivateAgentDraftService.java](../../backend/src/main/java/dev/workbench/privateagent/PrivateAgentDraftService.java)（L65–70） | `LOCAL` 离线规则 0 外呼；`MODEL` 模式新增可选 `modelConnectionId` 参数并校验 `requireEnabledOwned()` | 当 `allow-host-legacy-key=false` 时彻底禁用 L68 的 `requireLegacyKeyAccess()` 宿主机回退 | 草稿不创建运行 |

**BYOK 参考价格费用预算生效点（0 DDL · 按 `"user_connection:" + connectionId` 冻结/取价双校验 + 历史 `"user-connection"` 兼容回退）**：
- 复用既有 [RunCostLimitEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/RunCostLimitEntity.java)（`run_cost_limits`）与 `provider_price_versions` 表，同步更新 [CostService.java](../../backend/src/main/java/dev/workbench/task/CostService.java) 的**冻结校验（L148–L155 `bindLimit`）**与**运行期取价校验（L316–L339 `boundPrice`）**，并对齐 [ModelKind.java](../../backend/src/main/java/dev/workbench/domain/ModelKind.java)（L8，`ModelKind.USER_CONNECTION.code()` 真实值为 **`"user-connection"`**）：
  - **统一键与模型名契约**：在 `BudgetPricing.ModelPrice` 新增可选 `String connectionId`（`ModelKind.USER_CONNECTION` 必填，保留原 3 参构造器向后兼容），定义统一绑定键 `bindingKey()`——`USER_CONNECTION` 且携带 `connectionId` 时返回新复合键 **`"user_connection:" + connectionId`**，其余情况返回 `model.code()`（历史 BYOK 即 **`"user-connection"`**）；
  - **参考价格版本落库与冻结校验（`bindLimit` L148–L155）**：当 `maxCostMicros != null` 时，收集本次运行涉及的全部 `USER` 连接（任务主连接 + 各节点 `FIXED` 覆写连接），校验所有连接均配置有效参考单价（`inputPricePer1m != null && outputPricePer1m != null`）且币种一致（异币种返回 `400 INCONSISTENT_BUDGET_CURRENCY`）。对每个 `connectionId`，以 `provider = "byok"`、**`model = "user_connection:" + connectionId`** 复用或新建不可变 `provider_price_versions` 版本行（当连接单价修改时递增 `version` 形成新版本，不改旧行）；`bindLimit()` 对每条 `binding` 统一校验 **`price.getModel().equals(binding.bindingKey())`** 并以 **`byModel.put(binding.bindingKey(), price.getId())`** 落库 `run_cost_limits.model_price_versions_json`（首个版本同时填入 `price_version_id` 满足非空约束）；
  - **运行期预留与结算取价校验（`boundPrice` L316–L339）**：扩展 `boundPrice(RunCostLimitEntity limit, ModelKind model, String connectionId)`：
    1. **新格式按连接键校验**：当 `model == ModelKind.USER_CONNECTION && connectionId != null` 且 `bindings` 命中 `"user_connection:" + connectionId` 时，读取对应 `priceId` 并严格校验 **`bound.getModel().equals("user_connection:" + connectionId)`**，据此完成该连接的预留与结算；
    2. **历史格式按真实旧键兼容回退**：当 `bindings` 不含新复合键但命中真实历史键 **`"user-connection"`**（或旧账本 `bindings` 为空且 `limit.getPriceVersionId()` 存在）时，读取对应价格版本并校验 **`bound.getModel().equals("user-connection")`**（即 `ModelKind.USER_CONNECTION.code()`）；
    3. 任一路径缺失价格版本或模型键不匹配时，抛 `StopExecution(StopCause.COST_LIMIT, ...)` 拒绝派发；
  - 若任一 `USER` 连接**未配置参考单价**（如本地 Ollama 或未填单价云端 Key）：直接拒绝带 `maxCostMicros` 的请求，返回 **`400 MODEL_REFERENCE_PRICE_REQUIRED`**（提示改用 `maxReportedTokens` Token 上限或在连接中补充参考单价）；
  - 当不传 `maxCostMicros`、仅传 `maxReportedTokens`（直接创建经 `CreateTaskRequest.maxReportedTokens`，候选确认经新增的 `ConfirmRequest.maxReportedTokens`）时，无论连接有无参考单价，Token 硬停护栏均正常生效。

**B2 对照与计价兼容验收矩阵（直接创建 `POST /api/tasks` vs 候选确认 `POST /api/plan-candidates/{id}/runs`）**：

| 对照场景 | 直接创建（`POST /api/tasks`）预期 | 候选确认（`POST /api/plan-candidates/{id}/runs`）预期 |
|---|---|---|
| ① 缺连接 / `MOCK`（默认 `allow-mock-runs=false`） | `400 MODEL_CONNECTION_REQUIRED` | `400 MODEL_CONNECTION_REQUIRED`（含节点 `FIXED=MOCK`） |
| ② 旧宿主 `DEEPSEEK`（默认 `allow-host-legacy-key=false`） | `400 HOST_LEGACY_KEY_DISABLED` | `400 HOST_LEGACY_KEY_DISABLED`（含节点 `FIXED=DEEPSEEK`） |
| ③ BYOK 已配参考单价 + 传 `maxCostMicros`（含同币种不同单价多连接） | `200`，以 `model = "user_connection:" + connectionId` 落库价格版本并完成冻结、预留与结算 | `200`，两个同币种、不同单价的 BYOK 连接分别按 `"user_connection:" + connectionId` 完成冻结、预留与结算（互不覆盖；异币种 `400 INCONSISTENT_BUDGET_CURRENCY`） |
| ④ BYOK 未配参考单价 + 传 `maxCostMicros` / 仅传 `maxReportedTokens` | 传费用返回 `400 MODEL_REFERENCE_PRICE_REQUIRED`；仅传 `maxReportedTokens` `200` 生效 | 传费用返回 `400 MODEL_REFERENCE_PRICE_REQUIRED`；经 `ConfirmRequest.maxReportedTokens` 传 Token 上限 `200` 生效 |
| ⑤ 历史旧账本兼容读取 | 旧格式 `run_cost_limits`（含真实历史键 `"user-connection"` 或仅含 `price_version_id`）按 `"user-connection"` 正常通过 `boundPrice` 校验与结算 | 同左，历史已确认运行与恢复子运行按真实历史键 `"user-connection"` 兼容读取不报错 |

#### 2.1.3 Ollama 与模型连接 5 入口统一目标/凭据校验（关闭 B5 前半）

1. **[ModelProviderType.java](../../backend/src/main/java/dev/workbench/modelconnection/ModelProviderType.java)**：
   - 新增 `OLLAMA("Ollama（本地免费）", "http://127.0.0.1:11434/v1", List.of("qwen2.5-coder:14b", "qwen2.5:7b", "llama3.1:8b"), "https://ollama.com/library")`（及可选 `ANTHROPIC` 兼容网关预设）；
   - 新增 `public boolean requiresApiKey()`：`OLLAMA` 返回 `false`，其余云端服务商一律 `true`。
2. **[ModelConnectionService.java](../../backend/src/main/java/dev/workbench/modelconnection/ModelConnectionService.java)**：
   - `list()` 的 `builtIns` 默认返回 **`List.of()`**（撤除 `"mock"` 与 `"legacy-deepseek"` 下发，`ListView` 签名不变）；
   - **5 条出站/保存路径全部收口至单一权威校验方法 `resolveAndValidateEndpoint(provider, requestedBaseUrl, requestedApiKey, existingRow)`**：
     1. **新建保存（`create`）**；
     2. **编辑更新（`update`）**；
     3. **未保存草稿探测（`testDraft`：含 `connectionId == null` 新建草稿 与 `connectionId != null` 编辑草稿）**；
     4. **已存连接探测（`test(id)`）**；
     5. **运行期解析（`resolveForExecution(id)`）**。
   - **目标与凭据强约束（彻底封堵 L303–L345 换目标外泄旧密钥风险）**：
     - **换目标禁用旧密文**：当 `existingRow != null`（编辑或已存连接草稿探测）且最终归一化 `baseUrl`（scheme/host/port/path）或 `providerType` 与 `existingRow` 不同时，**严禁复用 `cipher.decrypt(existingRow.getEncryptedApiKey())`**！必须由本次请求重新输入有效 `apiKey`，或者在新目标满足「`OLLAMA` + 本机回环」时显式切换为免密占位串 `"ollama"`；
     - **Ollama 免密严格限本机回环**：仅当 `provider == ModelProviderType.OLLAMA` 且最终 `baseUrl` 经 `OutboundUrlGuard` 核验属于本机回环地址时允许 `apiKey` 留空（存储加密占位串 `"ollama"`，掩码显示 `"本地免密 (Ollama)"`）；若 `provider == OLLAMA` 但目标非回环地址，直接拒绝（防止借 `OLLAMA` 枚举绕过公网无 Key 校验）；若 `workbench.outbound.allow-loopback=false`，全部 5 条路径统一返回稳定错误码 `LOOPBACK_DISABLED`；
     - **零隐式探测**：`create()` / `update()` 绝不隐式调用 `runProbe()`，仅 `testDraft` / `test(id)` 在用户显式点击「手动测试连接」时发起单次出站探测。

#### 2.1.4 0-Key 可追溯只读录制标本服务（`dev.workbench.sample`，关闭 B6 后半）

- **架构落位**：新增顶层包 `dev.workbench.sample`（仅依赖 `dev.workbench.domain` 与 Jackson，0 循环依赖、0 JPA 依赖，通过 ArchUnit）。
- **零逆向依赖与可追溯来源硬约束**：
  - 存放于 `backend/src/main/resources/samples/` 的每份只读标本 JSON 必须携带顶层 `provenance` 元数据：`{ "recordedAt": "...", "appGitSha": "...", "captureMode": "REAL_ENGINE_CAPTURE", "enabledCapabilities": [...] }`，由仓内可复现录制测试/导出脚本从**当前已上线真实执行内核**采集脱敏生成；
  - **M1 标本严格不预支 M4 未实现能力**：
    1. `sample_84f_bubble_sort.json`（基于现行多节点并行编排内核真实录制）：包含 4 节点并行 DAG、同一产物 `demo/sort.js`、现有 `ToolGateway` 真实门记录、L0→L1/L2 上下文压缩与文件柜原文引用、冻结记忆、4 层权限漏斗、5 格交接与检查点；**M4 尚未上线的字段（`DECLARATIVE_SECURITY_HOOK`、`vendor_cache_hit_tokens`、`subagent_ledger_entries`）在 M1 标本中显式置为 `null` / `NOT_ENABLED`，前端界面如实展示「未启用 / 未记录」**；
    2. `sample_79b_path_blocked.json`（基于现行 `ToolGateway` `PATH_WHITELIST` 真实拒止录制）：真实记录写越界路径 `.env.secret` 被 `02 PATH_WHITELIST` 拦截且无写盘执行；待 **M4 声明式安全 Hook `H1`、KV Cache 与只读 Subagent 真实交付后**，再于 M4 增量重录并升级标本（加入 `sample_79b_hook_blocked.json` 及 `sample_84f` 的 M4 真实证据）。
- **只读 REST 接口（`RecordedSampleController`）**：`GET /api/samples`、`GET /api/samples/{sampleId}`、`GET /api/samples/{sampleId}/artifacts/{artifactRef}`（携带 `readOnlySample: true` 与 `provenance`，0 写库、0 任务创建、0 模型外呼）。

### 2.2 前端详细设计（M1）

1. **`RequireAdmin` 路由守卫**（`src/features/auth/RequireAdmin.tsx`，接入 [App.jsx](../../frontend/user-workbench/src/App.jsx) 包裹 `/monitoring` 与 `/evaluations`）：`auth === null || !auth.user` 时渲染静默占位不挂载子页；`role !== 'ADMIN'` 立即 `replace` 重定向至 `/architecture`（0 管理员请求）；协同 [AuthGate.jsx](../../frontend/user-workbench/src/features/auth/AuthGate.jsx) 的 `clearBusinessCache()` + `<Fragment key={publishedKey}>` 实现 `ADMIN -> USER` 换号 0 帧残留。
2. **悬浮 5 图标液态玻璃 Dock（`FloatingDock.tsx`）与极轻顶栏瘦身（`TopBar.jsx`）**：
   - `>= 760px`：左侧 `56px` 悬浮玻璃 Dock（5 空间图标 + 底部设置/说明/浅暗切换，取代 240px 实心侧栏）；`<= 759px`：底部 `54px` 5 标签玻璃栏（英文 `Home / Runs / Repo / Build / Lab`）；
   - 删除 `TopBar.jsx` L291–L312 冗余只读模型胶囊；完整保留双区通知铃铛隔离计数。
3. **纯 BYOK/Ollama 首页（`H1`–`H5`）与全仓 5 类行为 `MOCK` 清零**：
   - **`InlineModelConnectPopover.tsx`（`H2`）**：区分 `intent: 'configure' | 'run'`（`configure` 主按钮仅 `仅保存连接` 不触发运行；`run` 并列 `仅保存连接` 与 `保存并运行 ›`）；「手动测试连接」独立显式触发并标注计费/本地免费说明；打开/切 Tab/保存/取消均 0 外呼；`epochRef` 隔离探测异步竞态；
   - **`HomePage.jsx` + `TaskComposer.jsx`（`H1`, `H3`, `H4`）**：冷态展示 2 张 `GET /api/samples` 只读标本卡 + 1 张 `/architecture` 0-Key 卡（删除 `TeachingPlaybooks.jsx` 的 `mock` 任务创建）；热态切为最近 3 条运行行 + 右上标本菜单；工作区写风险常显；`H3` 展开 3 列等高参数卡（规划/执行连接、写集白名单、Token 与参考费用硬停上限，保留草稿且报错自动展开定位）；
   - **`TaskIdeaDialog.jsx` & `PlanCandidateDialog.jsx`（`H5`）**：`TaskIdeaDialog` 重开复位 `LOCAL`（0 外呼），切连接下拉不发请求，仅点击「重新整理」发 `{ mode: 'USER', modelConnectionId }`；`PlanCandidateDialog` 移除隐式 `MOCK` 生成与 `legacyDeepSeek` 分支，保留既有 `openEpochRef`/`draftSeqRef`/`sessionEpoch()` 与历史 `MOCK` 只读展示；
   - **全仓其余 4 类行为同步清零**（详细文件与行号见[调研报告 §3.1](./InsideAgent_现状代码基线与缺口调研报告.md#31-按可观察用户行为归类验收区分文件数量与行为维度)）：同步移除 `RunIterationCard.jsx`、`CheckpointTimeTravelPanel.jsx`、`AgentDraftDialog.jsx`、`ComponentDialog.jsx`、`LaunchDialog.tsx`、`StudioInspector.tsx`、`EvalRunDialog.jsx`、`CostPricePanel.jsx` 中的新建 `mock` 选项或默认占位，完整保留 `labels.js:291`、`RunEvidencePanel.jsx:315-316`、`EvalCaseDetailDrawer.jsx:351,571`、`PlanCandidateDialog.jsx:276,476` 历史只读回看。
4. **运行收件箱与舞台骨架（`R1`–`R3`）**：
   - `RunHistoryPage.jsx`（`R1`）支持状态与只读标本筛选、历史 `MOCK` 标「历史归档 · 只读」；
   - `RunDetailPage.jsx`（`R2`–`R3`）识别 `sample_*` 复用同一套只读视图并屏蔽写操作；按生命周期自动落 `R2`（`COMPLETED`）或 `R3`（运行/暂停/拦截）；单灵动岛 `DynamicIslandHeader.tsx` 承载 `交付 | 空间 | 时间轨` 与唯一场景主动作。

---

## 三、M2 详细设计：玻璃盒封神（浮空检视片、6 原语全览显微镜、8 门结构化证据、Gate 5.5 审批闭环与 7 泳道时间轨）

> **对齐 PRD §8 L392 & §9.1 L416（M2 · 0 DDL）**：交付右侧浮空液态玻璃检视片（`>=760px` 永不掉底）、同平面 6 原语全览显微镜（`M1`–`M4`）、**`GatewayCheck.evidence` 极轻后端增强与新链路门序**、`ContextBreakdown` 分阶段计量、Gate 5.5 同步预检与执行期复验闭环（`R5`）及 7 泳道时间轨（`R6`）。

### 3.1 规范 8 门（`01–08`）+ 独立 `H1` 真实执行序与诚实投影契约（关闭 B3）

#### 3.1.1 严禁语义嫁接：前置系统守卫 vs 规范 8 门 + 独立 `H1` 权威对照表

为彻底消除“旧网关实际已执行 `ARGUMENT_SCHEMA` 却被 UI 报为未执行”或“拿 `BUDGET_AND_LOOP`/`CANCEL_STATE` 冒充写入字节限额/CAS 通过”的矛盾，M2 明确拆分 **前置系统基础守卫** 与 **规范 8 门 + 独立 `H1` 决策流水线**：

1. **前置系统基础守卫（位于 8 门分母之外，在 8 门前执行，独立展示于检视片与 `M1` 顶部元数据条）**：
   - `BUDGET_AND_LOOP`：证明总工具调用次数额度、单工具次数额度与重复调用指纹防循环（**绝不冒充 `04 单次写入字节限额`**）；
   - `CANCEL_STATE`：证明运行未取消/未暂停（**绝不冒充 `05 CAS 乐观锁`**）；
   - 无副作用 JSON 结构预解析：仅做 JSON 语法解析与 `targetPaths` 提取（不执行业务参数规则约束）。
2. **规范 8 门（`01–08`）+ 独立 `H1` 执行顺序重排与历史兼容对照表**（在 [ToolGateway.java](../../backend/src/main/java/dev/workbench/framework/tool/ToolGateway.java) 中将业务参数契约 `validate.run()` / `ARGUMENT_SCHEMA` 正式调整至 `PATH_WHITELIST` 与 `H1` 槽位之后，并扩展 `GlassboxModels.GatewayCheck` 增加可选 `Long durationMs` 与 `Map<String, Object> evidence`，保留原 4 参构造器零破坏历史 JSON 反序列化）：

| 规范门号 | 规范名称 | 新链路实际执行点（M2 定型） | 新链路后端 `GatewayCheck.gate` 与 `evidence` 字段 | 历史旧记录（缺新字段）诚实展示 | 缺记录 / 未启用 / 不适用态 |
|---|---|---|---|---|---|
| `01` | 角色能力校验 | 网关第 1 步（前置守卫后） | `OWNERSHIP_AND_SCOPE` + `TOOL_REGISTRY_GRANT`（`evidence`: `{toolVersion, effect, grantedByNode}`） | 读取旧 `OWNERSHIP_AND_SCOPE` + `TOOL_REGISTRY_GRANT` | 缺失 → `未记录` |
| `02` | 路径沙箱边界 | 网关第 2 步（在 `03` 业务参数契约之前） | `PATH_WHITELIST`（`evidence`: `{targetPaths, skipReason?: "NO_PATH_PARAM" \| "UPSTREAM_FAILED"}`） | 读取旧 `PATH_WHITELIST`；当旧记录 `status=SKIP` 时按 `detail` 严格区分「不适用（无路径参数）」与「未进入（前置校验失败）」 | 无路径工具 → `不适用`；缺失 → `未记录` |
| **`H1`（独立于 8 门分母）** | **声明式安全 Hook** | 网关第 2.5 步（`02` 通过后、`03` 之前，`stage: pre_tool_call`） | `DECLARATIVE_SECURITY_HOOK`（M2–M3 产出 `status: "NOT_ENABLED"`；M4 启用后产出 `PASS` / `DENY` + `evidence`: `{shortCircuitStage, ruleId, ruleVersion, ruleSetSha256, policyExcerpt, beforeWorkspaceSha256, afterWorkspaceSha256, snapshotSha256Match}`） | 历史旧记录无此键 → 显式标 **`未记录（历史引擎未接入）`** | M2–M3 或关闭开关 → **`未启用`**，绝不伪造绿勾 |
| `03` | 写集与接口契约 | 网关第 3 步（`H1` 通过/未启用后，执行 `validate.run()`） | `ARGUMENT_SCHEMA`（`evidence`: `{schemaVersion, writeSetMatched}`） | 历史旧记录明确标注「旧版门序（曾先于路径校验执行）」并展示原结果 | 上游拦截 → `短路跳过 (UPSTREAM_DENIED)` |
| `04` | 单次写入限额 | 网关第 4 步（写工具检查单次写入字节上限） | 新增 `WRITE_BYTE_LIMIT`（`evidence`: `{maxBytes, actualBytes}`） | **历史旧记录无此键 → 严禁借用 `BUDGET_AND_LOOP`，一律标 `未记录`** | 只读工具 → `不适用`；上游拦截 → `短路跳过` |
| `05` | CAS 乐观锁防重 | 网关第 5 步（写工具核对期望文件版本号/摘要） | 新增 `CAS_VERSION_GUARD`（`evidence`: `{expectedVersion, actualVersion}`；冲突对应既有 `VERSION_GUARD=DENY`） | **历史旧记录除冲突态 `VERSION_GUARD=DENY` 外，严禁借用 `CANCEL_STATE`，一律标 `未记录`** | 只读工具 → `不适用`；上游拦截 → `短路跳过` |
| `06` | 人工动态审批 | 网关第 6 步（风险评估 + Gate 5.5 审批） | `RISK_ASSESSMENT` + `DYNAMIC_APPROVAL`（+ 改参后的 `EDITED_ARGS_REVALIDATION`） | 读取旧 `RISK_ASSESSMENT` + `DYNAMIC_APPROVAL` | 低风险 → `免审通过`；上游拦截 → `短路跳过` |
| `07` | 原子落盘写入 | 网关第 7 步（仅工作区文件原子写实现产出） | 新增 `ATOMIC_WRITE_COMMIT`：**仅当工具属于工作区文件写入实现（`ToolKind.WORKSPACE_WRITE`）且原子替换落盘成功时**由写文件动作显式产出 `PASS`（`evidence`: `{targetPath, beforeResourceVersion, afterResourceVersion, atomicReplace: true}`）；**严禁凭 `actionStarted && status == SUCCESS` 或 `ToolEffect.WRITE` 泛化判定** | **历史旧记录缺 `ATOMIC_WRITE_COMMIT` 证据时**：对历史 `WORKSPACE_WRITE` 成功调用仅展示「已记录调用成功（历史未单独记录原子落盘证据）」；对历史 `PRIVATE_HTTP` / `MCP` 等非文件副作用工具（见 [ToolContracts.java](../../backend/src/main/java/dev/workbench/framework/tool/ToolContracts.java) L23）一律标 **`不适用`** | 只读工具与非文件副作用工具（`PRIVATE_HTTP`、`MCP`）→ **`不适用 (NOT_APPLICABLE)`**；上游拦截 → `短路跳过` |
| `08` | 落盘后校验 | 网关第 8 步（仅工作区文件写后采样） | 新增 `POST_WRITE_VERIFY`（仅 `WORKSPACE_WRITE` 落盘后采样新版本号/摘要，`evidence`: `{afterResourceVersion, afterSha256}`） | **历史旧记录无此键 → 一律标 `未记录`** | 只读工具与非文件副作用工具（`PRIVATE_HTTP`、`MCP`）→ **`不适用 (NOT_APPLICABLE)`**；未执行 → `未执行` |

> **07/08 非文件副作用工具投影反例（M2 必测）**：当一条 `MCP` 或 `PRIVATE_HTTP`（POST）调用满足 `effect == ToolEffect.WRITE && status == SUCCESS` 时，前端 `gatewayCheckProjection` 对 `07 原子落盘写入` 与 `08 落盘后校验` **必须输出「不适用（非工作区文件写入）」**，绝不渲染绿色落盘通过；真实执行结果保留在工具调用总状态与响应载荷区。

#### 3.1.2 端到端真实可产生的拒绝轨迹（网关 → 诊断 → UI 同源闭环）

1. **M2 真实路径沙箱拒绝轨迹**（写入未授权路径 `.env.secret`）：
   - 前置守卫：`BUDGET_AND_LOOP=PASS`、`CANCEL_STATE=PASS`；
   - 规范流水线：`01 PASS` → `02 PATH_WHITELIST = DENY`（越界路径）→ `H1 SKIP (UPSTREAM_DENIED)` → `03..07 SKIP (UPSTREAM_DENIED)` → `08 NOT_EXECUTED`；`actionStarted = false`；
2. **M4 真实 `H1` 安全 Hook 拒绝轨迹**（假设工作区放宽了目录范围，但 `.env.secret` 命中 `block-sensitive-env`）：
   - 前置守卫：`BUDGET_AND_LOOP=PASS`、`CANCEL_STATE=PASS`；
   - 规范流水线：`01 PASS` → `02 PATH_WHITELIST = PASS` → **`H1 DECLARATIVE_SECURITY_HOOK = DENY`（`shortCircuitStage: "pre_tool_call"`, `beforeWorkspaceSha256 == afterWorkspaceSha256`）** → `03..07 SKIP (UPSTREAM_DENIED)`（**此时 `03–07` 在代码里确实均未执行，零反向证据！**）→ `08 NOT_EXECUTED`；
3. **分源安全证据渲染红线（贯彻 B3）**：`M1`、`R4`、`L2`、`S2` 分别读取 `shortCircuitStage`、前后快照摘要比对、`gatewayChecks` 三个独立字段源，缺失任一项即诚实标「未记录」。

### 3.2 Gate 5.5 琥珀人工介入：同步预检 + 执行期最终复验契约（关闭 B4）

彻底消除“POST `/decision` 返回 200 即把审批单锁死为 `APPROVED_WITH_EDITED_ARGS`、随后工作线程 `editedValidate` 失败无法重提且跳过 `H1`”的断层，M2 实施 **两段式契约**：

1. **第一段 · 审批提交接口同步预检（[ToolApprovalService.java](../../backend/src/main/java/dev/workbench/tool/ToolApprovalService.java) L173 条件更新之前）**：
   - 当 `action == APPROVE_WITH_EDITED_ARGS` 时，在执行 `approvals.decideIfPendingWithDigest(...)` **之前**，同步运行无副作用的**改参预检管线**（与 `ToolGateway` 共享同一纯校验函数）：
     1. JSON 对象结构 + 不可编辑安全锁定字段校验（如只读路径字段被篡改直接拒）；
     2. `02 PATH_WHITELIST` 归一化路径边界校验；
     3. **`H1 DECLARATIVE_SECURITY_HOOK` 规则校验**（M2–M3 开关关闭跳过；M4 启用时对修改后的最终生效参数求值）：
        - 命中 **`HARD_DENY`**：拒绝受理，返回 `400 {"errorCode":"SECURITY_HOOK_DENIED","field":"...","ruleId":"...","message":"..."}`，审批单**保持 `PENDING`**；
        - 命中 **`REQUIRE_APPROVAL`**：因用户当前正处于 Gate 5.5 显式人工审批确认动作中，视为满足本次人工确认条件，在审批证据记录 `hookMatchedRuleId`、`satisfiedByCurrentApproval: true`，并在同事务把当前规则集摘要持久化至 `tool_approval_requests.hook_rule_set_sha256`（见下方持久化契约）后继续放行；
     4. `03 ARGUMENT_SCHEMA` 与 `04 WRITE_BYTE_LIMIT`（单次写入字节限额）校验；
   - **同步预检失败结果**：返回 `400` 结构化字段错误，审批单**维持 `PENDING` 不关闭**；前端 `ApprovalFloatingSheet` **保留用户草稿、精准高亮报错字段，允许直接修改后重新提交或改点拒绝**。
2. **第二段 · 受理成功、规则版本持久化与工作线程最终生效前兜底复验（[ToolGateway.java](../../backend/src/main/java/dev/workbench/framework/tool/ToolGateway.java) L450 `editedAction.apply()` 之前，防 TOCTOU）**：
   - **审批规则集摘要的持久化与恢复读取契约（与 [ToolApprovalRequestEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/ToolApprovalRequestEntity.java) L37–50 对齐）**：
     - M2 阶段（0 DDL，H1 未启用）：仅按既有列同事务原子写入 `tool_approval_requests.final_args_sha256`；
     - M4 阶段（同步纳入 H2 `V23` / PG `V13` 双库迁移）：为 `tool_approval_requests` 新增可空列 **`hook_rule_set_sha256 VARCHAR(64)`**，并在 `decideIfPendingWithDigest(...)` 的**同一次条件更新事务内**持久化批准时刻生效的 `hook_rule_set_sha256`（H1 未启用时置 `NULL`）；
     - 工作线程唤醒（含进程重启后恢复）时，按 **`approvalId`** 从数据库重新加载 `ToolApprovalRequestEntity.getHookRuleSetSha256()` 并随 `ToolApprovalDecision` 透传至 `ToolGateway.java:450`；
   - **前端状态诚实区分三态**：
     - **`已受理`（来源：POST 200）**：顶部/审批片仅展示「已受理，等待执行内核二次复验与落盘」，绝不直接宣称为「复验通过」；
     - **`复验通过`（来源：SSE `TOOL_GATE_PROGRESS` / `RUN_EVENT` 确认 `EDITED_ARGS_REVALIDATION = PASS` 及后续动作完成）**：审批片收起并切回运行态；
     - **`复验拒绝`（来源分两种）**：
       - 同步预检拒绝（POST `400`）：审批单仍在 `PENDING`，草稿保留可重提；
       - 工作线程执行期 TOCTOU 复验拒绝：工作线程在 `editedAction.apply()` 前**对最终生效参数再次执行完整 `02` 路径 + `H1` Hook + `03` Schema + `04` 写入限额 + `05` CAS**。命中 `H1 HARD_DENY`、路径越权或限额超标一律短路拒止；若执行期 `H1` 处于启用状态且命中 `REQUIRE_APPROVAL`，严格校验从数据库按 `approvalId` 读出的 `hook_rule_set_sha256` 是否非空且与当前规则集摘要逐字一致——**对旧审批单缺失（`NULL`）或热更新后摘要失配，一律安全降级拒绝本次改参执行（记 `EDITED_ARGS_REVALIDATION = DENY`，不执行写动作，要求重新发起审批）**；通过 SSE 推送「执行期复验拒绝（工具未执行）」，原审批单已终结不可复用。
3. **改参态前端动作严格互斥（`ApprovalFloatingSheet.tsx`）**：
   - 派生状态 `isDirty = hasArgEdits(originalArgs, draftArgs)`：`isDirty === true` 时顶部灵动岛立即隐藏 `批准原参数放行`，仅保留 `放弃修改`（一键还原原参）与 `复验并放行 ✓`；按钮提交期间锁定防重入并绑定 `approvalEpoch`；完整 Diff / Supplement / Handover 收纳为审批片底部 3 条默认折叠手风琴。

### 3.3 同平面全屏 6 原语显微镜、分阶段压缩与 7 泳道时间轨（`M1`–`M4`, `R6`）

1. **右侧浮空液态玻璃检视片（`FloatingGlassInspector.tsx`）**：桌面 `>= 760px` 恒定 `position: absolute; right: 16px; top: 16px; bottom: 16px; width: clamp(360px, 30vw, 404px)`，画布容器动态施加 `padding-right` 安全区，永不掉底；内部严格「1 句人话结论 + 5 枚折叠认知域（默认 1 展 4 折）」。
2. **同平面全屏显微镜壳层（`MicroscopeOverlay.tsx`）**：左侧 `44px` 竖向磁吸返回轨（`← 返回空间舞台 · Esc`）；顶栏严格绑定唯一 6 原语字典（画板号与原语号分离）：
   - `P1`：`P1 · 8门与Hook` / `P1 Gates`（`M1`）
   - `P2`：`P2 · 上下文L0-L3` / `P2 Context`（`M2` 上半区）
   - `P3`：`P3 · 缓存双账单` / `P3 Cache`（`M2` 下半区；M2–M3 若未启用 M4 缓存采集则诚实标「当前模型未上报缓存账单」）
   - `P4`：`P4 · 记忆与权限` / `P4 Mem/ACL`（`M3`：冻结记忆 `memoryId@v` + Hybrid RAG + 4 层中性灰最小权限漏斗，未授予工具零红标）
   - `P5`：`P5 · 拓扑与交接` / `P5 Handoff`（`M4` 单片细线 5 格交接 + `ReasoningCollapsible.tsx` + `M3` 右下子分队/JIT 双账本预留槽位，M2–M3 无数据时诚实标「未启用 / 未派出」）
   - `P6`：`P6 · 时间轨对照` / `P6 Track`（`R6` 7 泳道时间轴 + 分叉资格预检 + 双跑对照 + 离线脱敏报告导出 + 外部只读 Trace 态）
   - 进入时冻结来源快照（`originRoute`, `selectedNodeId`, `canvasViewport`, `triggerElementRef`），`Esc` 或点击左缘轨 100% 无损归还。
3. **`ContextBreakdown` 分阶段压缩增强（[ContextBreakdown.java](../../backend/src/main/java/dev/workbench/framework/context/ContextBreakdown.java) & [MultiTierContextCompactor.java](../../backend/src/main/java/dev/workbench/control/MultiTierContextCompactor.java)）**：
   - 将 L70 已计算的 `afterL1` 与 L96 已计算的 `afterL2` 作为可选字段 `Integer tokensAfterL1`、`Integer tokensAfterL2` 透出到 `ContextBreakdown.CompactionDetail`（0 DDL，兼容历史旧构造器）；`M2` 精确分列 `L1 阶段减负` 与 `L1+L2 累计减负`，旧快照为 `null` 时诚实展示 `—`。
4. **`M4` 0 外呼教学微台单焦规则**：模拟水位滑块、Top-K 滑块、缓存时间戳反例开关在真实运行钻入时默认折叠为 1 行轻触发条，在 `/architecture` 学习进入时默认展开。

---

## 四、M3 详细设计：全站统一（工作区变更中心、RAG 运行期零外呼闭环、创作空间、6 环节解剖与管理员监控/评测）

> **对齐 PRD §8 & §9.1 L417（M3 · 极简 1 列双库迁移 H2 `V22` / PG `V12`）**：交付工作区变更中心（`W1`–`W2`）、RAG 运行期持久化到出站执行点的零隐式外呼闭环、Studio/Agent 创作空间（`C1`–`C2`）、单 Agent 6 环节内核解剖闭环（`L1`）、异常优先监控与趋势大盘（`L2`/`A1`）、评测四元归因与多变量守卫（`L3`）、以及设置/文档/`⌘K` 多浮层焦点栈与 `<760px` 响应式（`A2`/`S1`/`S2`）。

### 4.1 工作区变更中心（`W1`）与 5 态防假绿（含首次读取失败无快照样例）

1. **5 态严格互斥机（`WorkspacesPage.jsx`）**：`INITIAL_LOADING | REFRESHING | STALE_ERROR | CLEAN | DIRTY`，其中 `STALE_ERROR` 明确覆盖两种子态：
   - **子态 A（刷新失败且持有旧快照，`snapshot != null`）**：顶部渲染琥珀警示条（展示缓存快照时间戳与 `sha256`）+「立即重试刷新」，**禁用提交、严禁渲染绿色「工作区干净」**；
   - **子态 B（首次读取即失败、无旧快照，`snapshot == null`）**：主视口渲染明确错误恢复卡（「工作区状态读取失败」+ 失败原因 +「立即重试」按钮），**禁用提交、不渲染缓存时间戳或摘要、绝不陷入无限加载转圈或渲染绿色「工作区干净」**；
   - 点击本地 Commit 前必须强制重刷磁盘状态并核对 `sha256` 一致。
2. **跨工作区切换与保存竞态 `epoch` 防护（`WorkspaceFileEditor.tsx`）**：
   - 维护 `Map<workspaceId, Map<filePath, DraftState>>` 与 `saveEpochRef`，切文件/工作区使用 ``key={`${workspaceId}:${filePath}`}`` 彻底隔离 CM6 实例（撤销栈、选区、折叠状态不串味，保留原始 `CRLF`/`LF`）；
   - 工作区 A 保存进行中切到 B，A 的迟到响应仅依据 `targetWorkspaceId` 更新 A 缓存，绝不覆写 B 正文/错误条/焦点；CAS 冲突（`409`）保留本地脏草稿拉起双栏对比；
   - 3 段式安全 Git 步进器（`DeliveryStepper.jsx`）：暂存与写集核对 → 指纹绑定本地 `git commit`（默认止步）→ 人工合并/远端推送（默认锁定需二次确认解锁）。

### 4.2 运行期 RAG 授权持久化、恢复穿透与出站零外呼闭环（`W2` + `A2` + 后端，关闭 B5 后半）

1. **极简 1 列双库 Flyway 迁移（M3 · H2 `V22` ↔ PostgreSQL `V12`，对齐 `tasks.memory_enabled` 规范）**：
   ```sql
   -- H2: backend/src/main/resources/db/migration/V22__m3_task_runtime_rag_flag.sql
   -- PG: backend/src/main/resources/db/migration-pg/V12__m3_task_runtime_rag_flag.sql
   ALTER TABLE tasks ADD COLUMN IF NOT EXISTS runtime_rag_enabled BOOLEAN DEFAULT FALSE NOT NULL;
   ```
   - [TaskEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/TaskEntity.java) 与 [TaskDefinition.java](../../backend/src/main/java/dev/workbench/domain/TaskDefinition.java) 同步新增 `boolean runtimeRagEnabled`（所有旧构造器默认 `false`）；
   - `CreateTaskRequest`、`PlanCandidateInput`（候选确认）、`BlueprintLaunchService`（Studio 启动）均支持可选 `runtimeRagEnabled`（默认 `false`）；运行恢复与检查点分叉默认沿用源任务持久化的 `runtimeRagEnabled`（旧任务在库中自动为 `FALSE`）。
2. **从运行配置穿透至工具装配、旧三参安全默认与 W2 单次点击去重闭环**：
   - [AgentToolProvider.java](../../backend/src/main/java/dev/workbench/framework/tool/AgentToolProvider.java) `Scope` 记录新增 `boolean runtimeRagEnabled`（旧构造器默认 `false`）；
   - [BuiltInToolProviders.java](../../backend/src/main/java/dev/workbench/agent/BuiltInToolProviders.java)（L91 `knowledgeSearchProvider`）将 `scope.runtimeRagEnabled()` 透传给 [KnowledgeSearchTool.java](../../backend/src/main/java/dev/workbench/agent/KnowledgeSearchTool.java)（L72 迁移为显式 4 参调用）；
   - [KnowledgeRagService.java](../../backend/src/main/java/dev/workbench/memory/knowledge/KnowledgeRagService.java)（L228–229, L289–295）新增四参 `retrieveWithEvidence(String workspaceId, String query, int limit, boolean allowEmbedding)`，**并强制将两个旧三参重载 `retrieve(workspaceId, query, limit)` 与 `retrieveWithEvidence(workspaceId, query, limit)` 的默认值锁定为 `allowEmbedding = false`（零隐式向量外呼！）**：
     - **当 `allowEmbedding == false`（未授权运行期 RAG、历史旧运行、旧三参直接调用方）**：跳过 L294 的 `embedOne(provider, query)`——**即使管理员已在 `A2` 配置了有效 Embedding provider，查询向量外部调用次数严格为 `0`**！检索降级为纯本地词法 BM25 并在 `RetrievalEvidence` 标注 `vectorEnabled = false, vectorDisabledReason = "RUNTIME_RAG_NOT_AUTHORIZED"`；
     - **全仓既有 3 处调用方显式迁移**：
       1. `KnowledgeSearchTool.java:72` → 传 `scope.runtimeRagEnabled()`；
       2. `KnowledgeController.java:74`（`GET /api/workspaces/{workspaceId}/knowledge/xray`）→ 显式传 `allowEmbedding = true`（服务 W2 手动检索 X 光，独立显式用户意图）；
       3. `KnowledgeController.java:53`（`GET /api/workspaces/{workspaceId}/knowledge/search`）→ 作为向后兼容端点保留，默认走 `allowEmbedding = false`（零隐式向量外呼），仅当调用方显式传 `?allowEmbedding=true` 时才计算查询向量；
   - **W2 前端单次点击严格单请求去重（消除 [WorkspaceKnowledgePanel.jsx](../../frontend/user-workbench/src/features/workspaces/WorkspaceKnowledgePanel.jsx) L63–72 重复计费）**：
     - 移除 `Promise.all([workspacesApi.searchKnowledge(...), memoryApi.knowledgeXray(...)])` 并行双请求；
     - 用户显式点击「手动触发检索 X 光」按钮时，**只发 1 次 `GET /api/workspaces/{workspaceId}/knowledge/xray?q=...&limit=...`**，输入框 `onChange` 保持 0 请求/0 防抖；页面命中列表直接从同一份 `RetrievalEvidence.items.filter(item => item.selected)` 派生，**保证 W2 单次点击至多触发 1 次查询向量计算**；管理员未配 Embedding 时平滑降级纯 BM25 并在底部明示；
   - `A2` 管理员 Embedding 配置页与 `W2` 资料页文案 100% 同步。

### 4.3 创作空间、6 环节解剖闭环、监控/A/B 科学归因与多浮层焦点栈

1. **创作空间（`C1`–`C2`）**：
   - `StudioPage.tsx`（`C1`）：全屏深空点阵画布（未选节点不渲染空白侧栏）+ 画布内底部键盘连线胶囊（`C` 激活连线、`Tab` 轮换、方向键微调）+ 发布前环检测与并行写集互斥高亮；
   - `AgentsPage.jsx`（`C2`）：右侧浮空详情片内嵌 4 层中性灰 `FunnelPreview`；独立 `type:id:seq` 会话键初始化合法表单与类型白名单裁剪，密钥永不明文回填。
2. **单 Agent 6 环节内核解剖闭环（`L1` · `/architecture`）**：
   - 严格锁定与 PRD §4.1/§6.5 完全一致的 6 环顺序与证据落点：`01 入场装配 (M3/P4 权限漏斗)` → `02 记忆与检索 (M3/P4 记忆 RAG)` → `03 上下文减负 (M2/P2)` → `04 发送大模型 (M2/P3 缓存 & M4 思考链)` → `05 行动拦截 (M1/P1)` → `06 交付与演进 (M4/P5 & R6/P6)`；
   - 默认绑定最近真实运行或内置只读标本 `sample_84f`（绝不静默创建任务）；既有 20 张静态架构图谱与实时 X 光步进收纳于次级拨片。
3. **管理员监控与 A/B 科学归因（`L2`, `A1`, `L3`, `A2`）**：
   - `L2` 异常置顶分诊 + 右侧 5 步根因诊断浮片（分源安全陈述）；`A1` 4 块趋势大盘复用 `WorkbenchChart.tsx`（`connectNulls: false` 缺失日断线留白绝不补 `0`，未授予工具绝不计入拦截数）；
   - **`EvalCompareService` 多变量隔离守卫**（[EvalCompareService.java](../../backend/src/main/java/dev/workbench/evaluation/EvalCompareService.java) + 前端 `evalAttributionGuard.ts`）：对四元组 `{model, promptAndSkills, toolAndHookPolicy, contextAndMemory}` 统计真实变化集合 `changedDimensions`——`size == 1` 且快照完整标 `SINGLE_FACTOR_ATTRIBUTABLE`；`size >= 2` 标 `CONFOUNDED_MULTI_FACTOR`，`L3` 统一展示 **`同时变化 · 贡献未分离`** 且通过率差以 **百分点（`pp` / 个百分点）** 呈现；快照缺失标 `UNKNOWN_UNRECORDED`；
   - `A2` 清晰隔离个人设置与管理员运维（MCP STDIO / Embedding / 价格表 / 账号与仓库白名单）。
4. **全局响应与 `⌘K` 多浮层 `Esc` 焦点栈（`S1`–`S2`）**：
   - 统一断点常量 `MOBILE_BREAKPOINT_PX = 760`（`src/theme/breakpoints.ts`）；长标题封装 `AccessibleEllipsisText.tsx`；
   - 引入轻量 `overlayStack.ts`：当审批片（`R5`）、原地接入浮层（`H2`）或移动抽屉打开期间按 `⌘K` 时，`CommandPalette` 推入栈顶；按一次 `Esc` 仅关闭栈顶 `CommandPalette`（`stopPropagation()`）并把焦点归还下方原浮层触发控件，绝不连带关闭下方编辑中浮层。

---

## 五、M4 详细设计：V11 轻内核原语（必选原语 + 按需独立开关原语）

> **对齐 PRD §8 L393–L394 & §9.1 L418（M4 · H2 `V23` / PG `V13`）**：将 V11 拆分为 **3 项必选原语** 与 **2 项按需独立开关原语**（不阻塞 M1–M3，可独立启停），并在此阶段完成后基于真实 M4 内核增量重录升级内置标本。

### 5.1 双库 Flyway 迁移（H2 `V23` ↔ PostgreSQL `V13`，零 `@Lob`）

> 对应 [ModelInvocationEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/ModelInvocationEntity.java)（既有 6 业务列）追加 7 个可空缓存/前缀列；字段长度与 `V21`/`V11` 严格一致（ID `VARCHAR(36)`、时间戳 `VARCHAR(40)`）。

```sql
-- H2: backend/src/main/resources/db/migration/V23__v11_kv_cache_and_subagent_ledger.sql
-- PG: backend/src/main/resources/db/migration-pg/V13__v11_kv_cache_and_subagent_ledger.sql
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS vendor_cache_hit_tokens INT;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS vendor_cache_miss_tokens INT;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS vendor_cache_write_tokens INT;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS cache_billing_source VARCHAR(32);
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS prefix_sha256 VARCHAR(64);
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS local_prefix_hit_ratio DOUBLE PRECISION;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS prefix_break_block_index INT;

-- M4 声明式安全 Hook 审批规则集摘要：与审批决定同事务持久化，供工作线程按 approvalId 恢复复验
ALTER TABLE tool_approval_requests ADD COLUMN IF NOT EXISTS hook_rule_set_sha256 VARCHAR(64);

CREATE TABLE IF NOT EXISTS subagent_ledger_entries (
  id VARCHAR(36) PRIMARY KEY,
  run_id VARCHAR(36) NOT NULL,
  parent_node_id VARCHAR(36) NOT NULL,
  subagent_call_id VARCHAR(36) NOT NULL,
  purpose VARCHAR(255) NOT NULL,
  depth INT NOT NULL,
  tool_calls INT NOT NULL DEFAULT 0,
  parent_saved_tokens_est INT,
  subagent_input_tokens INT,
  subagent_output_tokens INT,
  subagent_cost_micros BIGINT,
  status VARCHAR(32) NOT NULL,
  created_at VARCHAR(40) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subagent_ledger_run ON subagent_ledger_entries(run_id, parent_node_id);
```

### 5.2 V11 必选原语（3 项）

1. **V11-必选 1 · Prompt 前缀稳定性与 KV Cache 诚实双账单（接通 `M2` 下半区 `P3`）**：
   - **账单 A（厂商 API 实报计费源）**：在 `dev.workbench.infrastructure.agentscope.ControlledModel` 解析 `ChatResponse.getUsage()` 厂商原生缓存字段（DeepSeek `prompt_cache_hit_tokens`/`prompt_cache_miss_tokens`；OpenAI `prompt_tokens_details.cached_tokens`；Anthropic `cache_read_input_tokens`/`cache_creation_input_tokens`）；未返回时 `vendor_cache_hit_tokens = NULL`、`cache_billing_source = "UNREPORTED"`，前端诚实标「当前模型未上报缓存账单」，**绝不用本地估算值填补账单 A**；
   - **账单 B（本地前缀对齐诊断）**：纯计算组件 `dev.workbench.framework.context.PromptPrefixAnalyzer` 对静态块序列（`[SystemRules, FrozenMemorySnapshot, SortedToolSchemas, DynamicMessages]`，工具 Schema 按字典序确定性排序，冻结记忆运行中不变）逐块算 SHA-256，产出 `prefix_sha256`、`local_prefix_hit_ratio`、`prefix_break_block_index` 供 `M2` 光带可视化绿（命中）/ 红（断层）。
2. **V11-必选 2 · JIT Skills 按需翻书 + 装配耗时（接通 `M3` P5 与 `L3`）**：
   - 节点首轮仅注入已绑定 Skill 的「名称 + 1 句用途索引卡」与静态前缀；需要细节时调用受 `ToolGateway` 管控的只读工具 `read_skill_manual(skillId)`（仅限本节点授权 Skill 白名单）；记录翻阅清单、装配耗时毫秒与估算首轮节省 Token。
3. **V11-必选 3 · 计划生成有界格式修复三防线（接通 `H5`）**：
   - 在 [PlanCandidateGenerationService.java](../../backend/src/main/java/dev/workbench/planning/PlanCandidateGenerationService.java) 显式回传 `List<PlanDefenseCheck>`：
     1. `JSON_FENCE_STRIP`：剥离 Markdown 代码块（`json` 围栏）与噪声，反序列化失败最多触发 **1 次有界格式修复**（携带 Jackson 错位行提示，严禁无限重试）；
     2. `DAG_ACYCLIC_CHECK`：普通环确定性阻断并返回成环边，保留受控有界反思回边白名单；
     3. `WRITESET_DISJOINT_CHECK`：并行节点 `writeFiles` 交集必须严格为空，冲突阻断进入 `READY`。

### 5.3 V11 按需独立开关原语（2 项，可独立启用/裁减）

1. **V11-按需 1 · 声明式安全 Lifecycle Hooks `H1`（开关：`workbench.security.hooks.enabled`，默认 `false` 可按需开启）**：
   - **零 RCE 红线**：严禁 Shell/脚本/SpEL；仅支持白名单确定性匹配原语（工具名集合、归一化目标路径 Glob、参数字节阈值、写入模式）与动作白名单（`HARD_DENY` / `REQUIRE_APPROVAL`）；
   - **ArchUnit 合规**：`dev.workbench.framework.tool.SecurityHookPort`（接口）与不可变规则/决策记录落 `framework` 层；`dev.workbench.tool.DeclarativeSecurityHookEngine`（加载只读 `config/security-hooks.yaml` + `ruleSetSha256`，默认内置 `block-sensitive-env`: `**/.env*`, `**/*.secret*`, `**/*id_rsa*` 且 `allowOverrideByLlm=false`）落 `tool` 层；
   - **双执行点闭环**：① 常规调用在 `ToolGateway` `02 PATH_WHITELIST` 之后、`03 ARGUMENT_SCHEMA` 之前执行（命中 `HARD_DENY` 写前/拦截后采样工作区快照摘要 `beforeWorkspaceSha256`/`afterWorkspaceSha256`，短路返回 `SECURITY_HOOK_DENIED` 并将未执行的 `03–07` 记为 `SKIP (UPSTREAM_DENIED)`、`08` 记为 `NOT_EXECUTED`）；② Gate 5.5 改参路径在 `ToolApprovalService` 同步预检与 `ToolGateway` `editedAction.apply()` 前双节点评估最终生效参数（完整语义见 §3.2）。
2. **V11-按需 2 · 深度=1 只读 Subagent（开关：`workbench.subagent.readonly.enabled`，默认 `false` 可按需开启）**：
   - **硬性深度封顶 `depth == 1`**：仅 `delegationDepth == 0` 主节点可装配 `delegate_readonly_explore`，子分队上下文物理移除该工具与全部 `ToolEffect.WRITE` 工具；独立短窗口（最多 4 轮只读检索）返回精炼摘要；
   - **诚实双账本落库**：每次派生写入 `subagent_ledger_entries`（并列主窗估算减负与子分队真实输入/输出 Token 与费用），透出至 `R3` 虚线子舱与 `M3` P5 双账本。
3. **M4 标本增量升级**：待 M4 启用上述真实内核后，重新录制并校验 `sample_84f_bubble_sort.json`（含真实账单 B 本地前缀诊断与深度=1 只读 Subagent 账本；遵循离线 0-Key 可复现与诚实双账单红线，离线录制不发起商业外部模型调用，故账单 A 诚实保持 `UNREPORTED` 与 `null`，绝不伪造厂商缓存字段，真实厂商缓存账单由用户连接商业模型运行时透出）与 `sample_79b_hook_blocked.json`（含真实 `H1` 短路与前后快照一致证据，并保留 `sample_79b_path_blocked.json` 兼容路由），同步更新 `provenance.enabledCapabilities`。

---

## 六、分阶段交付路线、存量保留清单与验证门禁（严格对齐 PRD M1–M4）

### 6.1 分期交付物与数据库迁移总表（1:1 对齐 PRD §8 & §9.1）

| 阶段 | PRD 里程碑定位与交付范围 | 后端核心改动 | 前端核心改动 | 数据库迁移 |
|---|---|---|---|---|
| **M1** | **门面与模型收口**：双主题液态玻璃底座 + 5 图标悬浮 Dock + 去冗余顶栏 + RBAC 精准闭环（B1）+ 全量 8 处入口统一模型/费用策略（B2）+ Ollama 5 入口防泄露（B5 前半）+ 0-Key 可追溯只读标本（B6 后半）+ 首页 `H1`–`H5` / 舞台骨架 `R1`–`R3` | `AuthenticationFilter`（加 `/api/eval-lab` + 精确 `GET /api/evaluations/bug-evidence` 例外）、`EvaluationController` (`ownership.requireRun`)、`ModelPolicyService`（覆 8 入口 + BYOK 参考单价 0 DDL 冻结）、`TaskIdeaService.DraftMode.USER`、`ModelProviderType.OLLAMA`、`ModelConnectionService.resolveAndValidateEndpoint`、`RecordedSampleController` + 2 份 M1 真实录制标本 | `palettes.ts` / `workbenchTheme.ts` / `DESIGN.md`、`FloatingDock` / `TopBar`、`RequireAdmin`、5 类行为 `MOCK` 清零（保留 3+1 处历史只读）、`HomePage` / `InlineModelConnectPopover` / `TaskIdeaDialog` / `PlanCandidateDialog`、`RunHistoryPage` / `RunDetailPage` (`R2`/`R3`) | **0 DDL** |
| **M2** | **玻璃盒封神**：右侧浮空液态玻璃检视片（`>=760px` 永不掉底）+ 同平面 6 原语显微镜（`M1`–`M4`）+ **8 门结构化证据 `GatewayCheck.evidence` 与新链路门序（B3）** + `ContextBreakdown` 分阶段计量 + Gate 5.5 同步预检与执行期复验闭环（B4，`R5`）+ 7 泳道时间轨（`R6`） | `GlassboxModels.GatewayCheck`（`durationMs` + `evidence`）、`ToolGateway` 门序重排（`01–02 → H1槽位 → 03–08` + 改参执行期复验）、`ToolApprovalService` 同步预检（保持 `PENDING`）、`ContextBreakdown.CompactionDetail`（`tokensAfterL1`/`tokensAfterL2`） | `FloatingGlassInspector`、`MicroscopeOverlay` (`P1–P6`)、`gatewayCheckProjection`（历史不嫁接、区分双 SKIP）、`M1`–`M4`、`ApprovalFloatingSheet`（改参互斥 + 三态诚实展示）、`R6` 时间轨与离线报告/外部 Trace | **0 DDL** |
| **M3** | **全站统一**：工作区变更中心（`W1`–`W2`，含首次失败无快照与刷新失败持旧快照双态 + CM6 隔离）+ **RAG 运行期持久化到出站零外呼闭环（B5 后半）** + Studio/Agent 创作空间（`C1`–`C2`）+ 单 Agent 6 环节内核解剖闭环（`L1`）+ 异常优先监控与趋势大盘（`L2`/`A1`）+ 评测四元归因多变量守卫（`L3`）+ 设置/文档/`⌘K` 多浮层焦点栈与 `<760px`（`A2`/`S1`/`S2`） | `TaskEntity` / `TaskDefinition` / `AgentToolProvider.Scope` / `KnowledgeSearchTool` / `KnowledgeRagService(..., allowEmbedding)` 运行期 RAG 授权闭环、`EvalCompareService` 多变量 `CONFOUNDED_MULTI_FACTOR` | `WorkspacesPage`（5 态双失败子态）/ `WorkspaceFileEditor` / `WorkspaceKnowledgePanel` / `DeliveryStepper`、`StudioPage` / `AgentsPage`、`ArchitecturePage`（6 环节闭环）、`MonitoringPage` (`L2`/`A1`)、`EvalLabPage` (`L3`)、`SettingsPage` (`A2`)、`CommandPalette` `overlayStack` + `<760px` | **H2 `V22` + PG `V12`**（`tasks.runtime_rag_enabled` 1 列布尔） |
| **M4** | **V11 轻内核原语**：必选原语（KV Cache 诚实双账单、JIT Skills 翻书、计划三防线）+ 按需独立开关原语（声明式 `H1` Hook、深度=1 只读 Subagent）+ M4 标本增量重录 | `ControlledModel` / `PromptPrefixAnalyzer`、`SkillCatalogIndex` / `read_skill_manual`、`PlanCandidateGenerationService` `planDefenseChecks`、`SecurityHookPort` / `DeclarativeSecurityHookEngine`（开关控制，接入常规+改参双节点，同事务持久化 `hook_rule_set_sha256`）、`ReadOnlySubagentTool`（开关控制） | `M1`/`R4`、`M2` 下半区、`M3` 右下、`H5` 顶条无缝由降级态切为真实 M4 证据驱动 | **H2 `V23` + PG `V13`**（`model_invocations` 7 可空列 + `tool_approval_requests.hook_rule_set_sha256` + `subagent_ledger_entries`） |

### 6.2 各阶段完成定义（DoD）与专项自动化测试矩阵

每阶段封板前必须**全量实跑** `mvn test`（后端）与前端五门禁（`format:check` / `lint` / `typecheck` / `test` / `build` + `/` 首屏 chunk 闭包检查），并按阶段新增真实集成测试（严禁 Mock 核心被测对象）：

1. **M1 专项验收测试**：
   - 后端：`AuthenticationFilter` B1 四象限集成测试（本人 `bug-evidence` `200`、他人已存在运行 `403`、不存在运行 `404`、匿名 `401`、普通用户全局监控/评测/`/api/eval-lab` `403`）；`ModelPolicyDefaultOffIntegrationTest`（`allow-mock-runs=false` & `allow-host-legacy-key=false` 下直接创建 `POST /api/tasks` vs 候选确认 `POST /api/plan-candidates/{id}/runs` 的 B2 五组对照，显式覆盖**两个同币种、不同单价的 BYOK 连接分别按 `"user_connection:" + connectionId` 完成冻结、预留与结算**、**旧格式账本按真实历史键 `"user-connection"` 正常读取校验**、无单价拒绝费用但放行 `ConfirmRequest.maxReportedTokens`）；Ollama 5 入口校验测试（换 `baseUrl` 拒复用旧密文、非回环 `OLLAMA` 拒绝、`allow-loopback=false` 返回 `LOOPBACK_DISABLED`）；`TaskIdeaController` `DraftMode.USER` 与 `DEEPSEEK` 拒绝测试；只读标本 0 写库、0 外呼及 `provenance` 断言；
   - 前端：`RequireAdmin` + `AuthGate` 在 `ADMIN -> USER` 换号 0 管理请求；`InlineModelConnectPopover` `configure` 仅保存不运行、切 Tab 0 外呼；5 类行为无新建 `mock` 选项且历史 `MOCK` 回看正常。
2. **M2 专项验收测试**：
   - 后端：`ToolGateway` 新链路 `01–02 → H1槽位 → 03–08` 拒绝轨迹、`PATH_WHITELIST=SKIP` 双原因区分，以及 07 `ATOMIC_WRITE_COMMIT` 仅由 `WORKSPACE_WRITE` 产出（`PRIVATE_HTTP`/`MCP` 标 `NOT_APPLICABLE`）；`ToolApprovalService` 同步预检失败返回 400 且审批单保持 `PENDING` 可重提、受理 200 后执行期 TOCTOU 复验拒绝不落盘；`MultiTierContextCompactor` 透出 `tokensAfterL1` / `tokensAfterL2`；
   - 前端：`gatewayCheckProjection` 对历史旧记录不嫁接 `BUDGET_AND_LOOP`/`CANCEL_STATE`，且**专项反例单测验证成功的非文件写工具（`MCP`/`PRIVATE_HTTP` `WRITE && SUCCESS`）在 07/08 仅显示「不适用」**；`ApprovalFloatingSheet` 改参隐藏原参数放行、POST 200 仅标已受理、400 保留草稿；`MicroscopeOverlay` 7 对象往返按 `Esc` 还原节点与焦点。
3. **M3 专项验收测试**：
   - 后端：H2 `V22` 与 PG `V12` DDL 验证；**双外呼硬断言：① 管理员已配置 Embedding provider 时，运行旧任务或 `runtimeRagEnabled=false` 任务触发 `knowledge_search`（及直接调用旧三参 `retrieve`/`retrieveWithEvidence`），`EmbeddingProvider` 调用次数严格为 `0`；② `W2` 单次点击仅发 1 次 `/knowledge/xray`，`EmbeddingProvider` 调用次数至多为 `1`**；`EvalCompareService` 多变量同时变化输出 `CONFOUNDED_MULTI_FACTOR`；
   - 前端：`WorkspacesPage` 首次加载失败（`snapshot == null`）展示错误恢复卡且禁用提交、刷新失败持旧快照（`snapshot != null`）展示琥珀警示条禁绿；工作区 A 保存切 B 迟到响应不覆写 B；`WorkspaceKnowledgePanel` 输入词 0 请求、点击按钮仅发 1 次 `/knowledge/xray`（0 `/knowledge/search` 并行请求）；`⌘K` 在浮层上按一次 `Esc` 仅关 `⌘K`；`L3` 多变量不展示单因归因、差值以 `pp` 呈现。
4. **M4 专项验收测试**：
   - 后端：H2 `V23` 与 PG `V13` DDL 验证（0 `@Lob`，含 `tool_approval_requests.hook_rule_set_sha256`）；声明式 `H1` Hook 开关关闭时记 `NOT_ENABLED`，开启时常规调用 `pre_tool_call` 短路（`03–07 SKIP`、`08 NOT_EXECUTED`、前后快照一致）；改参路径验证 `hook_rule_set_sha256` 同事务写入与工作线程按 `approvalId` 恢复读取，并对旧记录缺失（`NULL`）或规则热更新失配拒绝执行要求重审；KV Cache 未上报服务商账单 A 保持 `NULL` 不由本地估算填充；Subagent `depth=2` 拒绝与写工具物理不可见；计划三防线结构化回传。

---

## 七、多 Agent 架构静态评审与开发启动交接指引

### 7.1 架构设计阶段静态复审核对点（仅限静态文档与源码核验）

向独立审核 Agent 提交复审时，**必须明确禁止运行全量/单模块构建、测试、Docker 或导出整仓临时副本**，仅围绕 B1–B5 尾项做静态对账：

1. **B1 尾项**：核验《调研》§2.4 与《详设》§2.1.1 / §6.2 均已统一为 `OwnershipService` + `ApiExceptionHandler` 原生语义（本人 `200`、他人已存在 `403`、不存在 `404`、匿名 `401`、管理接口 `403`）；
2. **B2 尾项**：核验《调研》§2.3 与《详设》§2.1.2 / §6.2 已将历史回退键更正为真实值 `"user-connection"`（`ModelKind.USER_CONNECTION.code()`），明确新格式以 `model = "user_connection:" + connectionId` 在 `CostService.bindLimit`（L148–155）与 `boundPrice`（L316–339）两处按实际连接键校验，且将「两个同币种、不同单价连接分别完成冻结、预留和结算」与「旧格式按真实历史键 `"user-connection"` 读取」写入同一验收矩阵；
3. **B3 尾项**：核验《详设》§3.1 / §6.2 将 `07 ATOMIC_WRITE_COMMIT` 严格限定为 `WORKSPACE_WRITE` 产出证据，历史文件写缺证据仅显执行结果，`PRIVATE_HTTP`/`MCP` 等非文件 `WRITE` 工具标「不适用」并列为专项反例单测；
4. **B4 尾项**：核验《详设》§3.2 / §5.1 / §6.1 在 M4 `V23`/`V13` 为 `tool_approval_requests` 新增 `hook_rule_set_sha256` 同事务持久化列、工作线程按 `approvalId` 读取、并对旧记录缺失或热更新失配拒绝执行要求重审；
5. **B5 尾项**：核验《详设》§4.2 / §6.2 已移除 `W2` 并行 `/knowledge/search` + `/knowledge/xray` 双请求（单击仅发 1 次 `/xray`）、将旧三参 `retrieve`/`retrieveWithEvidence` 默认锁定为 `allowEmbedding = false`，并同时验收「未授权运行 0 次」与「W2 单击至多 1 次」。
