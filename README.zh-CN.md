<div align="center">

# InsideAgent 2.1.0-rc.1

打开一次运行，先看写入是否改变了内容，再点进具体回执，追到模型下一轮收到的消息块。讲解由运行证据自动生成，不额外请求模型。下方图片来自 2.0。 [2.1 RC1](docs/交接/InsideAgent_2.1/发布候选说明.md)

### 面向初学者的 Agent Harness 交互式实验室 · 用一次真实运行看懂 AI Agent 内部机制

[English](./README.md) | **简体中文**

[![CI](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Qi-95827/inside-agent/actions/workflows/ci.yml)
[![Java 21](https://img.shields.io/badge/Java-21-orange.svg)](https://openjdk.org/)
[![Spring Boot 3.5](https://img.shields.io/badge/Spring%20Boot-3.5-brightgreen.svg)](https://spring.io/projects/spring-boot)
[![React 19 + TS](https://img.shields.io/badge/React%2019-TypeScript-61dafb.svg)](https://react.dev/)
[![AgentScope](https://img.shields.io/badge/AgentScope-Java%202.0-blue.svg)](https://github.com/agentscope-ai/agentscope-java)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**通过接入真实模型、运行一个极简隔离任务，亲眼看懂 Agent 内部的模块反应、数据交接、规则判定与能力边界。**  
接入你自己的云端 API Key（**BYOK**）或本机 **Ollama**，在隔离 Git 小仓发起真实首课，沿着 **单步因果阅读器、完整获准留存数据、九大机制索引与后端零副作用局部实验** 拆解每一次交互——无假模型、无录制剧本、无额外讲义扣费。

<br />

![InsideAgent 2.0 单步因果阅读器（瓷白浅色主题）](docs/images/readme/v2-zh-02-causal-reader.png)

</div>

---

## InsideAgent 2.0 是什么？

现代 AI Agent 并不只是“一段 Prompt”，而是由 **Harness（围绕模型组织任务、装配上下文与工具、执行安全检查、交接结果并留存证据的工程程序）** 共同驱动的。

**InsideAgent 2.0** 面向能读懂基础代码、希望彻底搞清楚**“哪些由模型决定、哪些由平台执行”**的学习者与开发者：

- **真实运行与真实证据**：每次模型请求块（`Q`）、安全网关执行（`T`）与下一轮输入消费块（`B`）均来自真实执行并持久化入证据台账，不依赖预录脚本，也不追加额外模型调用生成讲义。
- **单步因果阅读**：以「**从哪里来 → 怎么处理 → 交给谁**」组织每一步动作，同屏呈现真实穿过的内核模块链、设计取舍与源码入口。
- **完整获准留存数据访问**：支持 UTF-8 码点流式分片、左侧块目录聚焦、格式化 JSON / 原始留存文本 / 树形折叠三视图、流式字面检索与相邻轮次公共前缀折叠对比。
- **后端零副作用局部条件实验**：在内存中只改变一个条件（如写前文件 CAS 版本或移除写工具授权），直接复用后端生产规则纯函数推演结果，不改磁盘、不改库、不重调模型。
- **陌生任务知识迁移检验**：内置零提示、零预填答案的只读活动记录练习（`activities.json`），检验是否真正理解请求、执行与回执消费。
- **保留 1.x 进阶工作台**：随时可从运行页或侧栏进入 1.x 工程透视（多 Agent DAG 画布、工作流工作室、私有 Agent 工坊、工作区变更中心、监控大盘与评测实验室）。

> **诚实定位边界**：InsideAgent 2.0 是**教学与 Harness 机理实验平台**，而非面向复杂生产仓库的全自动黑盒编码 Agent。教学沙箱默认不自动执行项目测试脚本，阅读器会诚实区分“模型自述”“文件写入回执”与“行为测试验证”。

---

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

浏览器访问 **http://127.0.0.1:8088** → 完成首次本地管理员初始化 → 自动进入 **InsideAgent 2.0 教学首页**。

### 方式二：Docker 运行

```bash
git clone https://github.com/Qi-95827/inside-agent.git
cd inside-agent

docker build -t inside-agent .
docker run --rm -p 127.0.0.1:8088:8088 -v inside-agent-data:/app/data inside-agent
```

> 建议始终绑定本机回环 `127.0.0.1:8088:8088`；服务端 `LocalOriginFilter` 同步强制校验 `Host` 与 `Origin`。

### 可选：PostgreSQL 16 + `pgvector`

默认 H2（`Flyway V1–V26`）开箱即用。如需切换至 PostgreSQL 16 + `pgvector`（`Flyway V1–V16`），可启动仓库自带的 Compose 服务并参阅 [PGVector 切换与部署指南](docs/开发记录/PGVector切换与部署指南.md)：

```bash
docker compose up -d postgres
```

---

## 接入真实模型与启动第一课

首页提供两条清晰的模型连接入口：

1. **云端 API Key（BYOK）**：选择 OpenAI 兼容服务商（如 DeepSeek、OpenAI、Qwen 等），填入你自己的 API Key（本地 AES-256-GCM 密文存储），选择**支持工具调用（Function Calling）**的模型。
2. **本机 Ollama（回环免密）**：连接本机 Ollama（如 `http://127.0.0.1:11434/v1`）并选择已安装且支持工具调用的本地模型（如 `qwen2.5-coder:7b`），无需云端密钥与云端费用，使用本机算力推理。

> **零隐式外呼**：保存连接**不会**自动探测网络；仅当你显式点击「手动测试当前连接」时才发探测请求。暂未连接模型时，仍可浏览架构原理与回看本人历史运行。

![教学首页：已连接模型与首课范围预览](docs/images/readme/v2-zh-01-home.png)

### 第一课：`shipping-v1`（可写隔离沙箱）
- 启动前同屏明示任务目标（空购物车返回 `0`、非空返回 `8`）、唯一授权写入路径（`shipping.js`）、隔离 Git 仓初始化规则、端点类别以及轮次/工具/耗时上限。
- 确认点击「用此模型启动首课」后，后端幂等创建独立沙箱并启动真实多轮运行。

### 独立迁移练习：`activities-v1`（只读沙箱，零提示）
- 在首页切换「活动记录（`activities.json` 只读）」，界面不预填答案与解题路径；独立追踪模型请求、平台读取回执与下轮消费，检验对 Harness 边界的真实理解。

---

## 核心学习体验（2.0 实机界面）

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
- **后端**：Java 21、Spring Boot 3.5、Spring Data JPA、Flyway（**H2 `V1–V26`** / **PostgreSQL 16 + `pgvector` `V1–V16`**）、AgentScope Java 2.0、ArchUnit（8 条架构铁律）
- **2.0 新增核心模块**：`dev.workbench.lesson`（教学模板与幂等隔离启动）、`dev.workbench.store.EvidenceLedgerService`（UTF-8 分片证据台账与因果边）、`dev.workbench.delivery.reader`（确定性投影、九大机制目录、零副作用推演引擎、SSE 与乐观锁命令端点）、`dev.workbench.sample`（HTTP 410 下线兼容控制器）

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
