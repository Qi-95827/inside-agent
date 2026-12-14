# InsideAgent 2.0 最终工程交付报告

- **交付日期**：2026-12-13
- **版本阶段**：InsideAgent 2.0 C 阶段工程封板（未执行 `git commit` / `git push` / GitHub Release）
- **历史基线**：1.x M4（`master @ d3120b9`）
- **产品定位**：面向初学者的 Agent Harness 交互式实验室（保留 1.x 进阶工作台与个人历史真实运行，正式退出 1.x 0-Key 离线录制标本体系）

---

## 一、实际完成能力总览

| 阶段 | 核心能力与交付物 | 关键代码与资源路径 |
| --- | --- | --- |
| **A0** | SDK 身份传递链、任务事务与调度边界、8 通道只读零副作用探针 | `backend/src/test/java/dev/workbench/app/ReadOnlySideEffectProbeA0Test.java`、`AgentScopeIdentityChainA0Test.java`、`TaskCreationDispatchBoundaryA0Test.java` |
| **A1** | 双库工具身份列、UTF-8 码点分片证据台账、因果边持久化、并发配额 64 槽分段锁防护 | `EvidenceLedgerService.java`、`Utf8CodepointChunker.java`、`ReaderController.java`、H2 `V24–V25` / PG `V14–V15` |
| **A2** | 首课 `shipping-v1` 与迁移练习 `activities-v1` 隔离 Git 沙箱、幂等启动、确定性因果投影、首页 F01/F02 画布 | `LessonLaunchService.java`、`LessonTemplateCatalog.java`、`ReaderProjector.java`、`LessonStageCanvas.tsx`、H2 `V26` / PG `V16` |
| **B1** | 现场与阅读解耦（`FOLLOW`/`PIN`）、SSE 断流轮询兜底、并发乐观锁 409 命令、完整载荷多视图/块目录/流式搜索/跨轮前缀对比 | `ReaderCommandController.java`、`ReaderPageShell.tsx`、`PayloadReaderModal.tsx`、`PendingCommandBar.tsx` |
| **B2** | 九大机制诚实三态索引（`OBSERVED`/`NOT_TRIGGERED`/`DISABLED`）、后端零副作用 Dry-Run 实验引擎（E01 CAS / E02 写授权裁剪）、零提示迁移练习 | `MechanismCatalog.java`、`ReaderExperimentEngine.java`、`MechanismIndexView.tsx`、`ExperimentLabView.tsx` |
| **C 阶段** | **0-Key 离线标本体系彻底下线**（移除 `samples/` 与录制流水线、`/api/samples/**` 鉴权后 HTTP 410 Gone、`#/runs/sample_*` 安全下线提示页、清理历史筛选与架构页标本回落）、修复审计 P2 遗留（AUD-10/AUD-11）及 H2 并发配额竞态、双语新版 README 与 13 张 2.0 实机双语/双主题截图 | `RecordedSampleController.java`、`LegacySampleRetiredView.tsx`、`RunHistoryPage.jsx`、`AgentKernelLifecycle.tsx`、`MechanismIndexView.tsx`、`EvidenceLedgerService.java`、`README.md`、`README.zh-CN.md`、`docs/images/readme/v2-*.png` |

---

## 二、数据库迁移与接口兼容性

### 1. 数据库迁移版本（Flyway 双轨）
- **H2（默认开发环境）**：`V1 ~ V26`（2.0 新增 `V24__v20_tool_identity_columns.sql`、`V25__v20_evidence_ledger.sql`、`V26__v20_lesson_launch.sql`）。
- **PostgreSQL 16 + `pgvector`**：`V1 ~ V16`（2.0 新增 `V14__v20_tool_identity_columns.sql`、`V15__v20_evidence_ledger.sql`、`V16__v20_lesson_launch.sql`）。
- 全新初始化与 1.x → 2.0 升级迁移均经 `FlywayMigrationCompatibilityTest` 与 `PostgresPgVectorIntegrationTest` 真库实测通过，不改写用户已有历史记录。

### 2. 接口与 1.x 兼容策略
- **下线兼容端点**：`GET /api/samples`、`GET /api/samples/{sampleId}`、`GET /api/samples/{sampleId}/artifacts/{*artifactRef}` 均经 `AuthenticationFilter` 校验（初始化后未登录返回 `401 AUTH_REQUIRED`），已认证请求统一返回 **HTTP 410 Gone**（`errorCode: "LEGACY_SAMPLES_RETIRED"`、`Cache-Control: no-store`、0 写库、0 文件读取）。
- **旧深链安全提示**：访问 `#/runs/sample_*` 展示 `LegacySampleRetiredView`（不请求 `/api/samples`、不自动跳转或重跑），提供「连接真实模型并启动首课」「选择本人历史运行」「查阅机制与原理图谱」三条明确入口。
- **本人历史与进阶工作台**：用户在 1.x 期间的真实运行安全保留，支持降级阅读或一键切换至 1.x 工程透视；`/studio`、`/agents`、`/workspaces`、`/evaluations`、`/monitoring`、`/architecture` 全部保留可达。

---

## 三、最终自动化测试统计（全部为最终代码定稿后实测）

| 验证套件 | 执行命令 | 实测结果 | 备注 |
| --- | --- | --- | --- |
| **后端全量回归（H2）** | `mvn -B clean test` | **1,398 运行 / 0 失败 / 0 错误 / 21 跳过** | `BUILD SUCCESS`（6m 58s）；21 条跳过为环境门控项（PG/Docker 需显式开关） |
| **PG16 真库 + pgvector + Docker + Flyway + ArchUnit + A0–C 专项** | `$env:WORKBENCH_PG_TEST='true'; $env:RUN_DOCKER_TESTS='true'; mvn -B test "-Dtest=ReaderEvidenceChainIT,PostgresPgVectorIntegrationTest,BugDockerIntegrationTest,FlywayMigrationCompatibilityTest,ArchitectureGuardTest,ReadOnlySideEffectProbeA0Test,AgentScopeIdentityChainA0Test,TaskCreationDispatchBoundaryA0Test,ReaderB1B2IntegrationTest,RecordedSampleIntegrationTest,EvidenceLedgerServiceTest"` | **50 运行 / 0 失败 / 0 错误 / 0 跳过** | `BUILD SUCCESS`（1m 30s）；ArchUnit 8 条架构规则全绿；确认生产 classpath 无 `samples/*.json` |
| **前端五道门禁** | `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build` | **全部通过** | Prettier 0 差异；ESLint 0 error 0 warning；`tsc --noEmit` 0 error；Vitest **137 文件 973/973 用例通过**；`vite build` 4,937 模块（12.42s） |
| **Fat JAR 打包** | `mvn -B -DskipTests package` | **`BUILD SUCCESS`**（3.8s） | 产出的 `target/agent-workbench-0.1.0-SNAPSHOT.jar` 已直接用于实机浏览器验证 |

---

## 四、浏览器实机与性能验证结果

### 1. 实机浏览器验证（生产 Fat JAR `127.0.0.1:8088` + 隔离 H2 + 回环 OpenAI 兼容服务端 `127.0.0.1:19999`）
- **通过项**：首次管理员初始化、F01/F02 保存不探测 + 手动连接测试、`shipping-v1` 与 `activities-v1` 隔离建仓启动、三栏因果阅读器、完整交互数据阅读器（块目录聚焦 + CodeMirror 视图）、E02 写授权裁剪 Dry-Run（中英双语 HTTP 200 一致判定）、九大机制索引三态诚实展示与 AUD-11 英文标题零截断修复、Porcelain Light / Obsidian Dark 双主题切换、`#/runs/sample_84f_bubble_sort` 下线提示页（0 次 `/api/samples` 请求）、`#/runs` 历史列表无标本筛选、`#/architecture` 绑定真实运行、`390×844` 窄屏零横向溢出、键盘 Tab 焦点顺序导航、0 控制台错误。
- **实机双语截图**：已在 `docs/images/readme/` 落盘 13 张 2.0 实机截图（`v2-zh-01..07.png` 与 `v2-en-01..06.png`），均无敏感密钥、密码或本机绝对路径，已嵌入 `README.md` 与 `README.zh-CN.md`。

### 2. 性能与竞态验证
- **已通过自动化基准**：`ReaderPerformance.test.tsx` 验证 200 动作目录连续 50 次切步 p95 ≤ 200ms；`ExperimentLabView` 与 `WorkspaceFileEditor` 覆盖 `epoch` + `AbortController` 取消与迟到响应防护；`EvidenceLedgerService` 64 槽分段锁验证并发写配额零超发。
- **待专项补测**：2,000 动作 / 2,400 消息生产构建真机浏览器极限长任务与内存回收基准（已在 [已知限制与后续建议](./InsideAgent_2.0_已知限制与后续建议.md) 诚实登记）。

---

## 五、未验证项与诚实限制（不伪造结果）

1. **真实外部云端 BYOK 模型实跑**：当前环境未配置 `DEEPSEEK_API_KEY` 等付费密钥，需发布前用授权测试 Key 实跑至少一轮 `shipping-v1` 与 `activities-v1` 留证。
2. **本机真实 Ollama 模型实跑**：当前环境未安装 `ollama`，需在已就绪 Ollama 机器上实跑验证。
3. **10 名真人新手教学迁移验收**：严禁以 Agent 体验冒充真人统计；已交付标准化试用脚本与原始记录模板 [InsideAgent_2.0_真人教学试用与评分表.md](./InsideAgent_2.0_真人教学试用与评分表.md)，待真人受试者执行。

---

## 六、回退策略与最终发布建议

- **回退策略**：支持通过配置分别开关证据采集与阅读入口；回退不降级数据库 Schema，不恢复 1.x 离线标本体系，不篡改既有运行记录；1.x 工程透视入口始终保留兜底。
- **最终发布建议**：**具备工程封板与内部/公测发布条件（Engineering Go / Conditional Public GA）**。所有工程开发、默认入口切换、0-Key 下线、双语开源门面与自动化质量门禁（后端 1,398 + PG16/Docker 50 + 前端 973）已 100% 全绿；正式宣称“教学效果验收通过”前，按评分表补齐外部真实 BYOK/Ollama 实跑留证与 10 名真人新手试用统计即可。
