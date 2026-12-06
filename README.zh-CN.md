<div align="center">

# InsideAgent

### AI Agent 透明入门工作台 · 把黑盒多 Agent 系统的每一层拆开给你看

[English](./README.md) | **简体中文**

[![CI](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/Tests-1%2C164%20%E5%90%8E%E7%AB%AF%20%7C%20801%20%E5%89%8D%E7%AB%AF-success.svg)](#硬核工程与架构底座)
[![Java 21](https://img.shields.io/badge/Java-21-orange.svg)](https://openjdk.org/)
[![Spring Boot 3.5](https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg)](https://spring.io/projects/spring-boot)
[![React 19 + TS](https://img.shields.io/badge/React%2019-TypeScript-61dafb.svg)](https://react.dev/)
[![AgentScope](https://img.shields.io/badge/AgentScope-Java%202.0-blue.svg)](https://github.com/agentscope-ai/agentscope-java)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**别再只盯着黑盒命令行猜 AI 到底干了什么——无需 API Key，5 分钟本地跑起来，肉眼看懂现代多 Agent 内核。**  
像用 IDE 调试代码一样给 Agent 下断点、拆解原始 Prompt 与上下文压缩、核对结构化交接与 6.5 道安全安检门，再亲手拖拽拼出你的私有 Agent 工作流。

<br />

![InsideAgent 多 Agent DAG 执行图与玻璃盒透视](docs/images/readme/02-dag-flow.png)

</div>

---

## 这项目适合谁？

- **刚想初步了解 AI Agent 的开发者 / 学生**：不想再看干巴巴的概念 PPT？内置 **3 套免 API Key 教学剧本**，零费用跑通真实多 Agent 流水线，亲眼看到任务怎么拆 DAG、Prompt 长什么样、工具怎么被拦截、上下游怎么交接。
- **想切入 AI 工程的 Java / 全栈工程师**：一套架构极其规整的 **Spring Boot 3.5 + React 19 + AgentScope** 实战项目，由 **9 条 ArchUnit 架构铁律** 与 **1,965 条自动化测试**守卫，源码可读、可改、可直接借鉴落地。
- **正在自研 Agent Harness / 内核的工程师**：直接对照源码与真实运行证据，拆解 DAG 调度、四级上下文压缩、Hybrid RAG（BM25 + `pgvector` + RRF）、6.5 道 `ToolGateway` 安检门、Git Worktree 沙箱与逐题可归因 A/B 评测。

---

## 为什么是 InsideAgent？（和其他工具的区别）

市面上大多工具要么追求**黑盒自动化效率**，要么只是**玩具 Demo**。InsideAgent 站在两者之间：**一座“零黑盒、可运行”的现代 AI Agent 入门与内核解剖实验室，同时本身也是一套安全可控的本地代码开发工作台。**

| 类别 | 代表产品 | 核心强项 | InsideAgent 的不可替代之处 |
| :--- | :--- | :--- | :--- |
| **黑盒编码 CLI / IDE** | Claude Code、Codex CLI、Cursor | 极致黑盒生产力；Prompt、压缩与安全判定不可见 | **100% 透明玻璃盒**：每一帧 Prompt、工具 Schema、压缩前后对比与安检判定全公开、可下断点 |
| **低代码 / 云端平台** | Dify、Coze | 快速拖拽编排云端应用 | **本地优先 + 源码透明**：无云端绑定、独立 Git Worktree 沙箱隔离，连后端模块怎么跑都有实时 X 光 |
| **纯代码编排框架** | LangGraph、CrewAI | 面向 Python 的底层开发 SDK，无开箱学习界面 | **免 Key 零门槛入门 Starter**：3 套教学剧本开箱即跑 + 拖拽工作流工作室 + 架构 X 光联动 |
| **InsideAgent** | *本仓库* | **5 分钟肉眼看透现代 Agent 内部原理，再安全动手造自己的 Agent** | 免 Key 入门、三模型严格隔离零意外扣费、生产级工程底座 |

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
npm ci && npm run build
cd ../..
mvn spring-boot:run
```

浏览器打开 **http://127.0.0.1:8088** → 初始化本地管理员账号 → 直接点击首页 **3 套免 Key 教学剧本**体验全链路透视。  
需要调用真实大模型时，前往 **「设置 → 模型与 API Key（BYOK）」** 添加自己的密钥（AES-256-GCM 密文存储；**整理、规划、执行三类模型严格解耦**，首次打开想法整理或计划草稿默认走零外呼本地规则，绝不静默扣费）。

---

## 沿着一条真实任务，肉眼看透 AI Agent 内部 6 大层次

无需配置任何 API Key，跟着下面 6 个视角就能把现代多 Agent 的核心机理彻底看明白：

### 1. 零门槛起步：免 Key 教学剧本与可控任务发起
支持通用、需求、设计、代码、测试、模拟 Bug 6 类任务入口；内置 **3 套免 Key 教学剧本**（多视角分工交接、断点单步观察、`ToolGateway` 安全拦截），点一下就能跑通完整多 Agent 流水线。

![InsideAgent 首页与免 Key 教学剧本](docs/images/readme/01-workbench-home.png)

### 2. 全局脉络：多 Agent DAG、断点暂停与实时安检/交接脉冲
任务在 React Flow 画布上实时呈现上下游依赖、节点状态、**实时安检灯条**与**交接光点脉冲**；支持在任意节点打上**红色断点**，像调试代码一样在开工前暂停观察上下文。页面支持 **简洁使用 → 过程透视 → 工程调试** 三档渐进视角与 **浅色 / 深色 / 跟随系统** 三态主题。

### 3. 看懂多 Agent 怎么防幻觉交接：结构化交接信封与「怎么算 PASS？」
告别黑盒文本拼接。每次上下游交接都封装为**结构化交接信封**，明示 4 项平台校验（直接上游依赖匹配、实例与尝试归属、工具与文件证据随行、下游入库回执）——点开 **「查看判定标准」** 就能看懂每道防线为何 `PASS` 或 `SKIP`。

![结构化交接信封与 PASS 判定标准](docs/images/readme/03-glassbox-handoff.png)

### 4. 看透模型真相：完整 Prompt、`tool_calls`、ReAct 泳道与上下文压缩
宽屏玻璃盒直接摊开发给大模型的每一条按角色分色的 `SYSTEM / USER / ASSISTANT / TOOL` 消息、工具 JSON Schema、原始回复、流式思考链与 **L0–L3 四级上下文压缩**前后对照，所有载荷在落库前经 JSON 叶子级敏感脱敏。

![模型 I/O 完整 Prompt 与工具调用透视](docs/images/readme/04-glassbox-llm.png)

### 5. 看懂安全边界：Agent 装配配方与工具权限漏斗
一眼看清每个节点如何“诞生”：角色版本、模型、Skill、上下文来源，以及平台硬控制的 **「工具权限漏斗」**——绿色为已放行工具，红色锁条明确标出**被安全边界裁剪掉的内置/MCP 工具与原因**，运行时配合 **6.5 道 `ToolGateway` 安检门** + Gate 5.5 高危人工审批兜底。

![Agent 装配配方与工具权限漏斗](docs/images/readme/05-glassbox-assembly.png)

### 6. 上帝视角联动：动态实时架构 X 光图
切到 **架构图谱 → 实时 X 光**，选中刚跑完的运行，系统会点亮本次真实经过的后端引擎模块、叠加真实调用次数与耗时，支持步进回放并一键跳回对应节点的玻璃盒证据——彻底打通“页面现象”和“后端代码模块”。

![动态实时架构 X 光图](docs/images/readme/09-architecture-xray.png)

---

## 从「看懂 Agent」到「亲手造 Agent」（已全部落地）

除了看懂原理，InsideAgent 已完整落地 **V7 + V9 创作与工程闭环**：

- **私有 Agent 工坊（`/agents`）**：可视化创建、版本化发布 Markdown **Skill**、只读 **Tool** 与**私有 Agent**，保存前实时预览工具权限漏斗。
- **拖拽式多 Agent 工作流工作室（`/studio`）**：把内置角色与私有 Agent 拖上画布连线（支持手柄拖拽与键盘连边、反思回边、写集冲突/成环实时校验），自动继承交接校验、6.5 道安检门与费用熔断。
- **隔离工作区与安全交付（`/workspaces`）**：代码任务全程在独立 **Git Worktree** 中执行，内置 CodeMirror 6 编辑器与差异审阅、人工审批后本地提交/推送/合并。
- **时间轴、分叉调试与评测闭环（`/runs` & `/evaluations`）**：7 泳道 Apache ECharts 甘特时间轴、Checkpoint 状态快照与 What-If 分叉重跑、5 步自动化故障诊断、跨运行全局待办收件箱、OTel/Glass-Box Trace 导出，以及 **Eval Lab v2** 六维能力雷达与逐题可归因 A/B 压缩对照。

---

## 下一步演进：现代 Agent Harness 9 大子系统实验室（V10 – V11）

我们**不做臃肿的云端重型 IDE**，而是持续打磨成**最清爽、最诚实、零黑盒的现代 Agent Harness 入门示范与解剖台**：

| # | 现代 Agent 核心子系统 | 帮你彻底看懂什么问题 | 当前状态与规划 |
|---|---|---|---|
| **01** | **节点装配与技能来源** | 这一步谁上场？配了哪些工具、哪些被硬裁剪？ | 已落地 · **V11**：补 Skills 按需渐进加载（先看目录、需要再翻正文） |
| **02** | **模型调用与前缀缓存账单** | 发给模型的完整上下文有多大？前缀稳不稳定、缓存省了没？ | 已落地 · **V11**：补前缀稳定度对照 + 厂商缓存 Token 诚实双列观测 |
| **03** | **DAG 调度、防呆与交接** | 多 Agent 谁接谁的棒？死循环或超预算怎么停？ | 已落地 · **V10**：专题定位入口 · **V11（可选）**：极简只读 Subagent 示范 |
| **04** | **上下文生命周期与压缩** | 对话变长时怎么瘦身（`L0–L3`）？卸掉的原文还能找回吗？ | 已落地 · **V10 明星展台 ①**：2 分钟看懂的**上下文压缩显微镜** + 纯前端窗口滑块 |
| **05** | **长期记忆与知识库检索** | 历史冻结记忆和实时混合检索（BM25+向量+RRF）有什么区别？ | 已落地 · **V10 明星展台 ②**：**记忆与 RAG 透视台** + 免 Key Top-K 小实验 |
| **06** | **工具安全网关与隔离沙箱** | AI 想改文件或调 MCP 时，靠什么挡住越权和高危操作？ | 已落地 · **V10**：真实阻断案例入口 · **V11（可选）**：声明式安全 Hook |
| **07** | **工作区隔离与交付审阅** | AI 改代码会不会弄乱主分支？交付前怎么核对差异？ | 已落地（独立 Git Worktree + CodeMirror 差异审阅） |
| **08** | **人在回路与断点时间旅行** | 审批、断点、补参、接手、检查点与 What-If 分叉如何配合？ | 已落地（含 V9 全局待办收件箱） |
| **09** | **观测、诊断与评测飞轮** | 跑挂了怎么一句话定位？改完策略怎么靠 A/B 证明真的变好了？ | 已落地（7 泳道甘特 + 5 步诊断 + 实时 X 光 + Eval Lab v2） |

```mermaid
flowchart LR
    NOW["已封板（V0–V9）\n全链路玻璃盒运行内核 + 私有 Agent & 拖拽工作室\n+ 三档视角 / 双主题 / ECharts / 费用安全防呆"]
    V10["下一站 · V10（纯前端 · 零数据库迁移）\n9 大核心子系统专题展台\n上下文压缩显微镜 & 记忆/RAG 透视台\n运行现场 ↔ 原理展台双向精准往返"]
    V11["再下一站 · V11（极轻量现代内核原语）\n前缀缓存观测 + Skills 按需渐进加载\n+ 有界 JSON 围栏修复（+ 可选安全 Hook / 只读 Subagent）"]

    NOW --> V10 --> V11
```

---

## 硬核工程与架构底座

<details>
<summary><strong>点击展开：分层包结构、9 条 ArchUnit 守卫、全量测试基线（后端 1,164 + 前端 801）与文档索引</strong></summary>

### 实测工程基线（GitHub Actions CI 持续守卫）
- **后端全量测试（`mvn test`）**：**1,164 用例 / 0 失败 / 0 错误**（19 条环境条件跳过）+ **9 条 ArchUnit 架构守卫**（`ArchitectureGuardTest`：顶层包零循环、纯净 `domain`/`framework`、SDK 严格隔离、主代码零 `@Lob`、Controller 零 JPA 依赖、统一出站防 SSRF）。
- **前端五道门禁**：`format:check` / `lint`（0 error 0 warning）/ `typecheck` / **109 测试文件 · 801 用例全绿** / `vite build`，中英词条 **2,527 : 2,527** 严格 1:1。
- **双库迁移**：Flyway **H2 `V1 ~ V21`**（默认零配置单机库）+ **PostgreSQL 16 + `pgvector` `V1 ~ V11`**。

```powershell
# 运行本地全量验证
mvn test

cd frontend/user-workbench
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

### 核心代码分层
```text
frontend/user-workbench/   React 19 · TypeScript · Vite 6 · MUI · @xyflow/react · ECharts · CodeMirror 6
backend/src/main/java/
  dev.workbench.domain          纯领域枚举与值对象（零持久化/Web 依赖）
  dev.workbench.framework       纯契约、ToolGateway(6.5 门)、JsonLeafMasker、OutboundUrlGuard
  dev.workbench.infrastructure  AgentScope Java 2.0.4、BYOK/Embedding 适配、安全 MCP 与 pgvector
  dev.workbench.orchestration   64 槽分段锁、统一 WorkflowScheduler 并行 DAG、反思环、断点与多轮迭代
  dev.workbench.planning        想法整理、免 Key 本地规则规划、候选 DAG 校验与 What-If 分叉
  dev.workbench.control         L0–L3 四级上下文压缩与 L1 产物隔离回读
  dev.workbench.memory          分层长期记忆与 Hybrid RAG 知识库（BM25 + pgvector + RRF）
  dev.workbench.privateagent    版本化私有 Skill、只读 Tool、私有 Agent 与工作流工作室蓝图
  dev.workbench.inbox           跨运行待审批、待补充与 Git 交付全局待办收件箱
  dev.workbench.observability   SSE 真流式事件、单任务聚焦监控看板、5 步故障诊断与 Prometheus 指标
  dev.workbench.timeline        7 泳道甘特、Checkpoint 分叉、实时架构 X 光、OTel/外部 Trace 与评测飞轮
backend/src/main/resources/
  prompts/ & prompts/en/        中英镜像外置 Agent / Skill / 规划 Prompt 与工具契约
  db/migration/                 Flyway H2 迁移（V1 ~ V21）
  db/migration-pg/              Flyway PostgreSQL 16 + pgvector 迁移（V1 ~ V11）
```

### 文档导航
- **[完整文档中心](docs/README.md)** · **[产品需求与技术架构总览](docs/项目总览_产品需求与技术架构.md)**
- **[生产级 Agent 安全边界与兼容性设计指南](docs/架构设计/生产级Agent安全边界与兼容性设计指南.md)**
- **[PostgreSQL 16 + pgvector 部署指南](docs/开发记录/PGVector切换与部署指南.md)** · **[外部 Agent Trace 接入与 OTel 指南](docs/交接/外部Agent_Trace接入指南_2026-11-26.md)**

</details>

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。如果 **InsideAgent** 帮你第一次真正看清了 AI Agent 内部是怎么运转的，欢迎点个 **Star** 支持！
