<div align="center">

# InsideAgent

### AI Agent 全透明工作台与 Harness 实验室 · 把黑盒多 Agent 系统的每一层拆开给你看

[English](./README.md) | **简体中文**

[![CI](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/Tests-1%2C377%20%E5%90%8E%E7%AB%AF%20%7C%20961%20%E5%89%8D%E7%AB%AF-success.svg)](#硬核工程与架构底座)
[![Java 21](https://img.shields.io/badge/Java-21-orange.svg)](https://openjdk.org/)
[![Spring Boot 3.5](https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg)](https://spring.io/projects/spring-boot)
[![React 19 + TS](https://img.shields.io/badge/React%2019-TypeScript-61dafb.svg)](https://react.dev/)
[![AgentScope](https://img.shields.io/badge/AgentScope-Java%202.0-blue.svg)](https://github.com/agentscope-ai/agentscope-java)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**别再只盯着黑盒命令行猜 AI 到底干了什么——无需 API Key，5 分钟本地跑起来，肉眼看懂现代多 Agent 内核。**  
开箱即可阅览可追溯的 **0-Key 真实引擎录制标本** 与 **单 Agent 6 环内核解剖**，在 **6 原语显微镜** 中拆解原始 Prompt、分阶段上下文压缩、**诚实双账单 KV Cache**、**JIT 渐进翻书 Skills**、**8 门 + H1 声明式安全 Hook** 与 **深度=1 只读 Subagent 双账本**，再通过 **BYOK 或本机 Ollama** 拖拽拼出你自己的多 Agent 工作流。

<br />

![InsideAgent 多 Agent DAG 执行图与玻璃盒透视](docs/images/readme/02-dag-flow.png)

</div>

---

## 这项目适合谁？

- **想真正看懂 AI Agent 原理的开发者 / 学生**：不想再看抽象概念 PPT？冷启动 **无需 API Key、零数据库写入、零外部调用** 即可打开真实引擎录制的可追溯只读标本，亲眼看到任务怎么拆 DAG、Prompt 与缓存怎么对齐、工具怎么过 8 道安全门、上下游怎么结构化交接。
- **想切入 AI 工程的 Java / 全栈工程师**：一套架构极其规整的 **Spring Boot 3.5 + React 19 + AgentScope** 实战工程，由 **8 条 ArchUnit 架构铁律** 与 **2,338 条自动化测试**（后端 `1,377` + 前端 `961`）守卫，源码可读、可改、可直接借鉴落地。
- **正在自研 Agent Harness / 内核的工程师**：直接对照源码与实证数据，拆解带 Tarjan SCC 成环与写集互斥校验的 DAG 调度、分阶段上下文压缩（`L0–L3`）、运行期显式授权的 Hybrid RAG（BM25 + `pgvector` + RRF）、**8 门 `ToolGateway` + 声明式安全 Hook `H1`**、Gate 5.5 两段式审批与 TOCTOU 复验、Git Worktree 沙箱以及多变量防混杂 A/B 评测。

---

## 为什么是 InsideAgent？（和其他工具的区别）

市面上大多工具要么追求**黑盒自动化效率**，要么只是**玩具 Demo**。InsideAgent 站在两者之间：**一座“零黑盒、可运行、证据诚实”的现代 AI Agent 入门与内核解剖实验室，同时本身也是一套安全可控的本地代码开发工作台。**

| 类别 | 代表产品 | 核心强项 | InsideAgent 的不可替代之处 |
| :--- | :--- | :--- | :--- |
| **黑盒编码 CLI / IDE** | Claude Code、Codex CLI、Cursor | 极致黑盒生产力；Prompt、压缩与安全判定不可见 | **100% 透明玻璃盒**：6 原语显微镜（`P1–P6`）、浮空液态玻璃检视片、诚实双账单 KV Cache、可下断点 |
| **低代码 / 云端平台** | Dify、Coze | 快速拖拽编排云端应用 | **本地优先 + 源码透明**：独立 Git Worktree 沙箱、本机回环 Ollama 与 BYOK 密文接入、零云端绑定 |
| **纯代码编排框架** | LangGraph、CrewAI | 面向 Python 的底层开发 SDK，无开箱学习界面 | **0-Key 可视化实验室 + 工作室**：可复现只读标本 + 6 环内核解剖 + 拖拽工作流工作室 |
| **InsideAgent** | *本仓库* | **5 分钟肉眼看透现代 Agent Harness 内核，再安全动手造自己的 Agent** | 绝不静默扣费（纯 BYOK/Ollama 策略、运行期 RAG 显式授权、Token/费用硬停护栏）与生产级工程底座 |

---

## 5 分钟免 Key 快速上手

### 方式一：交给你的 AI Coding Agent 一键部署（推荐）

如果你在用 **Antigravity、Claude Code、Cursor、Codex 或 Windsurf**，直接把下面这段话发给它：

```text
请帮我在本地克隆并启动开源项目 https://github.com/Qi-95827/inside-agent ：
1. 先检查本机是否具备 Java 21、Maven 3.9+、Node.js 20+ 与 Git（Docker Desktop 可选，仅模拟 Bug 容器验证时需要）；如缺少请提示我安装。
2. 将仓库克隆到本地干净目录。
3. 进入 `frontend/user-workbench/` 执行 `npm ci && npm run build` 构建前端。
4. 回到仓库根目录（`pom.xml` 所在目录）执行 `mvn spring-boot:run` 启动服务。
5. 等待服务在 `http://127.0.0.1:8088` 就绪后给我链接。全程不要写入或提交任何真实 API Key。
```

### 方式二：Docker 一键运行

```bash
git clone https://github.com/Qi-95827/inside-agent.git
cd inside-agent

docker build -t inside-agent .
docker run --rm -p 127.0.0.1:8088:8088 -v inside-agent-data:/app/data inside-agent
```

> 建议始终绑定 `127.0.0.1:8088:8088` 仅暴露本机回环；应用内 `LocalOriginFilter` 同步强制校验 `Host` 与 `Origin`。

### 方式三：本地源码启动

**环境要求**：Java 21 · Maven 3.9+ · Node.js 20+ · Git

```powershell
cd frontend/user-workbench
npm ci
npm run build
cd ../..
mvn spring-boot:run
```

浏览器打开 **http://127.0.0.1:8088** → 初始化本地管理员账号 → 零费用直接打开首页 **0-Key 真实引擎只读标本**（`sample_84f_bubble_sort` 四节点并行 DAG + 只读 Subagent 双账本、`sample_79b_hook_blocked` H1 安全拦截、`sample_79b_path_blocked` 路径拦截）与 **单 Agent 6 环内核解剖**。

需要发起真实模型运行时，直接在首页轻浮层或 **「设置 → 模型与 API Key」** 接入云端 **BYOK**（AES-256-GCM 密文存储）或本机免密 **Ollama**：
- 生产默认在全部 8 处后端模型入口**关闭隐式 `MOCK` 与宿主兜底 Key**，彻底杜绝静默代跑或意外扣费。
- 打开连接面板、切换选项卡、保存连接均**零网络探测**，只有你显式点击「手动测试连接」才外呼。
- 每个 BYOK 连接支持独立冻结参考单价（`user_connection:<id>`）、配置 Token/费用硬停护栏，并按任务显式控制运行期 RAG 向量检索外呼。

#### 按需开启 V11 高级安全与子分队原语（默认关闭，独立开关）

```powershell
# 按需开启声明式安全 Hook (H1) 与深度=1 只读 Subagent
mvn spring-boot:run "-Dspring-boot.run.arguments=--workbench.security.hooks.enabled=true --workbench.subagent.readonly.enabled=true"
```

---

## 沿着一条真实运行，肉眼看透现代 AI Agent 的 6 大层次

InsideAgent 已全面升级为 **瓷白浅 × 深空暗 双主题液态玻璃界面**（5 图标悬浮 Dock、灵动岛阶段切换、`>=760px` 右侧永不掉底浮空检视片）与同平面 **6 原语全览显微镜（`P1–P6`）**：

### 1. 0-Key 冷启动标本与原地 30 秒接入模型
冷态零密钥即可阅览脱敏且带完整 `provenance` 溯源字段的只读录制标本（0 写库、0 外呼）；也可原地接入 BYOK 或本机 Ollama，配合规划/执行独立选型、写集白名单与 Token/费用硬上限发起真实运行。

![InsideAgent 首页与冷启动入口](docs/images/readme/01-workbench-home.png)

### 2. 多 Agent DAG、断点暂停与深度=1 只读 Subagent 子舱
任务在 React Flow 空间画布上实时呈现上下游依赖、节点状态、安检灯条、交接光点脉冲与红色断点；开启只读子分队开关后，可在父节点下展开虚线隔离的 **深度=1 只读 Subagent** 子舱（物理移除写工具与二次派发工具、共享运行控制与费用账本、支持父线程取消/中断场景下的单条账本幂等对账）。

### 3. 结构化交接信封与 6 原语无缝往返（`P1–P6`）
告别黑盒文本拼接。每次上下游交接封装为结构化信封并明示 4 项平台校验（直接上游依赖匹配、实例与尝试归属、工具与文件证据随行、下游入库回执）；舞台上的 7 类对象（节点、交接边、修订回边、工具调用、模型调用、检查点、时间轨 Span）均可一键钻入对应原语，按 `Esc` 精准还原视口与焦点。

![结构化交接信封与 PASS 判定标准](docs/images/readme/03-glassbox-handoff.png)

### 4. 模型 I/O、诚实双账单 KV Cache 与分阶段上下文压缩
同平面拆解 `SYSTEM / USER / ASSISTANT / TOOL` 完整载荷、流式思考链、**分阶段 `L0–L3` 上下文压缩**（分别记录 `tokensAfterL1` 与 `tokensAfterL2`），以及 **KV Cache 诚实双账单**：
- **账单 A（厂商缓存回报）**：仅采信服务商显式返回的缓存命中/未命中/写入量；未上报时诚实显示 `UNREPORTED` / `null`，绝不用 SDK 默认 `0` 或本地估算冒充。
- **账单 B（本地 4 块前缀诊断）**：按系统提示、冻结记忆快照、工具列表、对话上下文 4 块计算确定性前缀 SHA-256、命中率与精确断层块索引。

![模型调用与 KV Cache 诚实双账单透视](docs/images/readme/04-glassbox-llm.png)

### 5. 8 道 `ToolGateway` 安检门、声明式 `H1` Hook、Gate 5.5 与 JIT 渐进翻书
所有内置工具、私有文件/HTTP 工具与 MCP 工具统一穿过有序安检流水线：
`01 授权工具集 → 02 路径白名单 → H1 声明式安全 Hook → 03 参数 Schema → 04 字节限额 → 05 CAS 版本守卫 → 06 风险分级与 Gate 5.5 动态审批 → 07 原子落盘回执 → 08 落盘后重读校验`
- **声明式安全 Hook `H1`**（`config/security-hooks.yaml`）：零 Shell / 零 SpEL 白名单匹配原语、加载期 Glob 预编译校验（非法即 fail-closed）、`HARD_DENY` 前后跨拦截边界工作区快照比对、单射无碰撞 v2 规则摘要跨审批与执行期强绑定。
- **Gate 5.5 两段式审批**：改参先做无副作用同步预检（失败保持 `PENDING` 可重提），唤醒后执行期再做二次授权与 TOCTOU CAS 复验。
- **JIT Skills 按需翻书（`read_skill_manual`）**：首轮只发轻量技能索引卡、需要时再翻阅正文；用户私有技能正文强制包裹于防前缀逃逸的 `<untrusted_skill_playbook>` 不可信边界内。

![Agent 装配配方与工具权限漏斗](docs/images/readme/05-glassbox-assembly.png)

### 6. 单 Agent 6 环内核解剖闭环与实时架构 X 光
进入 **架构图谱（`/architecture`）**，按 `01 入场装配 → 02 记忆与检索 → 03 上下文减负 → 04 发送大模型 → 05 行动拦截 → 06 交付与演进` 逐环跳转最新真实运行或 `sample_84f_bubble_sort` 标本的对应证据，或切到 **实时 X 光** 点亮后端真实模块调用次数与耗时。

![单 Agent 六环节内核解剖](docs/images/readme/09-architecture-xray.png)

---

## 全站创作、工作区与评测闭环（M1–M4 已全部落地）

- **私有 Agent 工坊（`/agents`）**：可视化创建并版本化发布 Markdown **Skill**、只读 **Tool** 与 **私有 Agent**，编辑前实时呈现 4 层工具权限漏斗预览。
- **拖拽式多 Agent 工作流工作室（`/studio`）**：支持手柄拖拽与画布内键盘连边、有界反思回边，并接入 **计划三道防线**（有界单次 JSON 围栏修复、迭代 Tarjan SCC 成环检测含自环且不误报下游非环边、规范化路径并行写集互斥校验）。
- **工作区变更中心（`/workspaces`）**：独立 **Git Worktree** 沙箱、区分“首次加载无快照失败”与“刷新失败持旧快照警示”双态、按 `(workspaceId, path)` 严格代际隔离的 CodeMirror 6 编辑器与 409 磁盘 Diff 恢复，以及单请求 `/knowledge/xray` 混合检索透视与运行期 Embedding 出站门控。
- **异常优先监控、时间轨与四元归因评测（`/monitoring`、`/runs`、`/evaluations`）**：全时间窗异常优先分诊队列、7 泳道 Apache ECharts 甘特时间轨、Checkpoint 与 What-If 分叉（完整继承 BYOK 预算上限）、`⌘K` 多浮层焦点栈，以及 **L3 四元归因多变量守卫**（同时变化时强制提示混杂且按百分点 `pp` 呈现差值）。

---

## 已封板演进里程碑（M0 – M4 全量交付完成）

现代 Agent Harness **9 大核心子系统** 与 **V10 / V11 轻量内核原语** 已全部完成开发、全量门禁实跑与独立静态评审封板：

| # | 现代 Agent 核心子系统 | 已落地核心能力 | 状态 |
|---|---|---|---|
| **01** | **节点装配与 JIT 技能翻书** | 4 层权限漏斗、`SkillCatalogIndex` + `read_skill_manual` 渐进加载、防标签逃逸 `<untrusted_skill_playbook>` 边界 | **已封板（M1–M4）** |
| **02** | **模型调用与 KV Cache 双账单** | 8 入口 BYOK/Ollama 策略、按连接冻结参考价、厂商账单 A（诚实 `UNREPORTED`）+ 本地 4 块前缀诊断账单 B | **已封板（M1–M4）** |
| **03** | **DAG 调度、计划三防线与只读子分队** | Tarjan SCC 成环 + 写集互斥校验、结构化交接信封、按需深度=1 只读 Subagent 与单条幂等结算对账双账本 | **已封板（M2–M4）** |
| **04** | **上下文生命周期与分阶段压缩** | `L0–L3` 压缩与 `tokensAfterL1` / `tokensAfterL2` 分段计量、L1 产物隔离回读 | **已封板（M2）** |
| **05** | **长期记忆与运行期授权 Hybrid RAG** | 冻结记忆进入前缀第 2 块、按任务持久化的 `runtime_rag_enabled` 出站零外呼守卫、单请求 BM25 + `pgvector` + RRF 透视 | **已封板（M3–M4）** |
| **06** | **8 门 `ToolGateway` 与声明式 `H1` Hook** | 全入口（内置/私有/MCP）有序 `01–02 → H1 → 03–08`、原子 `RuleSnapshot` + v2 无碰撞摘要、Gate 5.5 两段式审批与 TOCTOU 复验 | **已封板（M2–M4）** |
| **07** | **工作区隔离与变更交付中心** | Git Worktree 隔离、代际隔离 CodeMirror 6 编辑器与 409 磁盘 Diff、提交前复查与人工交付步进器 | **已封板（M3）** |
| **08** | **人在回路与断点时间旅行** | 浮空审批条、节点断点、检查点快照、继承预算的 What-If 分叉、跨运行待办收件箱与 `⌘K` 焦点栈 | **已封板（M1–M3）** |
| **09** | **观测、6 环解剖与四元归因评测** | 单 Agent 6 环解剖闭环、全时间窗异常优先监控、7 泳道时间轨、OTel Trace 与 L3 多变量防混杂 A/B 评测 | **已封板（M2–M3）** |

```mermaid
flowchart LR
    M0["M0 · 设计与架构封板\nPRD v1.2 · 交互视觉 v1.3 · 28 张 Figma\n现状调研 v1.3 · 技术详设 v1.4.1"]
    M1["M1 · 门面与模型收口（0 DDL）\n液态玻璃底座 · RBAC · 8 入口 BYOK/Ollama\n0-Key 可复现只读标本"]
    M2["M2 · 玻璃盒封神（0 DDL）\n浮空检视片 · P1–P6 显微镜\n8 门证据链 · Gate 5.5 · 分阶段压缩"]
    M3["M3 · 全站统一（H2 V22 / PG V12）\n运行期 RAG 门控 · 工作区变更中心\n6 环解剖 · L3 四元归因 · ⌘K 焦点栈"]
    M4["M4 · V11 轻内核原语（H2 V23 / PG V13）\nKV Cache 双账单 · JIT 翻书 · 计划三防线\n声明式 H1 Hook · 深度=1 只读 Subagent"]

    M0 --> M1 --> M2 --> M3 --> M4
```

---

## 硬核工程与架构底座

<details>
<summary><strong>点击展开：分层包结构、8 条 ArchUnit 守卫、全量测试基线（后端 1,377 + 前端 961）与文档索引</strong></summary>

### 实测工程基线（本地全量门禁与 CI 持续守卫）
- **后端全量测试（`mvn clean test`）**：**1,377 用例 / 0 失败 / 0 错误**（19 条环境条件跳过）+ **8 条 ArchUnit 架构守卫**（`ArchitectureGuardTest`：顶层包零循环、纯净 `domain`/`framework`、AgentScope SDK 严格隔离、主代码零 `@Lob`、Controller 零 JPA 依赖、统一出站防 SSRF、`studio` 零入度）+ **13/13** 标本可复现与一致性核验。
- **前端五道门禁**：`format:check` / `lint`（0 error）/ `typecheck` / **132 测试文件 · 961 用例全绿** / `vite build`（4,923 模块），首屏包对重型模块（`charts`/`editor`/`markdown`/`evaluation`/`run-detail`）静态引用为 **0**，中英词条 **2,830 : 2,830** 严格 1:1。
- **双库迁移**：Flyway **H2 `V1 ~ V23`**（默认零配置单机库）+ **PostgreSQL 16 + `pgvector` `V1 ~ V13`**（`V23` 与 `V13` 字节级一致；PG 实库升级测试通过 `WORKBENCH_PG_TEST` 环境变量门控）。

```powershell
# 运行本地全量验证
mvn clean test

cd frontend/user-workbench
npm run format:check
npm run lint
npm run typecheck
npm test -- --run --maxWorkers=2
npm run build
```

### 核心代码分层
```text
frontend/user-workbench/   React 19 · TypeScript · Vite 6 · MUI · @xyflow/react · ECharts · CodeMirror 6
backend/src/main/java/
  dev.workbench.domain          纯领域枚举与值对象（零持久化/Web 依赖）
  dev.workbench.framework       纯契约、ToolGateway(8 门 + H1 槽位)、PromptPrefixAnalyzer、SkillManual、JsonLeafMasker、OutboundUrlGuard
  dev.workbench.infrastructure  AgentScope Java 2.0.4、ControlledModel(双账单缓存)、BYOK/Ollama/Embedding 适配、安全 MCP 与 pgvector
  dev.workbench.orchestration   64 槽分段锁、WorkflowScheduler 并行 DAG、反思环、断点、迭代与 ReadOnlySubagentRunner
  dev.workbench.planning        想法整理、计划三道防线（Tarjan SCC + 规范写集）与 What-If 分叉
  dev.workbench.tool            DeclarativeSecurityHookEngine (H1) 与 ToolApprovalService (Gate 5.5 两段式审批)
  dev.workbench.sample          0-Key 可复现只读录制标本目录与只读端点
  dev.workbench.control         L0–L3 分阶段上下文压缩与 L1 产物隔离回读
  dev.workbench.memory          分层长期记忆与运行期显式授权 Hybrid RAG（BM25 + pgvector + RRF）
  dev.workbench.privateagent    版本化私有 Skill、只读 Tool 与私有 Agent
  dev.workbench.studio          独立可视化多 Agent 工作流工作室（入度为 0）
  dev.workbench.inbox           跨运行待审批、待补充与 Git 交付全局待办收件箱
  dev.workbench.observability   SSE 真流式事件、全时间窗异常优先监控、5 步故障诊断与 Prometheus 指标
  dev.workbench.timeline        7 泳道甘特、Checkpoint 分叉、实时架构 X 光、OTel/外部 Trace 与 L3 四元归因评测
backend/src/main/resources/
  config/security-hooks.yaml    默认 H1 声明式安全 Hook 规则集（零 Shell / 零 SpEL）
  samples/                      可复现脱敏 0-Key 引擎录制标本（sample_84f 与 sample_79b）
  prompts/ & prompts/en/        中英镜像外置 Agent / Skill / 规划 Prompt 与工具契约
  db/migration/                 Flyway H2 迁移（V1 ~ V23）
  db/migration-pg/              Flyway PostgreSQL 16 + pgvector 迁移（V1 ~ V13）
```

### 文档导航
- **[产品需求文档 PRD v1.2](docs/产品文档/InsideAgent_全透明工作台与Harness平台_PRD.md)** · **[交互与视觉设计规范 v1.3](docs/产品文档/InsideAgent_交互与视觉设计文档.md)** · **[Figma 审校交付记录 v2.3](docs/产品文档/InsideAgent_Figma设计审校与交付记录.md)**
- **[现状代码基线与缺口调研报告 v1.3](docs/架构设计/InsideAgent_现状代码基线与缺口调研报告.md)** · **[M1–M4 技术架构与详细设计文档 v1.4.1](docs/架构设计/InsideAgent_技术架构与详细设计文档_M1-M4.md)**
- **[完整文档中心](docs/README.md)** · **[产品需求与技术架构总览](docs/项目总览_产品需求与技术架构.md)**
- **[生产级 Agent 安全边界与兼容性设计指南](docs/架构设计/生产级Agent安全边界与兼容性设计指南.md)**
- **[PostgreSQL 16 + pgvector 部署指南](docs/开发记录/PGVector切换与部署指南.md)** · **[外部 Agent Trace 接入与 OTel 指南](docs/交接/外部Agent_Trace接入指南_2026-11-26.md)**

</details>

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。如果 **InsideAgent** 帮你第一次真正看清了 AI Agent 内部是怎么运转的，欢迎点个 **Star** 支持！
