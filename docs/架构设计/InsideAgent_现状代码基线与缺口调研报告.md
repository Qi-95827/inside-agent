# InsideAgent · 现状代码基线与缺口调研报告

> **文档版本**：v1.3（更正 `ModelKind.USER_CONNECTION.code()` 真实历史键 `"user-connection"` 与 `CostService` 冻结/取价双校验实测）  
> **调研代码基线**：`master @ f6d50d2`（2026-12-08，已包含设计封板交付文档）  
> **配套下游设计文档**：[InsideAgent 技术架构与详细设计文档（M1–M4）](./InsideAgent_技术架构与详细设计文档_M1-M4.md)  
> **上游权威基线**：
> - 产品需求母本：[InsideAgent 全透明工作台与 Harness 平台 PRD v1.2](../产品文档/InsideAgent_全透明工作台与Harness平台_PRD.md)
> - 交互与视觉规范：[InsideAgent 交互与视觉设计文档 v1.3](../产品文档/InsideAgent_交互与视觉设计文档.md)
> - Figma 审校索引：[InsideAgent Figma 设计审校与交付记录 v2.3](../产品文档/InsideAgent_Figma设计审校与交付记录.md)
> - 既有历史盘点参考：[后端可展示信息与前端信息架构全量盘点](./后端可展示信息与前端信息架构全量盘点.md)（`3c5220b` 基线的业务接口说明；本文聚焦 `f6d50d2` 的**代码级约束、安全与出站边界、全量模型入口、真实门序/审批机制与 M1–M4 精确缺口**）

---

## 零、调研目标、复核口径与工程量化快照

### 0.1 文档用途与复用方式

本报告把我们在进入 **M1–M4 编码实施** 前对仓库前后端真实代码逐文件核验的客观事实固化落纸，供三类场景直接复用：

1. **架构设计依据**：为 [InsideAgent 技术架构与详细设计文档（M1–M4）](./InsideAgent_技术架构与详细设计文档_M1-M4.md) 提供每一项策略、每一条 DDL 迁移与每一个状态机的精确源码依据；
2. **开发 Agent 左移暗礁清单**：前置暴露 `AuthenticationFilter` 前缀拦截、`PlanCandidateConfirmationService` 独立物化路径、`ToolGateway` 真实执行顺序、`ToolApprovalService` 异步复验断层、`testDraft` 旧密钥复用风险、`KnowledgeRagService` 无条件向量外呼及 `frontendGuardrails.test.js` 近白 `rgba` 拦截等高危暗礁；
3. **独立审核 Agent 静态对账基线**：所有结论均给出仓库内精确相对路径与行号，审核 Agent 可在不重跑全量构建与测试的前提下逐项静态抽检。

### 0.2 工程基线实测快照（`master @ f6d50d2`）

| 维度 | 实测基线数据 | 验证来源 |
|---|---|---|
| **后端运行时栈** | Java 21 + Spring Boot `3.5.7` + AgentScope `2.0.4` + ArchUnit `1.4.1` | [pom.xml](../../pom.xml) |
| **后端 Web 控制器规模** | **40 个**业务 `@RestController` + **1 个**全局 `@RestControllerAdvice`（`ApiExceptionHandler`） | 全仓注解扫描 |
| **后端数据库与迁移基线** | `spring.jpa.hibernate.ddl-auto=none`；双库 Flyway：H2 **21 份**（`V1`–`V21`）、PostgreSQL **11 份**（`V1`–`V11`） | [application.properties](../../backend/src/main/resources/application.properties) · `db/migration` & `db/migration-pg` |
| **后端测试资产** | **264 个** `*Test.java` 文件（含 `ArchitectureGuardTest` 8 条 ArchUnit 规则；既有 1,164 用例全绿）；`backend/src/test/resources/` 当前无独立 `application-test.properties`（测试通过 `@SpringBootTest(properties=...)` 覆写配置） | `backend/src/test/java/` |
| **前端运行时栈** | React `19.1` + Vite `6.3` + MUI `9.5` (CSS Variables) + TanStack Query `5` + React Flow `13` + CodeMirror `6` + ECharts `6` + `cmdk` + `motion` + `sonner` | [package.json](../../frontend/user-workbench/package.json) |
| **前端路由与页面规模** | **11 条**懒加载 `HashRouter` 业务路由 + `/workspace -> /` + `* -> NotFound` | [App.jsx](../../frontend/user-workbench/src/App.jsx) |
| **前端国际化与测试资产** | **109 个**测试文件（既有 801 用例全绿）；`zh-CN.json` 与 `en-US.json` 严格 **2,527 对** 1:1 词条；硬编码色基线 **0** | [frontendGuardrails.test.js](../../frontend/user-workbench/src/test/frontendGuardrails.test.js) |

---

## 一、前端现状代码基线全量盘点

### 1.1 11 条业务路由与页面现状

所有路由定义集中于 [App.jsx](../../frontend/user-workbench/src/App.jsx)（`HashRouter` + `React.lazy` 懒加载），当前**尚未挂载 `<RequireAdmin>` 路由守卫**：

| 路由路径 | 页面组件（精确相对路径） | 实测行数 | 现状定位与关键缺口 |
|---|---|---:|---|
| `/` | [HomePage.jsx](../../frontend/user-workbench/src/features/tasks/HomePage.jsx) | 159 | 初始状态仍为 `useState('mock')`（L79）；下方挂载 `TeachingPlaybooks`（3 个按钮直接创建 `MOCK` 任务），尚未区分冷态 0-Key 真实标本与热态最近运行 |
| `/runs` | [RunHistoryPage.jsx](../../frontend/user-workbench/src/features/runs/RunHistoryPage.jsx) | 257 | 已有任务/运行列表基础；缺示例标本只读筛选、拦截筛选及同任务多轮折叠归组 |
| `/runs/:runId` | [RunDetailPage.jsx](../../frontend/user-workbench/src/features/runs/RunDetailPage.jsx) | 1,076 | 核心舞台页；已具备 `canUseDiagnostics = auth?.user?.role === 'ADMIN'`（L77）、`deepLinkOriginRef` 与 `inspectorTriggerRef`；尚缺 `sample_*` 只读标本复用、单灵动岛、桌面恒定右侧浮空检视片及同平面 6 原语显微镜 |
| `/workspaces` | [WorkspacesPage.jsx](../../frontend/user-workbench/src/features/workspaces/WorkspacesPage.jsx) | 407 | 已有工作区管理与文件/Git/资料区；缺 5 态互斥机（首次失败无快照与刷新失败持旧快照双态防假绿）、跨工作区 `epoch` 保存隔离及 RAG 显式点击触发 |
| `/studio` | [StudioPage.tsx](../../frontend/user-workbench/src/features/studio/StudioPage.tsx) | 651 | 已有 React Flow 画布与检查器；`LaunchDialog.tsx` 与 `StudioInspector.tsx` 仍含 `mock` 选项，待改造全屏深空点阵画布与画布内键盘连线胶囊 |
| `/agents` | [AgentsPage.jsx](../../frontend/user-workbench/src/features/agents/AgentsPage.jsx) | 518 | 已有 Agent/Skill/Tool 资产管理；`AgentDraftDialog.jsx` 与 `ComponentDialog.jsx` 仍默认回落 `'mock'`，待接入右侧浮空 4 层中性灰权限漏斗预览 |
| `/monitoring` | [MonitoringPage.jsx](../../frontend/user-workbench/src/features/monitoring/MonitoringPage.jsx) | 36 | 薄包装入口页；**缺 `<RequireAdmin>` 路由守卫**，普通用户直达 URL 会挂载并发起被过滤器 403 拦截的请求 |
| `/evaluations` | [EvalLabPage.jsx](../../frontend/user-workbench/src/features/evaluation/EvalLabPage.jsx) | 103 | 薄包装入口页；**缺 `<RequireAdmin>` 路由守卫**；`EvalRunDialog.jsx` 仍包含 `mock` 下拉项；A/B 对比视图待对接多变量未分离护栏 |
| `/architecture` | [ArchitecturePage.jsx](../../frontend/user-workbench/src/features/architecture/ArchitecturePage.jsx) | 472 | 当前承载 20 张静态架构图谱；需演进为「单 Agent 6 环节流光闭环」主入口，既有图谱收纳为轻量次级拨片 |
| `/settings` | [SettingsPage.jsx](../../frontend/user-workbench/src/features/settings/SettingsPage.jsx) | 225 | 已含模型连接、自检、账号与系统设置；需按个人 vs 管理员运维分区隔离，并同步更新 `CostPricePanel.jsx` 默认 `model: 'mock'` 占位 |
| `/docs` | [DocsPage.jsx](../../frontend/user-workbench/src/features/docs/DocsPage.jsx) | 157 | 离线使用文档与术语解释；保留路由与离线渲染 |

> **存量兼容路由**：`/workspace -> /` 重定向与 `* -> NotFound` 已在 [App.jsx](../../frontend/user-workbench/src/App.jsx) 生效，M1–M4 必须完整保留。

### 1.2 主题令牌引擎与 `frontendGuardrails.test.js` 关键暗礁

1. **单一色彩真理源已成型**：[palettes.ts](../../frontend/user-workbench/src/theme/palettes.ts)（757 行）与 [workbenchTheme.ts](../../frontend/user-workbench/src/theme/workbenchTheme.ts)（366 行）基于 MUI 9.5 `cssVariables` 注入 `--wb-*` 与 `--wb-syn-*`。
2. **高危静态守卫红线（[frontendGuardrails.test.js](../../frontend/user-workbench/src/test/frontendGuardrails.test.js)，687 行）**：
   - **硬编码色基线 = 0**：`hardcodedColorBaseline.json` 已清零；
   - **静态浅底 `rgba(>=224)` 拦截（L58）**：禁止在 `src/theme/**` 以外写出 RGB 三通道均 `>= 224` 的静态 `rgba(...)`；Liquid Glass 全部半透明表面与高光描边变量**只能**声明于 `src/theme/palettes.ts` 与 `src/theme/workbenchTheme.ts`；
   - **零 XSS / 零外网 CDN / 1:1 i18n（2,527 对，`MIN_LOCALE_KEY_COUNT = 2000`）**。

### 1.3 Vite 分包、壳层、会话闸门与薄封装资产

- **Vite 分包（[vite.config.js](../../frontend/user-workbench/vite.config.js)）**：7 个独立 `manualChunks`（`react`、`mui`、`flow`、`query`、`charts`、`markdown`、`editor`）；首屏 `/` 静态闭包严禁引入 `editor`、`charts`、`markdown`。
- **全局壳层**：[WorkbenchShell.jsx](../../frontend/user-workbench/src/layout/WorkbenchShell.jsx) + [Sidebar.jsx](../../frontend/user-workbench/src/layout/Sidebar.jsx)（240px 实心侧栏 + `900px` 抽屉断点，未按角色隐藏管理菜单）+ [TopBar.jsx](../../frontend/user-workbench/src/layout/TopBar.jsx)（L291–L312 存在冗余只读模型胶囊；保留双区独立通知铃铛）。
- **身份与焦点资产**：[AuthGate.jsx](../../frontend/user-workbench/src/features/auth/AuthGate.jsx)（`clearBusinessCache` 先 `cancelQueries` 再 `removeQueries` + `<Fragment key={publishedKey}>`）、[CommandPalette.tsx](../../frontend/user-workbench/src/components/CommandPalette.tsx)（已具 `visibleNavSpecs`、IME 防误触、单一 `previousFocusRef` 还原，尚缺多浮层栈）、`src/components/` 10 个安全薄封装组件、以及 `TaskIdeaDialog` / `PlanCandidateDialog` 的既有 `epoch` 防竞态先例。

---

## 二、后端现状代码基线全量盘点

### 2.1 ArchUnit 8 条自动化分层铁律

[ArchitectureGuardTest.java](../../backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java)（186 行）在每次 `mvn test` 时强制校验 8 条规则：
1. `dev.workbench.*` 顶层包构成严格无环 DAG（**实测注意**：[BugEvidenceAssessmentService.java](../../backend/src/main/java/dev/workbench/evaluation/BugEvidenceAssessmentService.java) L3 在 `evaluation` 包内依赖了 `dev.workbench.bug.BugService`，因此 `bug` 包**严禁**反向依赖 `evaluation` 包！）；
2. `dev.workbench.domain..` 保持纯粹领域模型，零持久化/基础设施/Web 依赖；
3. `dev.workbench.framework..` 仅放无状态引擎契约与值对象，零业务包、`springframework.web` 与 `io.agentscope` 依赖；
4. `io.agentscope..` 仅允许 `infrastructure..`、`persistence.agentscope..`、`app..` 引用；
5. `@RestController` 严禁直接依赖 JPA Repository 或 Entity；
6. 主代码严禁使用 `@Lob`；
7. `HttpClient` / `OkHttpClient` 仅允许在 `dev.workbench.framework.outbound..` 创建；
8. `in-degree(dev.workbench.studio) == 0`。

### 2.2 40 个业务控制器与双库 Flyway 迁移约定

- **双库 Flyway 实测**：H2（`backend/src/main/resources/db/migration/`，`V1`–`V21`，大文本 `CLOB`）与 PostgreSQL（`backend/src/main/resources/db/migration-pg/`，`V1`–`V11`，大文本 `TEXT`）。
- **共性 DDL 约定**（对照 [V21__v7_handoff_context_attributions.sql](../../backend/src/main/resources/db/migration/V21__v7_handoff_context_attributions.sql)、[V11__v7_handoff_context_attributions.sql](../../backend/src/main/resources/db/migration-pg/V11__v7_handoff_context_attributions.sql) 与 `V1` 建表）：ID 列 `VARCHAR(36)`、UTC 时间戳 `VARCHAR(40)`、布尔列统一 `BOOLEAN DEFAULT FALSE NOT NULL`（如 `tasks.memory_enabled`）、表/索引统一 `IF NOT EXISTS`。

### 2.3 模型策略、候选确认链、出站探测与费用预算实测（全部 8 处入口）

逐文件排查后，后端所有模型模式解析、凭据探测与费用预算约束分布在以下 **8 处独立路径**，现状**缺少统一策略收口**：

| 序号 | 实码位置 | 现状行为实测 | 关键缺口与暗礁 |
|---:|---|---|---|
| 1 | [ModelProviderType.java](../../backend/src/main/java/dev/workbench/modelconnection/ModelProviderType.java) & [ModelConnectionService.java](../../backend/src/main/java/dev/workbench/modelconnection/ModelConnectionService.java)（L155–203, L303–345, L482–487） | ① 缺 `OLLAMA` 预设；② `list()` 仍在 `builtIns` 下发 `"mock"` 与 `"legacy-deepseek"`；③ `validate()` 强制 `apiKey.length >= 4`；④ **`testDraft()`（L303–345）绕过 `validate()` 自行组装探测对象**：新建草稿强要非空 Key，编辑已有连接草稿（`connectionId != null`）允许改写 `baseUrl` 并直接复用 `cipher.decrypt(row.getEncryptedApiKey())`！ | ① 无法免密保存/探测本地 Ollama；② **高危凭据泄露暗礁**：编辑已有云端连接草稿时若把 `baseUrl` 改为外部目标并留空 Key，会把原密文密钥发往新目标！ |
| 2 | [RunCreationService.java](../../backend/src/main/java/dev/workbench/orchestration/RunCreationService.java)（L86–106, L131） | 未传连接回退 `ModelMode.MOCK`、放行 `DEEPSEEK`；L131 禁止 `ModelMode.USER` 携带 `maxCostMicros` | 直接创建运行仍允许 `MOCK`/`DEEPSEEK` 且 BYOK 无法使用参考费用硬停 |
| 3 | [PlanCandidateConfirmationService.java](../../backend/src/main/java/dev/workbench/planning/PlanCandidateConfirmationService.java)（L83–106, L165, L218–229）& [PlanCandidateController.java](../../backend/src/main/java/dev/workbench/planning/PlanCandidateController.java)（L68–89） | **独立持久化路径**（真实路由为 `POST /api/plan-candidates/{id}/runs`，当前 `ConfirmRequest` 无 `maxReportedTokens` 字段）：① L84 缺 `modelMode` 默认 `"mock"`；② L89 `USER` 缺连接静默回退 `defaultConnectionId()`；③ L95/L224 节点 `FIXED` 策略可带独立 `modelMode`；④ L100 禁止 `USER_CONNECTION` 携带 `maxCostMicros` | 若只改 `RunCreationService`，从 H5 确认运行仍可绕开纯 BYOK 策略，且缺少与直接创建对等的 `maxReportedTokens` 与费用护栏 |
| 4 | [BlueprintLaunchService.java](../../backend/src/main/java/dev/workbench/studio/BlueprintLaunchService.java)（L457–481） | 节点解析 `FIXED` 覆写与 `taskMode`，放行 `MOCK`/`DEEPSEEK`（仅做 `requireLegacyKeyAccess()`），L478 对 `USER_CONNECTION` 调 `costs.requireBudgetPricing` | 蓝图启动路径须与直接创建/候选确认共用同一服务端模型与费用策略 |
| 5 | [RunForkService.java](../../backend/src/main/java/dev/workbench/planning/RunForkService.java)（L706–733）& [RunIterationService.java](../../backend/src/main/java/dev/workbench/orchestration/RunIterationService.java)（L256–279） | 两者未传 `modelMode` 时继承 `task.modelMode()`（历史 `MOCK` 运行分叉/迭代会继续跑 `MOCK`！）；`USER` 未传 `modelConnectionId` 时回退 `defaultConnectionId()`；放行 `DEEPSEEK` | 须明确对历史 `MOCK` 运行发起分叉/迭代时，若未显式覆写有效 BYOK/Ollama 连接，在生产策略下拒绝启动新运行 |
| 6 | [TaskIdeaController.java](../../backend/src/main/java/dev/workbench/planning/TaskIdeaController.java)（L17）& [TaskIdeaService.java](../../backend/src/main/java/dev/workbench/planning/TaskIdeaService.java)（L35–38, L64–73） | **`DraftMode` 枚举目前仅有 `LOCAL`、`DEEPSEEK`（无 `USER`！）**；非 `LOCAL` 时若未传 `modelConnectionId` 先回退 `defaultConnectionId()`，再回退宿主机密钥 `requireLegacyKeyAccess()` | 前端发 `mode: 'USER'` 当前会触发反序列化 400；必须扩展枚举 `DraftMode.USER` 并收紧 `DEEPSEEK` 宿主机回退 |
| 7 | [PlanCandidateGenerationService.java](../../backend/src/main/java/dev/workbench/planning/PlanCandidateGenerationService.java)（L136–157）& [PrivateAgentDraftService.java](../../backend/src/main/java/dev/workbench/privateagent/PrivateAgentDraftService.java)（L65–70） | 规划路由放行 `"DEEPSEEK"`；私有 Agent 思路生成草稿的 `MODEL` 模式在无默认连接时回退 `requireLegacyKeyAccess()` | 均须接入统一的 `allow-host-legacy-key` 禁用与显式连接校验 |
| 8 | [CostService.java](../../backend/src/main/java/dev/workbench/task/CostService.java)（L118–163, L316–339）、[ModelKind.java](../../backend/src/main/java/dev/workbench/domain/ModelKind.java)（L8）& [RunCostLimitEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/RunCostLimitEntity.java) | `run_cost_limits` 已有 `max_cost_micros`、`price_version_id`、`model_price_versions_json` 列；**注意 `ModelKind.USER_CONNECTION.code()` 真实值为 `"user-connection"`**，且 `CostService` 在冻结（L148–155）与运行期取价（L319–330）两处均按 `binding.model().code()` 读写并严格校验 `price.getModel().equals(model.code())` | 复用既有表落 BYOK 参考单价硬停时，新格式须按 `"user_connection:" + connectionId` 同步写入 `provider_price_versions.model` 与 `model_price_versions_json` 并在冻结/取价两处按连接键校验，同时保留对真实历史键 `"user-connection"` 的兼容回退 |

### 2.4 后端 RBAC 鉴权与过滤器真实基线（已按 `AuthenticationFilter` 修正）

> **v1.1 纠偏说明**：v1.0 调研仅扫描了 Controller 类而遗漏了前置过滤器 [AuthenticationFilter.java](../../backend/src/main/java/dev/workbench/auth/AuthenticationFilter.java)，导致误判 `/api/monitoring` 与 `/api/evaluations` 无保护。以下为逐行核验 `AuthenticationFilter` + `SecurityConfiguration` + 各 Controller 后的真实基线：

1. **已初始化实例（`auth.initialized() == true`）的第一道防线——`AuthenticationFilter.java`（L27–L39, L55–L88）**：
   - 未登录访问任何 `/api/**`（除 4 个 `PUBLIC` 路径）或 `/actuator/**` → **401 `AUTH_REQUIRED`**；
   - 已登录但角色非 `ADMIN` 访问以下前缀 → **直接被过滤器 L78 拦截返回 403 `ACCESS_DENIED`**（根本不进入 Controller）：
     `/api/audit`、`/api/monitoring`、`/api/system`、`/api/evaluations`、`/api/cost/`、`/api/admin/`、`/api/external-actions`、`/api/rag-embedding`、`/api/evaluation-datasets`；
   - `/actuator/**` 同时在 [SecurityConfiguration.java](../../backend/src/main/java/dev/workbench/auth/SecurityConfiguration.java) 锁定 `.hasRole("ADMIN")`。
2. **实测确认的两处真实 RBAC 缺口（不是无保护，而是边界错位）**：
   - **缺口 A（`/api/eval-lab` 漏在管理员前缀之外）**：`AuthenticationFilter.ADMIN_ONLY` **未包含 `/api/eval-lab`**，而 [EvalLabController.java](../../backend/src/main/java/dev/workbench/evaluation/EvalLabController.java) 仅对 `POST /hub/{packId}/download`（L93）与 `POST /hub/{packId}/import`（L101）做了 `requireAdmin()`，其余 `/api/eval-lab/**` 接口普通 `USER` 仍可直调，与 PRD §5.2 `/evaluations` 管理员专属定位不符；
   - **缺口 B（`GET /api/evaluations/bug-evidence` 与普通用户 Bug 运行页冲突）**：前端 [BugEvidencePanel.jsx](../../frontend/user-workbench/src/features/bug/BugEvidencePanel.jsx)（L55）在普通运行详情页调用 `GET /api/evaluations/bug-evidence?runId=...`，但该路径落在 `AuthenticationFilter` 的 `/api/evaluations` 管理员前缀下，导致**已初始化多用户模式下普通用户查看自己运行的 Bug 证据直接吃 403**；与此同时 [EvaluationController.java](../../backend/src/main/java/dev/workbench/evaluation/EvaluationController.java)（L82）未校验 `ownership.requireRun(runId)`。另需注意既有错误码契约：[OwnershipService.java](../../backend/src/main/java/dev/workbench/ownership/OwnershipService.java)（L75–78, L137–143）配合 [ApiExceptionHandler.java](../../backend/src/main/java/dev/workbench/app/ApiExceptionHandler.java)（L14–33）对**资源不存在返回 `404`**、对**他人已存在资源抛 `AccessDeniedException` 返回 `403`**。

### 2.5 Harness 核心引擎实测（真实门序、异步审批与 RAG 出站链）

1. **安全门网关真实执行顺序与语义（[ToolGateway.java](../../backend/src/main/java/dev/workbench/framework/tool/ToolGateway.java) L315–L490）**：
   - **实际执行顺序与证明对象**（严禁跨语义嫁接！）：
     1. `OWNERSHIP_AND_SCOPE`（L317）：运行归属与工作区范围；
     2. `TOOL_REGISTRY_GRANT`（L319）：工具版本命中节点授权工具集；
     3. `BUDGET_AND_LOOP`（L325）：**仅证明总工具调用额度、单工具调用额度与重复调用指纹防循环**，**不证明**「单次写入字节限额」；
     4. `validate.run()` → `ARGUMENT_SCHEMA`（L331–L339）：**当前在 `PATH_WHITELIST` 之前执行！**
     5. `scopeValidate.run()` → `PATH_WHITELIST`（L359–L394）：**注意 `status == "SKIP"` 当前覆盖两种完全不同的语义**——`scopeValidate == null`（工具无路径参数，不适用）与 `ARGUMENT_SCHEMA` 前置失败（L340–L345，未进入路径校验）；
     6. `RISK_ASSESSMENT`（L400）→ `DYNAMIC_APPROVAL`（L408）；
     7. `CANCEL_STATE`（L430）：**仅证明运行未被取消或暂停**，**不证明**「CAS 乐观锁校验通过」；
     8. `EDITED_ARGS_REVALIDATION`（L452，仅改参路径执行）→ `action.call()` / `editedAction.apply()`；
     9. `VERSION_GUARD`（L481）：**仅在捕获 `WorkspaceVersionConflict` 时写入 `DENY`**，成功时目前不产出通过记录；
     10. 尚不存在 `DECLARATIVE_SECURITY_HOOK`（`H1`）、`WRITE_BYTE_LIMIT`（`04` 写入字节限额）与 `POST_WRITE_VERIFY`（`08` 落盘后校验）；另据 [ToolContracts.java](../../backend/src/main/java/dev/workbench/framework/tool/ToolContracts.java)（L23），**`WORKSPACE_WRITE`、`PRIVATE_HTTP`、`MCP` 均归属 `ToolEffect.WRITE`**，故不能凭 `effect == WRITE && status == SUCCESS` 推算工作区文件原子落盘成功。
2. **人工审批提交与工作线程复验的异步断层（[ToolApprovalService.java](../../backend/src/main/java/dev/workbench/tool/ToolApprovalService.java) L118–L214、[ToolApprovalRequestEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/ToolApprovalRequestEntity.java) L37–L50 & `ToolGateway.java` L433–L475）**：
   - 当前 `POST /api/runs/{runId}/tool-approvals/{approvalId}/decision` 在 `decide()`（L173–L213）**仅校验 `editedArgsJson` 是合法 JSON 对象**，随即执行条件更新将审批单状态从 `PENDING` 变为 `APPROVED_WITH_EDITED_ARGS` 并返回 200；
   - `tool_approval_requests` 表当前有 `tool_spec_sha256` 与 `final_args_sha256`，**尚无保存批准时刻安全 Hook 规则集摘要的列**；工作线程醒来后无法识别规则热更新，且改参后未再执行 `H1` 与写入字节限额检查。
3. **运行期 RAG 向量外呼链与 W2 双请求实测（[BuiltInToolProviders.java](../../backend/src/main/java/dev/workbench/agent/BuiltInToolProviders.java) L91、[AgentToolProvider.java](../../backend/src/main/java/dev/workbench/framework/tool/AgentToolProvider.java) L17、[KnowledgeSearchTool.java](../../backend/src/main/java/dev/workbench/agent/KnowledgeSearchTool.java) L47/L72、[KnowledgeRagService.java](../../backend/src/main/java/dev/workbench/memory/knowledge/KnowledgeRagService.java) L228–229/L289–295、[WorkspaceKnowledgePanel.jsx](../../frontend/user-workbench/src/features/workspaces/WorkspaceKnowledgePanel.jsx) L63–72）**：
   - `AgentToolProvider.Scope` 当前仅含 `(workspaceId, authorizedPaths, scenario, locale, runId)`，**无运行期 RAG 授权位**；
   - `KnowledgeRagService.retrieve(workspaceId, query, limit)`（L228–229）转发到三参 `retrieveWithEvidence`，而 L294 只要管理员配了 `provider()` 就会直接调 `embedOne(provider, query)`；
   - **W2 重复计费暗礁**：前端 `WorkspaceKnowledgePanel.jsx`（L63–72）一次点击检索会用 `Promise.all` **并行发起 `/knowledge/search` 与 `/knowledge/xray` 两次请求**，两者均会触发一次 `embedOne` 向量计算！
   - [TaskEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/TaskEntity.java) 与 [TaskDefinition.java](../../backend/src/main/java/dev/workbench/domain/TaskDefinition.java) 当前仅含 `memoryEnabled`，尚无 `runtimeRagEnabled` 持久化字段。
4. **已核实可直接复用的后端利好基础**：
   - [MultiTierContextCompactor.java](../../backend/src/main/java/dev/workbench/control/MultiTierContextCompactor.java)（L70 `afterL1`、L96 `afterL2`）已实时算出分阶段 Token，仅待透出到 [ContextBreakdown.java](../../backend/src/main/java/dev/workbench/framework/context/ContextBreakdown.java) `CompactionDetail`；
   - [ModelInvocationEntity.java](../../backend/src/main/java/dev/workbench/persistence/entity/ModelInvocationEntity.java)（L8–L26）有 6 个自有业务列，适合 M4 追加 7 个可空缓存/前缀列（零 `@Lob`）；
   - [EvalCompareService.java](../../backend/src/main/java/dev/workbench/evaluation/EvalCompareService.java) 已有 `configDiff`、`fullyAttributable` 与 `EvalCompactionEvidence`，适合 M3 直接叠加多变量未分离守卫；
   - [KnowledgeController.java](../../backend/src/main/java/dev/workbench/memory/knowledge/KnowledgeController.java) 已暴露 `GET /api/workspaces/{workspaceId}/knowledge/xray`。

---

## 三、全仓 `MOCK` 与宿主机 `legacy-deepseek` 遗留点地图（文件明细 + 行为归类）

### 3.1 按可观察用户行为归类验收（区分文件数量与行为维度）

为避免仅数文件造成语义混淆（例如 `CostPricePanel.jsx` 并不创建运行，`PlanCandidateDialog.jsx` 同一文件内兼有新建移除与历史展示兼容），M1 验收按 **5 类可观察行为** 逐项验证：

| 可观察行为类别 | 对应前端文件（及精确行号） | M1 目标行为 |
|---|---|---|
| **1. 新建任务 / 想法整理 / 候选计划 / 蓝图 / 私有 Agent / 评测** | [modelConnections.js](../../frontend/user-workbench/src/api/modelConnections.js)（L18, 25）、[HomePage.jsx](../../frontend/user-workbench/src/features/tasks/HomePage.jsx)（L79）、[TaskComposer.jsx](../../frontend/user-workbench/src/features/tasks/TaskComposer.jsx)（L64, 158, 405, 407, 413, 584）、[TeachingPlaybooks.jsx](../../frontend/user-workbench/src/features/tasks/TeachingPlaybooks.jsx)（L22, 41, 56）、[TaskIdeaDialog.jsx](../../frontend/user-workbench/src/features/tasks/TaskIdeaDialog.jsx)（L35, 47, 49–50, 149, 281, 352–353, 508）、[PlanCandidateDialog.jsx](../../frontend/user-workbench/src/features/tasks/PlanCandidateDialog.jsx)（L41, 48, 171, 185, 198–199, 237, 352–353, 604–605）、[AgentDraftDialog.jsx](../../frontend/user-workbench/src/features/agents/AgentDraftDialog.jsx)（L44）、[ComponentDialog.jsx](../../frontend/user-workbench/src/features/agents/ComponentDialog.jsx)（L48, 118, 408）、[LaunchDialog.tsx](../../frontend/user-workbench/src/features/studio/LaunchDialog.tsx)（L71, 82, 195）、[StudioInspector.tsx](../../frontend/user-workbench/src/features/studio/StudioInspector.tsx)（L486）、[EvalRunDialog.jsx](../../frontend/user-workbench/src/features/evaluation/EvalRunDialog.jsx)（L50, 427） | **全部移除 `mock` 与 `legacy-deepseek` 下拉项及默认回退**；`TaskIdeaDialog` 默认 `LOCAL`（显式点击触发 `USER`）；`EvalRunDialog` 明确区分 BYOK 模型评测与离线纯规则断言；首页 3 张教学卡替换为只读真实标本 + 0-Key 解剖入口 |
| **2. 运行重试 / 迭代调改** | [RunIterationCard.jsx](../../frontend/user-workbench/src/features/runs/RunIterationCard.jsx)（L154） | 移除 `<MenuItem value="mock">`；若源运行为历史 `MOCK`，必须显式选择有效 BYOK/Ollama 连接后才可发起新一轮调改 |
| **3. 检查点分叉** | [CheckpointTimeTravelPanel.jsx](../../frontend/user-workbench/src/features/checkpoints/CheckpointTimeTravelPanel.jsx)（L21） | `MODEL_MODES` 移除 `'mock'`，仅保留沿用父运行（`''`，源为历史 `MOCK` 时须显式覆写）或覆写为 BYOK/Ollama（`'user'`） |
| **4. 管理员价格表默认占位（非运行创建）** | [CostPricePanel.jsx](../../frontend/user-workbench/src/features/workflows/CostPricePanel.jsx)（L7） | 初始 `model: 'mock'` 改为空串占位（`placeholder="deepseek-chat"`），防止管理员误发布 `mock` 价格条目 |
| **5. 历史 `MOCK` 运行/候选/评测只读回看（严禁破坏！）** | [labels.js](../../frontend/user-workbench/src/constants/labels.js)（L291）、[RunEvidencePanel.jsx](../../frontend/user-workbench/src/features/runs/RunEvidencePanel.jsx)（L315–316）、[EvalCaseDetailDrawer.jsx](../../frontend/user-workbench/src/features/evaluation/EvalCaseDetailDrawer.jsx)（L351, 571）、[PlanCandidateDialog.jsx](../../frontend/user-workbench/src/features/tasks/PlanCandidateDialog.jsx)（L276, 476 只读展示分支） | 100% 保留只读回看与中性灰「历史归档 · 只读 / 估算口径」标注 |

### 3.2 后端开关 `workbench.model.allow-mock-runs` 与 `allow-host-legacy-key` 激活范围

- **生产与本地默认配置（[application.properties](../../backend/src/main/resources/application.properties)）**：
  - `workbench.model.allow-mock-runs=false`
  - `workbench.model.allow-host-legacy-key=false`
  - 生产默认关闭验收：不覆写属性启动应用上下文，对所有创建/确认/蓝图/分叉/迭代接口传 `MOCK` 一律返回 `400 MODEL_CONNECTION_REQUIRED`，传 `DEEPSEEK` 一律返回 `400 HOST_LEGACY_KEY_DISABLED`。
- **后端存量测试激活机制**：
  - 新增 `backend/src/test/resources/application.properties`（或统一测试配置）显式声明 `workbench.model.allow-mock-runs=true`，保护依赖 `DemoModel` 的既有 264 个测试文件（如 [AuthenticatedEndToEndWorkflowAndEvalTest.java](../../backend/src/test/java/dev/workbench/orchestration/AuthenticatedEndToEndWorkflowAndEvalTest.java) L219）；
  - 专门新增 `ModelPolicyDefaultOffIntegrationTest`，使用 `@SpringBootTest(properties = {"workbench.model.allow-mock-runs=false", "workbench.model.allow-host-legacy-key=false"})` 显式验证生产默认关闭行为。

---

## 四、PRD v1.2 / 设计 v1.3 ↔ 现状代码缺口与高危暗礁总矩阵（严格对齐 PRD 分期）

| 编号 | 缺口 / 工程暗礁 | 严重度 | 现状代码实测依据 | 目标关闭方案 | 负责阶段（对齐 PRD） |
|---|---|---|---|---|---|
| **G1** | 前端 5 类行为仍可新建/回退 `MOCK` 与 `legacy-deepseek` | **阻断** | 见本文 §3.1 行为与文件明细 | 统一清零新建/重试/分叉/占位中的 `MOCK` 与 `legacy-deepseek`；保留 3+1 处历史只读兼容 | **M1** |
| **G2** | 后端 8 处模型入口未统一策略，候选确认链可绕过且 `DraftMode` 缺 `USER` | **阻断** | `RunCreationService`、`PlanCandidateConfirmationService:83,100,165`、`BlueprintLaunchService:457`、`RunForkService:706`、`RunIterationService:256`、`TaskIdeaService:35`、`PlanCandidateGenerationService`、`PrivateAgentDraftService:68` | 抽离统一 `ModelPolicyService` 管辖全部入口 + 节点覆写 + BYOK 有价/无价预算；`DraftMode` 增 `USER` | **M1** |
| **G3** | 缺失 `OLLAMA` 且 `testDraft` 绕过 `validate()` 存在换目标复用旧密文风险 | **阻断** | `ModelProviderType` 缺枚举；`ModelConnectionService.java:303-345,482-487` | 5 条路径共用 `resolveAndValidateEndpoint()`；换目标禁止复用旧密文；仅本机回环放行 Ollama 免密 | **M1** |
| **G4** | RBAC 边界错位：`/api/eval-lab` 未进管理员前缀，`bug-evidence` 误拦普通用户本人 | **阻断** | `AuthenticationFilter.java:27-39,78`、`BugEvidencePanel.jsx:55`、`EvaluationController.java:82`、`EvalLabController.java` | 前端挂 `<RequireAdmin>`；过滤器把 `/api/eval-lab` 纳入 `ADMIN_ONLY`，并设精确 `(GET, "/api/evaluations/bug-evidence")` 已认证例外 + Controller `ownership.requireRun(runId)` | **M1** |
| **G5** | 0-Key 只读真实录制标本尚不存在（须零逆向依赖） | **阻断** | 无 `dev.workbench.sample` 包与可追溯录制标本 | M1 基于现有已上线内核真实录制 `sample_84f` 与 `sample_79b_path_blocked`（带 `provenance` 元数据，M4 未上线字段诚实标未启用/未记录），M4 上线后增量升级录制 | **M1（M4 增量升级）** |
| **G6** | `frontendGuardrails.test.js:58` 拦截业务组件内浅底 `rgba(>=224)` | **高（暗礁）** | `frontendGuardrails.test.js:58` | 全部 Liquid Glass 表面/高光变量仅定义在 `src/theme/palettes.ts` & `workbenchTheme.ts` + `prefers-reduced-transparency` | **M1** |
| **G7** | `TopBar` 冗余只读模型胶囊 + 240px 实心侧栏与 `900px` 断点 | **中** | `TopBar.jsx:291-312`、`Sidebar.jsx` | 移除冗余胶囊；重构 56px 悬浮玻璃 Dock + 统一 `<760px` 5 标签底栏 | **M1** |
| **G8** | `ToolGateway` 现行门序与语义跟规范 `01–08 + H1` 不一致，缺结构化 `evidence` | **阻断** | `ToolGateway.java:316-490`（`ARGUMENT_SCHEMA` 在 `PATH_WHITELIST` 前，`BUDGET_AND_LOOP`/`CANCEL_STATE` 语义不同，`PATH_WHITELIST=SKIP` 双含义） | **M2** 升级 `GatewayCheck.evidence` 与新链路门序（`01–02 → H1槽位 → 03–08`），历史记录严格按原语义诚实展示，缺项标「未记录」；M4 接入真实 `H1` | **M2（M4 接入 H1）** |
| **G9** | `R5` 审批提交 200 与工作线程异步 `editedValidate` 脱节，改参后缺 `H1` 执行点 | **阻断** | `ToolApprovalService.java:173-214`、`ToolGateway.java:450-474` | **M2** 落「同步预检（保持 `PENDING` 可重提）+ 工作线程最终生效前兜底复验」双层契约，前端清晰区分已受理/复验通过/复验拒绝，M4 改参同步+执行双节点挂 `H1` | **M2（M4 接 H1）** |
| **G10** | 缺同平面 6 原语显微镜、7 对象无损深链与 `ContextBreakdown` 分阶段计量 | **高** | `RunDetailPage.jsx` 仅三档抽屉；`MultiTierContextCompactor.java:70,96` 未进 `CompactionDetail` | **M2** 交付 `MicroscopeOverlay` (`P1–P6`)、`R6` 时间轨与 `CompactionDetail` 增量透出 `tokensAfterL1`/`tokensAfterL2` | **M2** |
| **G11** | 工作区首次读取失败无快照 / 刷新失败持旧快照防假绿 + 跨工作区保存竞态 | **高** | `WorkspacesPage.jsx` 缺 5 态子态与跨工作区 `saveEpochRef` | **M3** 落 5 态互斥机（含首次失败无快照与刷新失败持旧快照双态）+ `Map<workspaceId, Map<filePath, DraftState>>` + CM6 `key` 隔离 | **M3** |
| **G12** | 运行期 RAG 未持久化/未透传授权位，且 W2 单击并行发双请求重复计费 | **阻断** | `TaskEntity` / `Scope` 无 `runtimeRagEnabled`；`KnowledgeRagService:228,294` 无条件 `embedOne`；`WorkspaceKnowledgePanel.jsx:63-72` 并行发 `/search`+`/xray` | **M3** 新增 `tasks.runtime_rag_enabled`（`V22`/`V12`）穿透至四参 `allowEmbedding`；旧三参默认 `false`；W2 单击收敛为单次 `/xray`（单击至多 1 次向量计算，未授权运行严格 0 次） | **M3** |
| **G13** | `⌘K` 与其他浮层叠开时缺多浮层焦点栈；`EvalCompareService` 缺多变量未分离判定；`/architecture` 缺 6 环节闭环 | **高** | `CommandPalette.tsx` 单一 `previousFocusRef`；`EvalCompareService.java` 缺四维混杂判定；`ArchitecturePage.jsx` 仅静态图谱 | **M3** 落 `overlayStack.ts`、`CONFOUNDED_MULTI_FACTOR` + `pp` 口径、`L1` 6 环节闭环与 `C1`/`C2`/`L2`/`A1`/`A2`/`S1`/`S2` | **M3** |
| **G14** | V11 必选原语（KV Cache 双账单、JIT Skills、计划三防线）与按需开关原语（声明式 `H1` Hook、深度=1 只读 Subagent） | **规划增量** | `model_invocations` 缺 7 缓存列；无 `subagent_ledger_entries`；无 `SecurityHookPort` | **M4** 同步提交 H2 `V23` + PG `V13`（0 `@Lob`），Hooks 与只读 Subagent 具备独立启用开关，并增量升级真实标本 | **M4** |

---

## 五、存量不可破坏资产清单（Dev & Review 共享红线）

1. **8 条 ArchUnit 铁律**（[ArchitectureGuardTest.java](../../backend/src/test/java/dev/workbench/architecture/ArchitectureGuardTest.java)），严禁在 `bug` 与 `evaluation` 之间制造循环依赖；
2. **双库 Flyway 同步纪律**：H2（`db/migration`）与 PostgreSQL（`db/migration-pg`）同频演进，零 `@Lob`，布尔列统一 `BOOLEAN DEFAULT FALSE NOT NULL`，新增分析列全可空兼容旧数据；
3. **11 条既有前端路由 + `/workspace -> /` + `* -> NotFound`** 路径与可达性不变；
4. **历史 `MOCK` 只读兼容路径**（`labels.js:291`、`RunEvidencePanel.jsx:315-316`、`EvalCaseDetailDrawer.jsx:351,571`、`PlanCandidateDialog.jsx:276,476`）完整保留；
5. **10 个 `src/components/` 安全薄封装组件**（零 XSS、非 HTML Tooltip、CM6 行尾/选区隔离、虚拟滚动）对外契约不变；
6. **`AuthGate` 换号缓存清零机制**（先 `cancelQueries` 再 `removeQueries` + `<Fragment key={publishedKey}>`）与 Cookie + `X-XSRF-TOKEN` 机制不变；
7. **`TopBar` 双区通知铃铛隔离计数**（`待我确认 /api/inbox` 与 `需关注任务` 严禁跨粒度相加）；
8. **前端质量门禁基线**：0 硬编码色、0 静态浅底 `rgba(>=224)`、0 CDN、1:1 中英 i18n（当前 2,527 对）、`/` 首屏 Vite chunk 0 引用 `editor`/`charts`/`markdown`。
