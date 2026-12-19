<div align="center">

# InsideAgent 2.2

### 用一次真实运行看懂 Agent Harness — 现已默认开启 2.2 教学对照与免 Key 本机真内核体验

[English](./README.md) | **简体中文**

[![CI](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml)
[![Java 21](https://img.shields.io/badge/Java-21-orange.svg)](https://openjdk.org/)
[![Spring Boot 3.5](https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg)](https://spring.io/projects/spring-boot)
[![React 19 + TS](https://img.shields.io/badge/React%2019-TypeScript-61dafb.svg)](https://react.dev/)
[![AgentScope](https://img.shields.io/badge/AgentScope-Java%202.0-blue.svg)](https://github.com/agentscope-ai/agentscope-java)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**模型要求写两次，文件内容就变了两次吗？** 下图的运费函数有两次成功写入，只有第一次改变了文件。点进回执，可以核对写前版本、写后摘要和下一轮收到的消息。

![InsideAgent 2.1 运费函数实机运行，两次成功写入中一次改变内容](docs/images/readme/v21-shipping-outcome.png)

</div>

---

## 从哪里开始读

InsideAgent 是面向初学者的交互式实验室。Harness 负责组织模型周围的工作，包括装配上下文、授权工具、校验写入和传递结果。无需先准备 API Key，你可以直接在首页一键启动**免 Key 本机确定性真内核演示（`builtin-demo-harness`）**，或随时接入自己的云端模型（BYOK）与本机 Ollama，在真实的隔离 Git 小仓里观察每一步。

1. **先看变化与原位行级 Diff。** 在「交付与核实」里区分写入成功、内容变化、回读匹配和行为验证，并在写文件对照卡（`W01`/`S05`）一键展开 Before/After 逐行代码差异；没有对应版本的测试证据时，验证状态保持未知。
2. **跟着这份结果跨轮追踪。** 点击「跟着这份结果」沿服务端已验证证据边高亮所有关联步骤（绝不按文本相似猜测），并在语义表格预览与完整留存分片之间自由切换。
3. **直观看懂九大 Harness 机制。** 默认开启 **2.2 交互式教学对照**（桌面三栏与右侧检视栏实时同步），完整覆盖 S01–S09（含上下文压缩阶段与分段估算、记忆检索候选/淘汰与摘要、费用与检查点恢复账本、只读子任务授权与回流审计），并支持零副作用局部条件实验（`E01`/`E02`）。

2.2 根据真实记录与明确来源链确定性地生成对照卡、盲测迁移练习（`activities-v1`）与机制事实，无需额外调用模型。模型答复与执行证据严格分离，缺失证据与未知边界始终如实呈现。

[2.2 交付与验收总览](docs/交接/InsideAgent_2.2/README.md) · [2.2 详细设计](docs/详细设计/InsideAgent_2.2/README.md) · [2.1 产品与自动讲解规则](docs/产品文档/InsideAgent_2.1/README.md)

## 快速启动

### 环境要求

- **Java 21**（JDK 21+）
- **Maven 3.9+**
- **Node.js 20+**
- **Git**（用于隔离教学沙箱与 Worktree）
- *可选*：**Docker**（用于 PostgreSQL 16 + `pgvector` 或容器部署）

### 方式一：本地源码启动（默认零配置 H2 数据库）

```powershell
git clone https://github.com/Qi-95827/inside-agent.git
cd inside-agent

# 1. 构建前端静态资源
cd frontend/user-workbench
npm ci
npm run build

# 2. 返回仓库根目录启动 Spring Boot（默认内置 H2 数据库）
cd ../..
mvn spring-boot:run
```

浏览器访问 **http://127.0.0.1:8088** → 完成首次本地管理员初始化 → 自动进入 **InsideAgent 教学首页**。

### 方式二：Docker 运行

```bash
git clone https://github.com/Qi-95827/inside-agent.git
cd inside-agent

docker build -t inside-agent .
docker run --rm -p 127.0.0.1:8088:8088 -v inside-agent-data:/app/data inside-agent
```

> 建议始终绑定本机回环 `127.0.0.1:8088:8088`；服务端 `LocalOriginFilter` 同步强制校验 `Host` 与 `Origin`。

### 可选：PostgreSQL 16 + `pgvector`

默认 H2（`Flyway V1–V28`）开箱即用。如需切换至 PostgreSQL 16 + `pgvector`（`Flyway V1–V18`），可启动仓库自带的 Compose 服务并参阅 [PGVector 切换与部署指南](docs/开发记录/PGVector切换与部署指南.md)：

```bash
docker compose up -d postgres
```

---

## 接入真实模型与启动第一课

首页提供三条清晰的模型与体验入口：

1. **免 Key 体验（本机确定性真内核 `builtin-demo-harness`）**：无需 API Key、零外网请求、零费用，点击首页一键入口即可真实运行 `shipping-v1` 与 `activities-v1`，完整走通隔离 Git 小仓、`WorkflowScheduler`、`ToolGateway` CAS 版本校验与 2.2 证据账本（诚实标注为本机确定性演示引擎，绝不冒充云端大模型）。
2. **云端 API Key（BYOK）**：选择 OpenAI 兼容服务商（如 DeepSeek、OpenAI、Qwen 等），填入你自己的 API Key（本地 AES-256-GCM 密文存储），选择**支持工具调用（Function Calling）**的模型。
3. **本机 Ollama（回环免密）**：连接本机 Ollama（如 `http://127.0.0.1:11434/v1`）并选择已安装且支持工具调用的本地模型（如 `qwen2.5-coder:7b`），无需云端密钥与云端费用，使用本机算力推理。

> **零隐式外呼**：保存连接**不会**自动探测网络；仅当你显式点击「手动测试当前连接」时才发探测请求。暂未连接模型时，仍可浏览架构原理与回看本人历史运行。

![教学首页：已连接模型与首课范围预览](docs/images/readme/v2-zh-01-home.png)

### 第一课：`shipping-v1`（可写隔离沙箱）
- 启动前同屏明示任务目标（空购物车返回 `0`、非空返回 `8`）、唯一授权写入路径（`shipping.js`）、隔离 Git 仓初始化规则、端点类别以及轮次/工具/耗时上限。
- 确认点击「用此模型启动首课」后，后端幂等创建独立沙箱并启动真实多轮运行。

### 独立迁移练习：`activities-v1`（只读沙箱，零提示）
- 在首页切换「活动记录（`activities.json` 只读）」，界面不预填答案与解题路径；独立追踪模型请求、平台读取回执与下轮消费，检验对 Harness 边界的真实理解。

---

## 学习流程（以下配图沿用 2.0）

### 1. 单步因果阅读与模块反应
支持现场跟随（`FOLLOW`）与固定阅读（`PIN`）解耦，查阅历史步骤不影响任务继续执行；同屏展示模块链、设计原因、边界局限与后端真实源码符号。

### 2. 完整交互数据阅读器与跨轮次对比
点击「拆开本轮完整数据」，通过左侧块目录定位任意消息块，自由切换格式化 JSON / 原始留存文本 / 树形折叠视图，执行跨分片流式字面检索，并在轮次对比中自动折叠公共前缀、高亮本轮新增块。

![完整交互数据阅读器（块目录与结构化视图）](docs/images/readme/v2-zh-03-payload-modal.png)

### 3. 局部条件实验（后端纯内存 Dry-Run）
从任意具备完整证据的真实动作进入「实验」页：
- **E01 写前版本检查（CAS）**：改变假设的写前文件 SHA-256，观察 `VersionGuard` / `ToolGateway` 在哪一道门拦截。
- **E02 移除写工具授权**：在内存移除写权限，直接复用生产 `AgentAssemblyPlanner` / `ToolFunnelProjector` 呈现保留与裁剪差集，不改真实账号权限与磁盘文件。

![局部条件实验 Dry-Run 对比结果](docs/images/readme/v2-zh-04-experiment.png)

### 4. 九大机制索引与诚实证据三态
覆盖 Agent Harness **九大核心机制**（规划与调度、角色与能力装配、多 Agent 交接、模型与工具循环、安全网关与写前保护、上下文预算与前缀稳定、长期记忆与混合检索、预算与停止保护、只读子分队与扩展）。未触发或未启用的机制诚实标注 `NOT_TRIGGERED` / `DISABLED`，绝不虚构点亮。

![九大机制索引与诚实证据状态](docs/images/readme/v2-zh-05-mechanisms.png)

### 5. 瓷白浅 × 深空暗双主题液态玻璃
完整继承 1.x Apple Porcelain Light 与 Apple Pro Obsidian Dark 双主题液态玻璃美学，代码/JSON/差异区保持高对比实底可读性，严格支持中英 1:1 切换、390px 移动端适配与键盘无障碍导航。

![深空暗色主题因果阅读器](docs/images/readme/v2-zh-06-dark-reader.png)

---

## 费用、隐私与 1.x 历史兼容边界

- **费用与零副作用保障**：查阅已完成运行、全文检索、查看机制索引与运行 Dry-Run 实验均做到 **0 模型外呼、0 磁盘写入、0 数据库修改**（由 8 通道只读副作用探针持续守卫）；真实运行受轮次、工具、Token、费用与耗时硬上限保护。
- **隐私与沙箱隔离**：教学小仓均为无远端的本地隔离 Git 仓库，默认关闭个人记忆、运行期向量检索与外部工具；阅读位置仅存在当前页面会话内存中，刷新或切换账号即清空；跨账号访问统一返回 `404`。
- **1.x 兼容与 0-Key 离线标本下线**：InsideAgent 2.0 正式退出了 1.x 离线录制标本体系（生产构建不再包含 `samples/`，旧 `/api/samples/**` 经认证后统一返回 HTTP `410 Gone`，旧 `#/runs/sample_*` 深链展示安全下线提示并引导至真实连接、个人历史或原理图谱）。用户本人在 1.x 期间产生的真实历史运行及 **1.x 进阶工作台** 均完整保留。

![1.x 离线标本安全下线提示页](docs/images/readme/v2-zh-07-legacy-retired.png)

---

## 项目技术架构与文档导航

<details>
<summary><strong>点击展开：分层架构、本地门禁命令与完整文档导航</strong></summary>

### 技术栈与核心包
- **前端**：React 19、TypeScript、Vite 6、MUI、CodeMirror 6、`@xyflow/react`、Apache ECharts、Vitest
- **后端**：Java 21、Spring Boot 3.5、Spring Data JPA、Flyway（**H2 `V1–V28`** / **PostgreSQL 16 + `pgvector` `V1–V18`**）、AgentScope Java 2.0、ArchUnit（8 条架构铁律）
- **后端核心模块**：`dev.workbench.lesson`（教学模板、幂等隔离启动与 `builtin-demo-harness` 免 Key 演示引擎）、`dev.workbench.store.EvidenceLedgerService`（UTF-8 分片证据台账、因果边与同键异载冲突撤回）、`dev.workbench.delivery.reader`（模块化 S01–S09 教学对照引擎、受控语义预览、九大机制目录、零副作用推演引擎、SSE 与乐观锁命令端点）、`dev.workbench.sample`（HTTP 410 下线兼容控制器）

### 本地质量门禁命令
```powershell
# 后端全量回归
mvn clean test

# 前端五道门禁
cd frontend/user-workbench
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

### 文档导航
- **[InsideAgent 2.2 开发交接与验收总览](docs/交接/InsideAgent_2.2/README.md)** · **[2.2 详细设计](docs/详细设计/InsideAgent_2.2/README.md)**
- [2.1 概要设计](docs/概要设计/InsideAgent_2.1_教学投影概要设计.md) · [详细设计](docs/详细设计/InsideAgent_2.1_教学投影详细设计.md)
- **[完整文档中心](docs/README.md)**
- **[InsideAgent 2.0 最终工程交付报告](docs/交接/InsideAgent_2.0/InsideAgent_2.0_最终工程交付报告.md)**
- **[InsideAgent 2.0 最终验收对账表（A01–A16 / I01–I10）](docs/交接/InsideAgent_2.0/InsideAgent_2.0_最终验收对账表.md)**
- **[InsideAgent 2.0 已知限制与后续建议](docs/交接/InsideAgent_2.0/InsideAgent_2.0_已知限制与后续建议.md)**
- **[InsideAgent 2.0 真人教学试用与评分表](docs/交接/InsideAgent_2.0/InsideAgent_2.0_真人教学试用与评分表.md)**
- **[InsideAgent 2.0 PRD](docs/产品文档/InsideAgent_2.0_Harness交互式实验室_PRD.md)** · **[PGVector 切换与部署指南](docs/开发记录/PGVector切换与部署指南.md)**

</details>

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
