# InsideAgent 2.2 开发交接总览

日期：2026-12-17。基线：`c6e48bac72a0b7530b546a3aea408104a1a09157`（`master`）。本次没有提交、没有推送，也没有触碰用户的本地修改/未跟踪设计文档和 `backend/cp.txt`。

> **2026-12-18 续作增补（以此为准）**：本文件下方 2026-12-17 的结论、测试计数与“B 未实现”等表述已被本轮工作部分更新。最新逐项状态看
> [九大机制专项验收矩阵](<九大机制专项验收矩阵.md>)；S05 真实浏览器走查证据与修复看
> [实机验证 README](<实机验证/README.md>)。本轮之后：B 的 `RESULT/EVIDENCE/TOOL_EVIDENCE` 类型化来源已接入并有单测；S05 已重写为操作数/规则/比较/后续事实规则并在隔离库副本 + Edge 实机走查（发现并修复 COMPARE intent 数字框缺陷）；S02 采集装配决策并生成原因题；S01 新增保守依赖规则；S06 新增本地前缀/供应商缓存观测切片。最终门禁为后端 `mvn -B clean test` **1448 tests, 0 failures, 0 errors, 22 skipped, BUILD SUCCESS**，前端五道门禁全绿（140 files / 987 tests）。**仍未完成**：S07/S08/S09、S06 的上下文组成/压缩/diff、S01 专属交互与调度原因、专属 S02/S03/S05 可视化、E01/E02、真实模型新运行、PG/Docker、性能对比、原生 200% 与真人验收；仍不得视为发布候选。

> **2026-12-19 按真实动作可达性续作（优先于上方旧计数）**：HANDOFF 不再是空对照：新采集运行用真实来源行生成 S03「已绑定派生」主卡（上游整理文本、接收尝试实际 USER 输入块、工具引用与真实执行边界）；无来源行的旧运行明确 `UNBOUND`，仅并列独立材料。动作局部优先级改为 HANDOFF→S03、TOOL_REQUEST→S04（含首轮无工具回执的请求事实卡）、TOOL_EXECUTION→S05、模型派发有观测时→S06（有界测试覆盖），终点全局排序不变。`TeachingPage.related` 保留首屏两项摘要之外的全部候选；前端折叠「全部相关项」按 cardId+snapshotToken 读取完整卡。旧真实 shipping 写入动作 `act_tc_5c2be306…` 的浏览器第一落点已是 S05 CAS 主卡（期望/实际 SHA-256 并排、检查记录、E01）；E01 返回会重新打开同一动作的 S05。专项回归：后端 `mvn -B clean test` **1452 tests / 0 failures / 0 errors / 22 skipped / BUILD SUCCESS**（新增手交单元 3、真实链路 IT 1）；前端五门禁全过 **141 files / 994 tests**。证据与未覆盖边界见 [实机验证第14节](<实机验证/README.md>)。**仍未完成**：D01–D14 最终总验收、PG/Docker/性能/原生200%/读屏/真人教学；旧真实运行没有历史 origin 行，不补猜；新双角色绑定证据来自测试启用的确定性 DemoModel，不冒充生产真实模型新运行。

> **2026-12-19 续作二十三（最新：全面工程差距闭环 — 默认开关开启、S06–S09 深层内核审计与压缩来源传递、零 Key 真内核演示引擎、前端三栏同步/原位行级 Diff/跨步追踪、PG16+Docker 35/35 与开箱实机验收全绿）**：
> - **后端默认开启与模块化收口**：`application.properties` 默认开启 `teaching.enabled=true` 与 `teaching.capture-origins=true`（保留 `teaching.blind-template-ids=activities-v1`）；将 1,027 行的 `TeachingModelOriginRules.java` 拆分为 `TeachingModelOriginRules.java`（460 行）与 `TeachingWorkflowOriginRules.java`（581 行），全模块规则类均控制在 ~770 行以内。
> - **S06 / S07 / S08 / S09 深层机制采集与压缩来源传递**：
>   - **S06**：新增 `ModelCallContextMetadata` 轻量三列投影（绝不加载 64KB 正文大列），在 `TeachingSnapshotLoader` 同一 `REPEATABLE_READ` 事务中加载，S06 正式展示真实压缩层级、上下文预算节省、L1/L2/L3 动作及本地估算分段 Token（诚实标注非供应商账单）；
>   - **S07 & S09**：新增双库等价增量迁移 **H2 `V28__v22_mechanism_audit_facts.sql`** 与 **PG `V18__v22_mechanism_audit_facts.sql`**（`run_memory_audit_candidates` 与 `subagent_delegation_audits`，全有界 `VARCHAR`、零 `@Lob`、脱敏后 ≤240 码点），打通 `MemoryRetrievalService.retrieveWithAudit`（入选/低相关淘汰/Top-K 截断审计）与 `ReadOnlySubagentRunner`（真实授予只读工具名、脱敏输入/输出摘要与基于已验证证据链的父采纳状态观测）；
>   - **S08 & 压缩传递 (`01 §2.2`)**：`ContextMessage`/`ContextCheckpointBuilder`/`ControlledModel` 实现 L2 摘要检查点 `AgentInput.Origin` 父并集传递（统一降级 `DERIVED_FROM`、`receiptKey=null`、去重 ≤64 条，与 `summaryDerivedMsgMetadata` 合并互不覆盖）；补充 S08 真实 `RunCheckpointStore` + 恢复事件 + `CostReservationEntity` 端到端集成测试；
>   - **写前/写后密码学精确锚定**：`TeachingRuleSupport.attachWriteDiffMaterials` 通过 `ResourceVersion.decode` 校验 64 位 SHA-256 精确匹配 `READ RESULT` 与本次 `WRITE INPUT`，同步挂载至 `W01` 与 `S05` 放行卡。
> - **零 Key 真内核演示引擎与严格模式 `LOCAL_AGENT_V2` 修复**：
>   - 新增 `LessonLaunchService.BUILTIN_DEMO_CONNECTION_ID = "builtin-demo-harness"`（默认开关 `workbench.lesson.allow-builtin-demo=true`，不削弱外部 HTTP 的 `workbench.model.allow-mock-runs=false` M1 策略），增强 `DemoModel` 遵循真实 `ToolSchema` 驱动 `activities.json` 只读分析与 `shipping.js` 真实 CAS 修复写入；
>   - 修复 `EvaluationService` 在严格模式下因后台线程被 `ModelPolicyService` 拦截且缺失 `SecurityContextHolder` 导致的 10ms `FAILED`/`INTERRUPTED` 缺陷，补充 `createForEvaluationSeed` 受控内部通道与异常堆栈日志。
> - **前端体验跃升与窄屏修复**：
>   - 首页 F01/F02 新增「免 Key 体验（本机确定性内核）」入口与诚实演示徽章；
>   - `TeachingContrastPanel` ↔ `ReaderInspectorPane` 实现三栏实时同步（1440px 打开对照自动停靠并跟随切换卡片）；
>   - 新增 `WriteInlineDiffSection` + `lineDiff.ts`（LCS 400 行硬上限、默认折叠零自动请求、`epoch` + `AbortController` 防竞态、无 `data.content` 工具信封诚实降级、去重防自比）；
>   - 新增「跟着这份结果」`ResultTrailBar` 与 `ActionRail` 链路高亮/筛选（严格基于服务端 `relations.confirmed`，零文本相似猜边）；
>   - 修复 `TopBar` 390px EN 语言按钮折行（`nowrap` + `flexShrink: 0`）与 `EvalLabPage` 390px `<Tabs>` 溢出；中英词典扩至 **3,956 键 1:1 完全对齐**（397 个后端 `teaching.*` 键与全部 16 项新增槽位 100% 匹配）。
> - **全量多环境回归与干净打包（全部实跑 EXIT 0）**：
>   - **前端五门禁**：`format:check`、`lint`、`typecheck`、`vitest --maxWorkers=4` **146 files / 1,024 tests passed**、`vite build` 24.65s；
>   - **后端 H2 全量打包**：`mvn -B clean package` **1,471 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS**（`ArchitectureGuardTest` 8/8）；显式 `ReaderEvidenceChainIT` **1/1 passed**；
>   - **隔离 PostgreSQL 16 + pgvector（V1–V18）与 Docker 门控全量实跑**：拉起临时隔离 `pgvector/pgvector:pg16` 容器（端口 `55432`，用后销毁）实跑全部 7 个专项测试类（`BugDockerIntegrationTest` 4、`BugDynamicWorkflowIntegrationTest` 21、`BugWorkflowIntegrationTest` 1、`LegacyBugReadOnlyCompatibilityIntegrationTest` 1、`PostgresPgVectorIntegrationTest` 5、`PostgresReaderInputOriginIntegrationTest` 1、`SchemaSegmentUpgradeTest` 2）→ **35 / 35 PASS，0 failures，0 errors，0 skipped，BUILD SUCCESS（02:20）**；
>   - **最终干净 JAR**：`target/agent-workbench-2.1.0-rc.1.jar`（**99,283,743 bytes**，2026-12-19 20:17:53，SHA-256 `493d9e7a4e8e297cbdc22547216487772cad5d0fb326059264552541c927acfc`）。
> - **最终 JAR 开箱实机浏览器端到端验收（`http://127.0.0.1:18099`，临时隔离 H2，零 `--teaching.enabled` 启动参数、零 API Key、零外部模型桩）**：
>   - 免 Key 入口一键启动 `shipping-v1`（真实写入修复 `shipping.js`）与 `activities-v1`（只读 `INDEPENDENT` 盲测 + 3 行语义表格预览）；
>   - 1440×900 亮/暗双主题验证三栏检视实时同步（`S05` → `V01` → `W01`）、`W01`/`S05` 展开原位行级 Diff 高亮 `+1 / -0` 新增修复行、「跟着这份结果」沿验证证据定位 `3 步` 与左侧 `ActionRail` 3 处 `链路` 徽标；
>   - `/#/evaluations` 触发 `LOCAL_AGENT_V2` 于 `2.69s` 结算为 `COMPLETED`（**4/4 全部 `PASSED`**，4 条均具真实 `runId`）；
>   - 390×844 英文（`EN`）下 `topbar-language-toggle` `58.11×30px` 不折行、右侧账号头像 `right=382px <= 390px`、`/#/evaluations` 零页面级横向溢出；`720×450` 等效 200% 缩放视口零横向溢出；全程 0 JS 控制台报错、0 意外 4xx/5xx；隔离进程与临时库已清理干净。
> - **仅剩的人类专项未验收项（保持 100% 诚实不替代）**：10 名真实新手人类学习者的无引导探索性试用与读屏器（NVDA/VoiceOver）真机无障碍实测；工作区改动尚未执行 `git commit` / `git push`，`backend/cp.txt` 与未跟踪规划文档均未触碰。

> **2026-12-19 续作二十二（最新：01–04 契约收口、Figma 第 06 页视觉主次对齐、全量回归与隔离实机浏览器闭环验收）**：
> - **后端 01 §3 / D02 同键异载 A/B/A 冲突撤回与读侧透出**：修复 `EvidenceLedgerService.persistInputOrigins` 同批 `A→B→A` 抹掉冲突及跨批异载不撤回旧绑定的缺陷——引入 `conflictedKeys` 与 `conflictedOrigin(...)`，同批或跨批同键异载立即撤掉争议绑定并落库 `relation_kind="CONFLICT"`、`receipt_key=null`，已冲突键永久保持冲突不被后续写入覆盖；同步修复 `TeachingHandoffRules`（S03）与 `TeachingModelOriginRules`（S04）接受并显式输出 `relation="CONFLICT"`、无 `prompt` 的冲突卡（绝不静默丢回 `UNBOUND` 或干净 `DERIVED_FROM`）。
> - **后端 D03 / D12 / D13 契约测试闭环**：新增 `TeachingContractVerificationTest`（3/3 通过）与扩充 `EvidenceLedgerServiceTest`（11/11）、`TeachingApiIntegrationTest`（5/5）：覆盖 `D02` 冲突透出、`D03` 伪造 `USER` 文本（假 `toolCallId`/`dependencies`/`approved`/`PASS`）零新增可信边与零伪验收、`D12` **2,000 动作 / 2,400 块**后端投影压测（`OUTCOME p50=53ms, p95=79ms | ACTION p50=59ms, p95=78ms`，`others.size()<=2`）、`D13` 真实 Spring/H2 下 7 张核心表与 `runs.status`/`max(events.run_seq)` 零副作用断言。
> - **前端对齐 Figma 第 06 页视觉主次与 D12 性能守卫**：通过 Figma MCP 直读第 06 页核心画板（`65:206 来源对照`、`65:508 运费判断`、`65:660 迁移`），将 `TeachingPromptSection` / `TeachingFeedbackBox` 作为 `promptSlot` 提至双列材料与决定性操作数对比区正下方（支撑事实与证据边界置于其后，仍默认保留在 DOM 中），双选项宽屏等宽并排，新增 DOM 顺序防回归断言；`ReaderPerformance.test.tsx` 补齐 `teachingContrastV1=true` 下 200 动作 50 次切步（`p95=38.30ms <= 200ms`，`recordContentCalls=0`）与 2,000 动作首屏守卫（`firstRender=28.56ms`，`openContrast=34.62ms`，`recordContentCalls=0`）。
> - **最终全量回归与打包（全部实跑 EXIT 0）**：
>   - 前端五门禁全绿：`format:check`、`lint`、`typecheck`、`vitest` **144 files / 1,018 tests passed**、`vite build` 12.92s；
>   - 后端全量 `mvn -B clean package`：**1,467 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS**（`ArchitectureGuardTest` 8/8 通过）；显式 `ReaderEvidenceChainIT` **1/1 passed**；
>   - 最终干净 JAR：`target/agent-workbench-2.1.0-rc.1.jar`（**99,237,721 bytes**，SHA-256 `256422e1a00c92ea4e084a0fc2a15aa6b222ed5d18cae1e42e6953114900cce6`）。
> - **隔离实机浏览器端到端验收（最终 JAR + 隔离临时 H2 + 本机回环确定性 OpenAI 协议桩，零真实密钥、未触碰日常库）**：
>   - 启用 `--teaching.enabled=true --teaching.capture-origins=true` 启动最终 JAR，完成首次空库管理员初始化、登录及本机协议桩连接；
>   - `activities-v1` 真实读取 `activities.json` 后，`TeachingContrastPanel` 自动渲染 **3 行语义表格预览**（`晨读/true`、`夜跑/false`、`观星/true` + 「解析预览（非原始留存）」），点开 `PayloadReaderModal` 自动切入 `table` 视图并呈现「复制解析内容 / 复制留存片段」双复制按钮；独立作答（`INDEPENDENT`）盲测中性标题与主动揭示验证通过；
>   - `shipping-v1` 真实读取并原子写入 `shipping.js` 后，动作 `13` 打开 `S05` 卡片呈现 `s05-operand-compare` 碰撞安全短哈希与 `<details>` 展开完整 64 位 SHA-256，下方紧贴黄金位 `teaching-prompt`，点击 `E01` 跳转实验页并点击「返回原阅读位置」精准恢复同一动作与展开面板；`S02`/`S03`/`S06`（含对比上一轮输入）/`S08` 全部正常渲染；
>   - 1440×900 亮/暗双主题、390×844 窄屏（`html`/`body` 宽 `390px`，`TeachingContrastPanel` 零页面级横向溢出）、英文（`EN`）全文 0 裸键名 / 0 原始占位符，全程 0 JS 控制台报错、0 业务 4xx/5xx；隔离进程与临时库已清理干净。
> - **诚实未验收项（不冒充通过）**：原生浏览器 200% 全页面缩放、读屏器实测、真实收费云端模型账单与真实真人（10 名新手）探索性教学迁移试测，以及 390px 窄屏切英文后顶部导航栏语言按钮折行把最右侧账号图标挤出视口的小幅存量顶栏适配问题；工作区暂未 `git commit` / `git push`，`backend/cp.txt` 未改动。

> **2026-12-19 续作二十一（最新：前后端模块化拆分、语义材料阅读、交互缺陷修复与全量回归）**：
> - **后端 4,998 行单文件拆分**：`TeachingRuleBook.java` 精简为 **35 行门面**，按机制拆出同包 `dev.workbench.delivery.reader` 下 9 个无状态包私有规则类（`TeachingRuleSupport`、`TeachingOutcomeBoundaryRules`、`TeachingScheduleAssemblyRules`、`TeachingHandoffRules`、`TeachingModelOriginRules`、`TeachingGatewayRules`、`TeachingContextMemoryRules`、`TeachingBudgetSubagentRules`、`TeachingWriteVerifyRules`，全部纯 LF / UTF-8 无 BOM），调用顺序与行为零漂移；`ArchitectureGuardTest` 8/8 全过。
> - **后端受控语义预览提取**：`TeachingPreviewReader.java` 保留全部 `MODEL_CALL` 既有逻辑与 2 KiB / 240 码点硬边界，新增 `TOOL_CALL`（`RESULT`/`OUTPUT`）完整块显式白名单提取（优先 `data.{content,entries,diff,summary,output}`，再顶层同名键），重复键/尾随 token/非法 JSON 严格 fail-closed 退回原文；`TeachingPreviewReaderTest` 扩展至 10/10 通过。
> - **前端面板拆分与语义阅读**：`TeachingContrastPanel.tsx` 从 1,416 行精简至 **541 行**，拆出 `src/features/reader/teaching/` 7 个职责清晰模块（100% 保留全部既有导出与 `data-testid`）；实现 `semanticPreview.ts` 有界语义解析（标量对象数组最多 3 行表格预览且显式区分 `false`/`""`/`null`/`MISSING`，支持 `TABLE`/`TREE`/`CODE`/`TEXT` 的真实后端载荷自动触发，单字段 ≤256 KiB、节点 ≤10,000、解包 ≤2 层，重复键/大整数 fail-closed，显式标注「解析预览（非原始留存）」）；`S05OperandCompare` 升级碰撞安全短哈希折叠；`S08BudgetSnapshot` 升级分组卡片；新增 `S03HandoffBanner`、`S06ContextCacheView`（支持直达相邻轮次 Diff）、`S01ScheduleView`、`S07MemoryView`、`S09SubagentView`。
> - **`PayloadReaderModal` 与交互缺陷修复**：新增可选 `table` 视图（50 行分页、非原始留存标注）与「复制解析内容 / 复制留存片段」双复制按钮（带 `epoch` 防异步关闭定时器泄漏）；修复 `ReaderPageShell` → `ExperimentLabView` 丢弃 `experiment` 参数导致 S02 点击 E02 误落 E01 的 Bug；修复 `TeachingContrastPanel` 服务端收紧 `INDEPENDENT` 的冗余双次请求、`submit()` 缺 `AbortController`/`epoch` 的 ABA/卸载竞态、以及关闭 `PayloadReaderModal` 后精确还焦原触发按钮；中英词典 1:1 增补 50 键；新增不 Mock 内部封装组件的 `TeachingIntegration.test.tsx` 等 22 条测试。
> - **最终全量门禁（全部实跑、EXIT 0）**：前端五门禁全绿（`format:check`、`lint`、`typecheck`、`vitest` **144 files / 1,016 tests passed**、`vite build` 11.98s）；后端全量 `mvn -B clean package` **1,462 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:46）**；clean JAR **99,235,647 bytes（2026-12-19 17:19:56）**，SHA-256 `cd3d00179a2a0453f0c028f21cda4ca030ee3266cbe1b43b31e0a5f1099005fe`。本轮未执行隔离实机浏览器 200% 缩放/读屏、PG/Docker 专项重跑、大载荷压测或真人教学验收，未 commit/push，未改动 `backend/cp.txt`。

> **2026-12-19 续作二十（此前，修正S07多匹配卡片的过期说明并重建JAR）**：此前S07由“全运行只展首条”修为每条真实注入匹配各一卡，但`otherMemoryMatches`仍说“本卡只展开了第一条”，`injectedRecorded`仍以“没有…候选全集”定义可证明项，留下产品内自相矛盾。现中英文改为：同装配快照还记录count条其他有效匹配，每条各有事实卡、本卡只展开本条；选择正确项只证明进入冻结召回并装配，不能证明唯一候选或模型实际采用。仍保留真实缺口（无候选审计时不能断言淘汰）。本轮只改双语模板，前端五门禁全0（141文件/994测试，68.35s；build13.86s），`mvn clean package -DskipTests`成功，clean JAR **99,194,275 bytes（2026-12-19 16:42:17）**，SHA-256 `6a14570ef1a2f075dd1456d659c1adafc044e52f162aaedcdd08ffeacb2a9096`。后端源码未变，沿用最后全量1457/0/0/23 skipped。隔离H2 MEMORY_LOADS/MEMORY_REFS均0，无真实S07卡可做浏览器复核，不冒称。此前SHA见历史记录，以本条最终产物为准。
>
> **2026-12-19 续作十九（此前，用最终JAR重导出行清单交付CSV）**：旧清单是较早版本的交付物；本轮对当前最终隔离JAR重新实际API遍历七样本全部124动作（117动作+7 OUTCOME），**124行/0 GAP**，并重写 `实机验证/行动清单-最终隔离验证.csv`（42,852 bytes UTF8 BOM）与运行终点CSV（1,926 bytes）。current实测：kind NODE20/MODEL_CALL37/HANDOFF13/OUTCOME7/TOOL_REQUEST24/TOOL_EXECUTION23；action primary S01 20/S06 37/S03 13/S08 2/S04 24/S05 23/T01 4/V01 1；degrade空75、历史来源缺失10、请求无执行回执11、可达不适用28。运行终点7行仍 text=S02/activity=S03/B=T01/C=V01/earlier=T01/on=T01/off=T01。路径文案改为语言中立（中文运行终点/English Run outcome），不含凭据、正文、文件内容或用户原始数据。之前文档里较早的计数是历史快照，以本次CSV为准；本轮无源码/JAR改动。总目标仍active。
>
> **2026-12-19 续作十八（此前，真实英文界面核对新增恢复事件事实，无源码变更）**：最终隔离JAR、Edge真实会话 `locale=en-US`并写入既有偏好键 `agent_studio_locale=en-US`，实际 `html lang=en-US`。打开旧text run reader→`teaching-open`→“Run outcome”→展开related→S08，实际面板可见 CHECKPOINT_SAVED/CHECKPOINT_SKIPPED/NOT_RECORDED，英文恢复事件边界及 `RunCheckpoint metadata rows actually loaded 0` 完整渲染，无原始 `{eventType}`等占位、无抽查的中文句子回退。此为英文真实界面冒烟，非英文教学验收、非双主题全排列；对应用例/文案/构建均未改。详见 [实机验证第32节](<实机验证/README.md>)。
>
> **2026-12-19 续作十七（此前，S08 接入真实恢复相关事件并与保存行独立核对）**：教学快照追加仅事件类型/runSeq/reasonCode的受控投影（不加载message/错误正文），只筛选 `CHECKPOINT_SAVED`/`CHECKPOINT_SKIPPED`/`RESUMED`/`RECOVERY_STARTED`；loader 同快照事务读取。S08 在已有预算/停机语境中陈列事件计数和逐条类型：RESUMED只是继续请求，SAVED只是事件日志声称，SKIPPED只是某路径跳过，RECOVERY_STARTED只证明开始，均不证明恢复成功、采用产物或预算已恢复；事件计数与实际 `checkpoints` 元数据行数分开，不调和差异。中英双语模板、类型/空原因码UNKNOWN→NOT_RECORDED。**首获真实历史运行证据**：最终JAR认证API读旧text run S08，savedEvents1/skippedEvents1/resumed0/recoveryStarted0/savedCheckpointRows0，事件SAVED runSeq3、SKIPPED runSeq7；实际Edge打开S08显示CHECKPOINT_SAVED/CHECKPOINT_SKIPPED/NOT_RECORDED与未证明恢复边界，无原始占位。最终后端 **1457/0/0/23 skipped（06:51）**、前端五门禁 **141文件/994测试**全绿、clean JAR **99,194,275 bytes（16:20:24）**。已读取到事件不等于恢复链已成立；仍未完成。详见 [实机验证第31节](<实机验证/README.md>)。
>
> **2026-12-19 续作十六（此前，最终JAR窄屏与键盘冒烟，无源码变更）**：Edge 390×844 CSS px 打开旧运费真实reader，document scrollWidth=390=innerWidth，无页面横向溢出；真实键盘聚焦 `teaching-open` 按 Enter 打开面板，随后6次Tab依次落到收起对照、运行终点、当前动作、当前分支、改为独立作答、为什么这样看，均可聚焦可见按钮/summary。通过运行终点→全部相关项→S08，面板宽366、右缘378≤390，正文1334字符含LIMITED/预算边界且无 `{max}` 等原始占位。**只是390px窄屏+键盘冒烟，不是原生浏览器200%缩放、双主题/双语全排列或读屏验收**。详见 [实机验证第30节](<实机验证/README.md>)。
>
> **2026-12-19 续作十五（此前，S08 只读展示已保存检查点元数据、仍不声称恢复）**：引擎 `RunCheckpointStore`/`RunCheckpointRepository` 已保存 `checkpoints`，教学快照原先完全未读。现可选加载仅元数据 `CheckpointFact`（id但不展示、version/stage/rounds/tools/elapsedMs/engine/createdAt），刻意不把 `toolResult`/正文/校验和带入卡；S08 非空才展示数量及逐条保存字段，并新增“只证明保存过元数据，不证明 RESUMED/RECOVERY_STARTED/恢复成功/恢复后预算”。无费用但有检查点时明确费用账本未读到（不写0），不再说没有检查点；有费用无检查点仍提示未读到/未证明恢复。`TeachingGeneratorTest` 20/20、`TeachingApiIntegrationTest` 4/4；新增实际 `RunCheckpointStore.checkpoint` 持久化后经认证教学 API 读到的断言。最终后端 **1457/0/0/23 skipped（06:54）**、前端五门禁 **141文件/994测试**全绿、clean JAR **99,908,497 bytes（16:06:06）**。隔离历史库 `CHECKPOINTS=0`，保存元数据仅夹具/集成验证，恢复成功仍未证明。详见 [实机验证第29节](<实机验证/README.md>)。
>
> **2026-12-19 续作十四（此前，费用账本从真实持久化到教学API贯穿验证）**：上一续只有内存快照单测；本轮在 `TeachingApiIntegrationTest` 新增真实Spring/H2集成：先通过认证 `/api/tasks` 创建并等待确定性运行，使用真实 `RunCostLimitEntity` 生命周期（reserve→settle→reserve→unknown settle）与 `CostReservationEntity`（settle/cancel/unknown settle）经 `RunCostLimitRepository`/`CostReservationRepository` 持久化，再走认证 `GET …/reader/teaching?mode=GUIDED&focus=OUTCOME` → snapshotToken → 完整 S08 卡。实际断言累计 max10000/reserved1500/settled3000/unknownCalls1/overage0，3条逐笔按 createdAt/加载顺序为 SETTLED、CANCELLED、UNKNOWN，null结算额显示UNKNOWN，旧noReservation/noCost文案缺席、新边界在场且无题。`TeachingApiIntegrationTest` **4/4**；后端全量 **1457 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:34）**；clean后的最终JAR **99,186,234 bytes（15:53:14）**（较小因清理了此前重复 package 累积的旧哈希静态资源，不是缩水功能）。前端未改，沿用上一轮五门禁141/994全绿。详见 [实机验证第28节](<实机验证/README.md>)。
>
> **2026-12-19 续作十三（此前，S08 接通实际费用账本只读投影）**：费用预留/结算并非没有数据——引擎已有 `cost_reservations` 与 `run_cost_limits`。只读 TeachingSnapshot 新增可选费用事实，TeachingSnapshotLoader 在同一 REPEATABLE_READ 快照中读取；旧构造/缺依赖仍空/缺失不推断。S08 在有账本时展示真实累计（费用上限、仍挂起预留、已知结算累计、未知调用数、超支）与按加载顺序的每笔留存行（status、原预留、settled 或 UNKNOWN、overBudget）；未知不补0，不从上限减累计推余额，不造逐次转移顺序，不再谎称无费用记录；无账本旧路径保留原边界。确定性快照夹具覆盖 SETTLED/CANCELLED/UNKNOWN/OVER_BUDGET、有累计无逐笔、无账本三分支。最终后端 **1456/0/0/23 skipped（06:52）**、前端五门禁 **141文件/994测试**全绿、JAR重打包；隔离历史库 `cost_reservations=0`、`run_cost_limits=0`，故真实运行未观察到新费用事实，仅证明最终JAR上下文/查询健康且无行路径保留旧文案，不冒称收费模型已验收。详见 [实机验证第27节](<实机验证/README.md>)。
>
> **2026-12-19 续作十二（此前，S08 展示任务级角色/工具种类预算）**：S08 原只看 RunSnapshot 各项上限，遗漏同在只读快照里的 TaskDefinition.roleBudgets/toolBudgets。现非空才展示为 TEXT 事实，按枚举名排序、仅列真实配置（角色可只配 maxModelCalls 或 maxToolCalls；工具种类=配置上限），不显示 used、不推算剩余、不等同于 maxPerTool/总次数；仅任务配置预算、运行级上限全空时 S08 也会出现。双语模板补齐，空映射仍不生成假事实。后端 **1456/0/0/23 skipped（07:02）**、前端五门禁 **141文件/994测试**全绿、JAR重打包；七个历史隔离运行的全卡实读均未记录角色/工具预算映射，新事实仅确定性夹具验证。详见 [实机验证第26节](<实机验证/README.md>)。
>
> **2026-12-19 续作十一（此前，S08 完整消费已记录连续相同工具上限并纠正活跃运行锚点）**：`RunSnapshot.maxIdenticalTools` 已记录却既未计入 S08 的限额存在判断也未展示；现仅当实际该字段非空时展示“连续相同工具调用的上限”，不混同单工具总次数，不推算剩余；仅有此限额的真实夹具仍生成 S08。另修正上一续“S08一律挂终点”的过宽描述：只有终止运行才有真实终点；RUNNING/PAUSED 等仍可取消状态若已有真实模型或已开始节点，只用它作为全局限额事实的展示位置（不称触发者），连真实动作都没有则不出无锚点卡，避免把未终结的 `act_outcome` 当成真实动作。新增单测含 LIMITED 无模型仅相同上限、RUNNING 有模型仅相同上限、终止既有断言。后端全量 **1456/0/0/23 skipped（07:15）**、前端五门禁 **141文件/994测试**全绿，最终JAR重打包；当前七个历史隔离快照未记录 maxIdenticalTools，因此新事实仅在测试夹具验证，不冒称历史实机已展示。详见 [实机验证第25节](<实机验证/README.md>)。
>
> **2026-12-19 续作十（此前，S06 消费全部已记录缓存/前缀字段）**：S06 原来只把 localPrefixHitRatio 或 vendorCacheHitTokens 非空当观测，遗漏已记录的 vendor miss/write、仅前缀摘要/断层记录；预览也不展示 miss/write。现在任一真实字段存在即生成该调用的 S06；区分 hit/miss/write 单位与口径，缺失仍未上报并写“计数未全部上报”，不补0、不推算供应商命中率/费用/压缩。仅有本地比值+供应商 hit 的旧题保持，无依据不硬出题。新增双语标题/事实/预览占位（`-` 只是未上报展示，不是0），后端全量 **1456/0/0/23 skipped**、前端 **141 files/994 tests及五门禁全绿**；最终隔离 JAR 真实历史运行与 Edge 已确认新事实/占位显示且无未展开模板。详见 [实机验证第24节](<实机验证/README.md>)。
>
> **2026-12-19 续作九（此前，最终状态前端五门禁复跑）**：在累计后端/文档完成后对同一份未修改的前端源码重新实跑：`format:check`、`lint`、`typecheck`、`test`、`build` **全部退出0**；Vitest **141 files / 994 passed**，Vite **built in 13.85s**。本轮无前端/后端源码变更，后端沿用最终 `1456 tests / 0 failures / 0 errors / 23 skipped`；没有把测试警告输出误报成失败。详见 [实机验证第23节](<实机验证/README.md>)。
>
> **2026-12-19 最终行动清单（此前交付物，无代码变更）**：由最终隔离 JAR 实际读取 seven 个隔离样本（五个历史复核样本92行 + origin采集开/关确定性运行各16行）逐动作输出完整脱敏清单 [行动清单-最终隔离验证.csv](<实机验证/行动清单-最终隔离验证.csv>)，另有 [运行终点清单](<实机验证/行动清单-最终隔离验证-运行终点.csv>)。**124行=117动作+7运行终点，0 GAP**；每行含样本、runId、action序号/ID/kind、推荐规则与标题键、relation、related数量、全部可用规则键、精确GUIDED/ACTION路径及降级原因。只含标识、枚举/规则键，无模型正文、密钥或用户文件内容。详见 [实机验证第22节](<实机验证/README.md>)。代码/最终JAR/1456项测试与上一节一致。
>
> **2026-12-19 续作八（此前，S08 统一归到运行终点）**：上一续仅给无模型加了终点回退，有模型时仍把全运行预算/终止事实任意挂到第一条模型。现 S08 **一律**使用真实 `act_outcome_<runId>`，不再把运行级限额归因给任一模型调用。最终隔离 JAR 实机：旧运费 LIMITED 运行 `focus=OUTCOME` 主卡 T01，全部相关项71个中含 S08 且 anchor 为运行终点；Edge 实点运行终点→展开全部相关项→S08 卡成功，显示 LIMITED、maxRounds8/used8、maxTools10/used8、耗时、MODEL_ROUND_LIMIT 以及不推算余额/费用/检查点的原文边界。默认全量 **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:32）**，JAR重打包。详见 [实机验证第21节](<实机验证/README.md>)。
>
> **2026-12-19 续作七（此前，S09 回到记录的派发父动作）**：S09 原先把每一条子任务账本都挂到全运行第一条 ModelData 的动作，和账本实际记录的 `parentNodeId` 无关。现优先用精确 nodeId 定位真实计划节点 `act_node_…`；旧账本回落的父实例标识仅在对应节点唯一，或确有该 agentId 的模型记录时才定位；已终止且无法解析则归到真实运行终点，进行中且完全无法关联宁可不生成错误关联。`TeachingGeneratorTest` 新增精确父节点、旧父实例/父模型回退、复用节点歧义和未知实例负例，仍只陈述 ledger 边界、不声明授权继承/返回采用。最终默认全量 **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:39）**、JAR重打包。详见 [实机验证第20节](<实机验证/README.md>)。
>
> **2026-12-19 续作六（此前，S08 运行级事实不再依赖首条模型）**：S08 的限额/stopCause 是运行级事实。原 `addS08` 在没有 ModelData 时直接 return，导致在首次模型派发之前就被受信检查阻断的真实运行（仍已有预算与本轮计数）完全没有 S08。现在有模型时保持原锚点兼容，无模型时落到运行终点 `act_outcome_<runId>`，仍只重放实际记录、不推算余额/费用/检查点。新增回归覆盖该分支；最终默认全量 **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:34）**，JAR 重新打包成功。详见 [实机验证第19节](<实机验证/README.md>)。
>
> **2026-12-19 续作五（此前，教学 API 小载荷基线）**：最终隔离 JAR 上以真实 Edge 临时会话串行测旧运费运行 29 个动作的 GUIDED/ACTION 教学摘要：3 次预热后 8 轮共232请求，全部200；ms均值21.06、p50 19.90、p95 31.00、p99 43.30、max56.30，44.72 req/s（含浏览器 fetch/读文本）。API 文本仅4.6–6.4千字符，**不是**大载荷或全卡正文基准，也未设性能阈值/并发压测；不能据此宣称性能验收完成。详见 [实机验证第18节](<实机验证/README.md>)。
>
> **2026-12-19 按动作验收续作四（此前，补充 S07 完整入口）**：S07 原实现每个冻结装配只取 `memoryMatches.findFirst()`，虽写“另有N条”但其余真实注入记忆没有任何入口。现每条非空、有 ID 的真实记录各自生成 S07 候选，使用自身的记忆 ID、类型、版本、分数、召回原因与 basis；缺 ID 的记录跳过、无记录不生成。未新增候选/淘汰/正文/影响的观测或题型，相关限制原样保留。该轮仅改后端教学生成器；`TeachingGeneratorTest` 20/20、相邻预览 5/5、HANDOFF 3/3通过；最终默认全量 **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:31）**、重新打包成功。证据见 [实机验证第17节](<实机验证/README.md>)。
>
> **2026-12-19 按动作验收续作三（此前，覆盖更早计数）**：历史只读 Bug 兼容回归已真正修复，不是删/跳过测试。旧十参请求（bugId 非空、entryKind 缺失、writeEnabled=false）现在由标准路由送入专用只读 `bug-analysis`：真实固定容器复现检查 → 只读定位 → 无工具独立审查；最终仍 `BLOCKED / VALIDATION_MISSING / EXECUTION_BLOCKED`，原因明确“未授权写入，未执行修复和回归验证”，绝不报已修复。`BugWorkflowIntegrationTest` 原样通过 1/1；新增 `LegacyBugReadOnlyCompatibilityIntegrationTest` 1/1；现代 Docker 门控 25/25 不回归，四套门控合计 27/27。后端 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS (06:41)**；隔离最终 JAR 实跑也得到同一未修复终态，写工具 0、授权文件 SHA-256 未变、saved Bug check 为 REPRODUCE/FAILURES_OBSERVED。详见 [实机验证第16节](<实机验证/README.md>)。
>
> **2026-12-19 按动作验收续作二（此前，覆盖更早计数）**：在全部 5 个历史隔离样本（活动、运费两轮、蓝鲸及较早紧缩轮）共 **92 个动作**上以最终 JAR 重建 reader 教学页，**0 GAP**；模型调用 27/27 均有自身观测对应的 S06 入口。S06 从“全运行只选最完整一条”改为**每个有真实缓存观测的模型派发各生一条**，无观测仍不出；旧未绑定交接的截断 SDK 输入信封现在只在既有 2 KiB 前缀内解码为可读文本，不补全文不造绑定。浏览器复核 S02→E02→原位返回同动作。后端 `mvn -B clean test` **1453 tests / 0 failures / 0 errors / 22 skipped / BUILD SUCCESS**；新隔离 PG16+pgvector **8/8**；Docker 门控现代 Bug 25/25 通过，旧只读 Bug 兼容回归仍 **1 error（未修复）**。详见 [实机验证第15节](<实机验证/README.md>)。

## 1. 结论摘要

| 批次 | 状态 | 实际完成 | 未完成 / 风险 |
|---|---|---|---|
| A 历史只读 | 后端规则、API 与前端基础对照 UI 已落地并有本地测试 | 六类规则（T01/B01/S03/S04/W01/V01）、确定性选题/排序/令牌、`/reader/teaching*` 三个接口、只读稳定快照、可选能力 `teachingContrastV1`、MockMvc 开关/鉴权/CSRF/错误/过期测试 | 没有真实 PostgreSQL / Docker 验证；没有真实模型/真实用户数据验收；不覆盖全部 S01–S09 机制 |
| B 来源增强 | **存储/读侧地基 + 保守多依赖采集切片 + 次要说明/多父/冲突卡；真实端到端未验证** | 新增 H2 V27 / PG V17 表、实体/仓库；`TeachingSnapshotLoader` 读入 `inputOrigins`（H2 直接元数据与块删除级联测试）；新增 `AgentInput.Origin`、多依赖 DERIVED_FROM 元数据旁路（各自 inputOrdinal）、`Msg.metadata` → `ControlledModel` → `EvidenceLedgerService` 保守写入与键计算；来源随 PublishRequest 在结构块预留的同一事务写入；读侧生成 S04 无题目单父/多父派生说明候选卡，重复 ordinal 的多来源生成无题目 CONFLICT 候选卡与 ORIGIN basis；写入有每块 >64/总 >256 整组省略的保守配额 | 仅无 toolEvidence 的 DERIVED_FROM 提示；摘要父集合转移、复杂字段、异载荷撤回未实现；候选 ready=false、优先级 6，可能作为次要候选被截掉且没有练习反馈；SDK 全链路、真实模型重试/双订阅与 PG 实机未验证；分片落盘/最终发布仍是独立步骤 |
| C 产品闭环（范围） | 可用的前端对照面板与双语反馈闭环已接入阅读器；S05 有后端保守题面切片 | 阅读器可选入口 → 对照面板（材料/事实/限制）、服务端重建选项与 COMPARE 计数输入、ANSWER/REVEAL、CORRECT/INCORRECT/REVEALED 反馈、RETRY/辅助标识、409 手动核对、原始记录弹窗复用、独立模式收紧、键盘可操作按钮/焦点、中英 1:1 词典；S05 网关检查可问记录数/非 PASS 计数或唯一非 PASS 门名的 LOCATE（`TeachingGeneratorTest` 10） | 这不是完整 C 验收：S01/S02/S06–S09 的专项教学界面、S05/E01 条件—结果推演、E01/E02 教学入口/实验结果返回、L2/L3 全量解析视图打磨、390px/200% 真实浏览器走查等没有完成或只复用现有阅读器能力 |
| D 发布验证 | 仅做了本地自动化与交接 | 规则向量、MockMvc 集成、前端全量回归、构建与 D14 重试单测结果见下 | 真实模型、PG/Docker、性能对比、真实浏览器、真人试用、陌生任务、上线开关演练均为待验证；B 未完成导致 D02/D03/D11 强采集部分空缺 |

当前默认开关：`teaching.enabled=false`、`teaching.capture-origins=false`。只在本地测试中显式打开 `TeachingSettings.enabled`；A 批功能不依赖任何新表，也未改历史迁移。

## 2. 本次关键实现

### 2.1 后端

- 新增 `backend/src/main/java/dev/workbench/delivery/reader/Teaching*.java`：规则、证据索引、词典题目支持、生成器/排序、条目快照令牌、只读投影、预览读取、Engine、Controller。
- 新增 `backend/src/main/java/dev/workbench/store/TeachingSettings.java`、`TeachingSnapshot.java`、`TeachingSnapshotLoader.java`。
- `ReaderProjectionStore.loadTeachingSnapshot(runId)`：挂起外层事务，最多三次独立加载并首尾比较水位/实际快照版本；持续变化返回空 → 上层 `UNSTABLE`。事实指纹把留存记录、块、链接、模型/工具表、网关检查、运行状态/停止原因等纳入，不只依赖 `evidenceVersion`。
- `ReaderProjector` 仅在 `teaching.enabled=true` 时向现有 overview `capabilities` 加 `teachingContrastV1: true`。缺失时不改变旧 2.1 响应，也不改变旧接口/命令语义。
- `ReaderController` 构造器新增 `TeachingSettings` 注入；原阅读接口行为未变。
- `TeachingController`：GET `/api/runs/{runId}/reader/teaching`、GET `/teaching/{cardId}`、POST `/teaching/evaluate`。统一 `Cache-Control: private, no-store`，沿用认证/CSRF/Ownership；错误映射 404/410/422/413/409/503。响应不含 `correctChoiceId`、内部 authority 或反馈表。
- 预览只通过受限切片读取（每块 ≤2048 bytes），不把历史正文/分片整包塞入教学首屏。

### 2.2 前端

- `src/api/reader.ts`：补充 `TeachingFocus / TeachingPage / TeachingCard / TeachingFeedback / Teaching*` 类型与 `teachingPage / teachingCard / teachingEvaluate` 薄封装；overview capability 增加可选 `teachingContrastV1`。
- `src/features/reader/TeachingContrastPanel.tsx`：实际对照面板。
  - GUIDED 显示标题、事实、限制、原理折叠区与依据高亮；INDEPENDENT 只用中性标题/原始角色/中性选项，答前不显示限制、原理和关系提示；服务端返回独立模式后不自动放宽。
  - 选择题只提交服务端 `choiceId`；COMPARE 只接受 0–9 位十进制字符串，不接受表达式；REVEAL 不带 choiceId/count。
  - 反馈按 verdict 展示正文与高亮依据；INCORRECT 可再试，再答时显示辅助作答；CORRECT/REVEALED 收起输入；REVEALED 使用服务端返回的引导版同卡。
  - 409 `TEACHING_STALE` 不判分、清空旧选择/计数，展示“重新核对”按钮；不自动后台重答。旧卡加载中保留原标题与内容。页面/卡片 404 清空旧卡并请求重新核对访问。
  - “再看一处”仅先取 card 详情再展示；不直接信摘要槽位。材料打开已有 `PayloadReaderModal`，并传回点击的 actionId/actionRevision/blockId；没有块锚点时走动作定位。
  - 只使用现有主题变量/令牌，不注入 HTML，不调用任务命令或模型 API（只调用三个 teaching API）。
- `src/features/reader/ReaderPageShell.tsx`：仅在 `overview.capabilities.teachingContrastV1 === true` 时显示入口；打开对照自动 PIN，保留原阅读锚点；收起后回到原阅读器并尝试还焦入口；账户/运行/撤权/切导航会关闭对照并清内存辅助状态。
- `src/features/reader/readerReducer.ts`：`ReadingAnchor.view` 增加 `CONTRAST` 类型。
- `zh-CN.json` / `en-US.json`：新增 195 个 `teaching.*` 键（含 `teaching.ui.*` 前端界面键），1:1 对齐；未修改旧 2.1 `learn.*` 教学路径。

## 3. 本地验证记录（实际执行）

后端（工作目录为仓库根；根 `pom.xml` 管理 Maven 工程）：

```powershell
mvn -q "-Dtest=TeachingSnapshotStabilityTest,TeachingApiIntegrationTest,TeachingGeneratorTest,TeachingRulesVectorsTest,TeachingPreviewReaderTest" test
```

结果：退出码 0；S05 切片加入后的最近一次合并回跑：`TeachingApiIntegrationTest` 3、`TeachingGeneratorTest` 10、`TeachingRulesVectorsTest` 2、`TeachingSnapshotStabilityTest` 4、`TeachingPreviewReaderTest` 4，共 23 通过。另同目录既有 `TeachingProjectionTest` 4 个报告也通过（未包含在该 `-Dtest` 选择器中，可能为之前运行遗留报告）。

- 20 条判定向量（VERIFY 7 / WRITE 4 / ORIGIN 5 / RANK 4）通过真实 `TeachingRules` 参数化测试；测试资源与 `docs/详细设计/InsideAgent_2.2/教学判定向量.json` 字节一致。
- API 集成测试真实启动 Spring/H2（Flyway 现为 27 个 H2 迁移），覆盖：关闭→503/无能力、开启→能力、他人→404、纯文本 B01 展示、无 `correctChoiceId`、CSRF 拒绝、ANSWER 对/错、REVEAL、独立模式去提示、卡片 GET、非法条件 422、超长计数 413、令牌篡改 409、新证据后旧令牌 409 并刷新成功、关闭后旧令牌 503；后续补测还验证了带显式迁移启动记录时服务端把请求 `GUIDED` 收紧为 `INDEPENDENT`、卡片 GET 同样中性且无事实/限制/题目，以及直接插入的 `reader_input_origins` 行可经稳定快照读入（仅读侧地基测试，不是真实采集）。测试中对比了证据记录/块计数不随判分改变。
- 前端全部检查（`frontend/user-workbench`）：
  - `npm run format:check` 通过。
  - `npm run typecheck` 通过。
  - `npm run lint` 通过（无 error/warning）。
  - `npm test -- --run`（S05 中英词典键加入后的最近一轮）：**140 个测试文件、987 个测试全部通过，退出码 0**。新增：`TeachingContrastPanel.test.tsx` 5、`TeachingI18n.test.ts` 2；`ReaderPageShell.test.tsx` 新增 2 个能力门控/入口测试（该文件共 5 个测试）。后续补测覆盖服务端强制独立模式、候选 404 清卡并重新核权、Esc 关闭面板；`format:check`、`typecheck`、`lint`、`build` 也已重跑通过（构建仅保留 Vite 大 chunk 警告）。
  - `npm run build` 通过（Vite；有现存 chunk 体积提示，不归因于本次）。
- 真实 `TeachingSnapshotLoader` 的 Spring/H2 只读事务路径由 `TeachingApiIntegrationTest` 的页面加载间接覆盖；`TeachingSnapshotStabilityTest` 覆盖“连续变化返回空/最多 3 次”和 `snapshot` 版本不符时重试的确定性逻辑，不是并发压测。
- `TeachingPreviewReaderTest` 覆盖 preview 的有界读取：最多请求 2048 bytes、截断加省略、MODEL_CALL JSON text 解包、非 COMPLETE/WRITING/修订不对时零读取、分片异常封闭为空预览。
- 新增 H2 V27 / PG V17 迁移后，`FlywayMigrationCompatibilityTest` 重跑结果：5 tests、0 failures、1 skipped（其硬编码迁移版本/表数已按新迁移更新为 27 和 116）；`SchemaMigrationTest` 4 tests 通过；`TeachingApiIntegrationTest` 3 tests 通过。PG Docker 实际脚本执行仍未在本机验证（跳过项不代表 PG 已验证）。
- `TeachingApiIntegrationTest` 另在 H2 验证了新表外键的目标块删除级联：删除 `evidence_blocks` 目标块后 `reader_input_origins` 行自动消失。该验证只覆盖直接元数据行，不代表真实采集链已接通。
- 新增 B 保守采集单测：`ControlledModelInputOriginTest` 3 tests 通过（USER 首 TEXT 块映射、错形元数据丢弃、正文摘要不匹配时丢弃旧来源）；`EvidenceLedgerServiceTest` 9 tests 通过（含单依赖 origin 持久化、同 attempt 校验与键断言、每块 64 条上限整组省略）。`ControlledModelTest` 8、`AgentScopeExecutorPromptSectionsTest` 10、`AgentScopeIdentityChainA0Test` 8 回跑均通过；这些不是 AgentScopeExecutor 经 SDK 的全链路采集验证。
- 新增 `AgentScopeUserOriginPropagationTest` 1 test 通过：真实 SDK `ReActAgent` + mock `Model` 验证初始 USER 消息 metadata 被带到最终模型请求的 messages 中；只验证传递，不代替 `AgentScopeExecutor` → `ControlledAgentRuntime` → 台账的完整链路。
- 真实 PostgreSQL 16 + pgvector（Docker Desktop 已运行，临时容器 `insideagent22-pg-test`，独立端口 55432/库 `insideagent22_test`，显式 `WORKBENCH_PG_URL/USER/PASSWORD`）运行 `PostgresPgVectorIntegrationTest`：**5 tests 通过**；`freshEmptyPostgresSchemaAppliesAllV1ToV16MigrationsCleanly` 的旧断言已更新为实际 V1–V17、建齐 7 张 A1/A2/B 表（含 `reader_input_origins`）。该测试同时验证 pgvector 扩展/HNSW、历史迁移标记、向量隔离与真实 PG 长文本读写；临时容器在验证后删除，未接触用户数据库。
- 上述 B 切片相关 6 个测试类合并回跑：`ControlledModelTest` 8、`AgentScopeExecutorPromptSectionsTest` 10、`AgentScopeIdentityChainA0Test` 8、`AgentScopeUserOriginPropagationTest` 1、`ControlledModelInputOriginTest` 2、`EvidenceLedgerServiceTest` 9，共 **38 通过**、退出码 0。仍不是完整装配/台账贯穿测试。
- 读侧 `TeachingRuleBook.addS04WorkflowOrigins` 新增候选卡单测（`TeachingGeneratorTest` 9 tests 通过）；新增 4 对 zh/en 词典键通过 `TeachingI18n.test.ts` 2 tests 与 `format:check`。这验证的是生成器对合成快照的说明卡，不是实际 SDK 采集后的页面。
- 全量后端 `mvn -q test`（仓库根；来源正文摘要防护与 S05 状态分支加入后的最近一轮）退出码 0：Surefire 汇总 **1431 tests、Failures 0、Errors 0、Skipped 22**。此前 `ReadOnlySideEffectProbeA0Test` 遇到的 Windows `data` 文件锁在本次重跑中不再出现，并未删除用户数据或绕过探针。默认全量中 `PostgresPgVectorIntegrationTest` 5 与 `PostgresReaderInputOriginIntegrationTest` 1 因未设 PG 门控而 skipped；两类已另行在隔离真实 PG 容器分别跑过 5/5 与 1/1 通过（见上）。

## 4. D01–D14 状态（诚实版）

| 项 | 状态 | 本次证据 / 缺口 |
|---|---|---|
| D01 | 部分通过（单测层） | `TeachingGeneratorTest` 覆盖重排/改名/换语言/插入无关搜索后卡 ID/语义与事实指纹变化；不依赖客户端数组次序的排序有向量与生成器测试。未做真实模型多语言/课程 ID 移除端到端 |
| D02 | A 层部分通过；B 缺口 | 索引只认同运行/有效 link；无链接降级单侧。没有新来源采集，因此多父/重试/双重订阅真实采集未验证 |
| D03 | 规则层通过（无新强边） | S03/S04 规则不把 USER 文本当来源绑定；伪造文字不创建证据 link（现有模型/链接层）。B 采集未实现，无法声称伪造检测端到端 |
| D04 | 部分通过（规则/生成器） | V01 只对成功原子写入 afterSha256 发缺口；读回匹配/旧版结果不背新版本；W01 按成功原子提交与完整前后摘要比较。未覆盖全部真实工具/检查载荷形态 |
| D05 | 部分通过 | B01 双侧/单侧/EMPTY、W01 冲突无 prompt、CONFLICT 无题；S03/S04 单侧、UNBOUND、CONFLICT 生成器单测；没有全矩阵 UI 端到端 |
| D06 | 仅局部 | 所有文本经 React 文本节点；未使用 `dangerouslySetInnerHTML`；语言插值不递归替换；`TeachingPreviewReaderTest` 验证预览最多 2 KiB 扫描、240 码点短预览，JSON 严格解析失败退回原文片段，截断/缺失不补写。未对恶意标记/超大数组/200% 真实浏览器做专项验收 |
| D07 | 部分通过（MockMvc/前端单测） | 他人 404、令牌篡改 409、新证据后旧令牌 409、关闭后 503、前端 409/404 状态处理。未做真实撤权/墓碑浏览器复现 |
| D08 | 未完成 | S01/S02/S05–S09 没有本次新增专项规则/界面验收，不能把 S03/S04/W01/V01/T01/B01 的通过冒充全机制覆盖 |
| D09 | 未完成 | 未实现/未验收模拟与真实实验（E01/E02）返回路径；未验证固定位置与真实待办并存 |
| D10 | 部分通过（自动化） | 双语词典 1:1、选项中性模式、键盘按钮、H2/UI 状态单测；未做 Figma/真实浏览器 390px/200% 缩放/焦点回环的实机验收。Figma HTTP 405 无法读取，设计以本地 2.2 文档与概览补充 |
| D11 | 部分通过 | H2 V27/PG V17 `reader_input_origins` 已落地；H2 `FlywayMigrationCompatibilityTest`（5 运行、0 失败、1 skipped）与 `SchemaMigrationTest`（4 通过）覆盖空库、旧历史副本、版本/表数；真实 PostgreSQL 16 + pgvector 临时容器 `PostgresPgVectorIntegrationTest` **5 通过**，空 schema V1–V17、7 张 A1/A2/B 表；`PostgresReaderInputOriginIntegrationTest` **1 通过**（PG 保存/读回来源行，删除目标块后 FK 级联清行）；`TeachingApiIntegrationTest` 验证 H2 同级联。**未完成**：PG 事务回滚/同键异载争议撤回/并发配额竞争未专项验证 |
| D12 | 未验证 | 只有既有 `ReaderPerformance.test.tsx` 回归通过；没有 2.1 vs 2.2 同环境基准，不能报 p95 达标 |
| D13 | 仅局部计数断言 | API 集成断言判分前后 evidence_records/evidence_blocks 计数不变，前端只调用 teaching API；未固定模型网关/任务事件/DB 写/工作区指纹做全链路零副作用测量 |
| D14 | 部分通过 | 重试单测覆盖连续水位变化 3 次→空和 snapshot 版本不符；API 集成覆盖新记录到达后旧 token 409 并手动刷新，并显式断言新旧页面的 `evidenceVersion`/`lastRunSeq` 水位完全相同（直接落库的附表事实变化仍被事实指纹发现）。未验证真实并发写者之间的事务竞争/隔离压测，需补证 |

## 5. 已知风险与限制

1. **B 未实现**：`teaching.capture-origins` 目前只是配置占位，没有新表、没有 `AgentInput` origins 旁路、没有受信落点保存。新运行的 S04 只能依据旧的证据链接；无链接块按 UNBOUND/GAP 不造边。不要对外声称“已采到新强证据”。
2. **A 的规则可用但形态覆盖有限**：V01 仅对成功原子写入且有 afterSha256 的 group 发缺口；W01 仅统计成功的原子提交；S04 依赖已有 `evidence_links` 与工具/模型记录；真实供应商 schema 变体需要 B 或后续补测。
3. **未做真实模型/性能/真人验收**：全量默认 `mvn -q test` 已干净退出 0（1430 tests，Skipped 22，其中含未设门控的 PG 类）；真实 PG 已单独以隔离容器验证 5+1 tests 通过。真实模型、浏览器/200% 走查、性能对比与真人验收仍未完成。
4. **UI 是阅读器中的对照面板，不是完整 2.2 产品重构**：沿用现有 Reader 的壳、Inspector、PayloadReaderModal；未实现所有设计中的 L1/L2/L3 专项打磨、E01/E02、所有机制入口及 Figma 路线完整走查。需要真实浏览器做窄屏/200%/键盘焦点验收。
5. **Figma 链接**：此前尝试读取 HTTP 405，无法将其作为已验证视觉依据；以本地 `docs/产品文档/InsideAgent_2.2/交互与视觉.md`、`docs/概要设计/InsideAgent_2.2_教学对照概要设计.md` 与 `lab.html`（仅设计参考，不作业务逻辑）补充。
6. `TeachingApiIntegrationTest` 在 MockMvc 测试结束/上下文关闭时可能打印 Mock 运行取消的异步栈日志；Surefire 结果为 passed，未影响断言，但真实环境仍需验证关闭运行/上下文清理的日志噪声。

## 6. 下一步（按优先级）

1. **B 来源增强**（下一批必须先做）：存储/读侧地基已加 H2 V27 / PG V17、实体/仓库与 `TeachingSnapshotLoader.inputOrigins` 读取；尚需在 `WorkflowScheduler stepInput` 同一次遍历生成依赖元数据，在 `AgentInput` 用可选 origins 字段传递，在 `ControlledModel` 发布前解析最终 request 的块落点并事务内保存（先块、后引用、再推进 head 水位；非法/超配额整组省略，不重试模型、不写正文），并让 `TeachingEvidenceIndex`/规则消费 origins、加 `teaching.capture-origins` 写入门控。补 D02/D03/D11 与 H2/PG 集成。
   详细待办、禁止事项与完成门槛见 [B-来源增强_待实现](<B-来源增强_待实现.md>)。
2. **D 验收补齐**：完整 `mvn -B clean test`、PG/Docker（隔离测试库）、真实模型隔离工作区、2.1 vs 2.2 性能 p50/p95、真实浏览器/390px/200%/双语/键盘/撤权/Return Focus、D13 零副作用全链路、D14 附表并发变更；补 D08 全机制和 D09 E01/E02 返回。
3. 在这些证据完成前，保持 `teaching.enabled=false`、`teaching.capture-origins=false` 为默认，不宣称目标全部完成。不要提交或推送；不要触碰用户的本地文档和 `backend/cp.txt`。

## 7. 2026-12-18 续作增补（最新进度）

- 详见 [九大机制专项验收矩阵](<九大机制专项验收矩阵.md>) 与 [实机验证/README.md](<实机验证/README.md>)。
- 新增/修改后的关键能力：S05 重写（CAS/字节限制操作数、PASS/DENY/非 PASS 区分、ATOMIC_WRITE_COMMIT/POST_WRITE_VERIFY 后续事实、LOCATE 选择型题、只读 NOT_APPLICABLE 说明）；B 批来源增强（`WorkflowScheduler.originsForDependencies`，`EVIDENCE` 与 `TOOL_CALL→TOOL_EVIDENCE` 类型化来源，`EvidenceLedgerService` 校验/键，S04 携带引用说明卡）；S02 装配决策 `AgentAssemblySnapshot.AssemblyDecisionView` + `AssemblyFact` 扩展 + 原因卡/题；S01 planNodes 依赖规则；S06 前缀/供应商缓存观测切片。S05 通用放行卡 priority 改为 6，使 CAS 等有决定性依据的 S05 卡优先进入前三候选。
- 最终验证（2026-12-18）：`mvn -B clean test` → 1448 tests / 0 failures / 0 errors / 22 skipped / BUILD SUCCESS；前端 `format:check`、`lint`、`typecheck`、`test`（141 files / 992 tests）、`build` 全部 exit 0（仅 chunk 警告）。真实 Edge + Playwright 在隔离 H2 副本（`teaching.enabled=true`、端口 18088、临时测试账号）走查了 S05 CAS PASS 卡、正确反馈、独立作答、中英/亮暗/390px/720 宽；未对用户原库迁移或写入。证据截图在 `docs/交接/InsideAgent_2.2/实机验证/01…07*.png`。
- 2026-12-18 三续：S05 卡带 `experiment=E01`、S02 写授权仍有效的卡带 `experiment=E02`；`TeachingContrastPanel` 新增实验入口按钮，`ReaderPageShell` 点击后关闭对照、选中锚点动作并打开既有 ExperimentLabView。真实浏览器由 S05 卡点击进入 E01，对原动作 #10 选 CONFLICT 预测并提交 POST 得到基线 MATCH / 假设 CONFLICT 的只读 Dry-Run 对照；E02 仅组件与规则测试。前端新增 1 个 TeachingContrastPanel 测试；全量 141 files / 992 tests 通过，后端 1448 全绿。并行跑前后端全量时曾出现 1 个前端超时和 1 个后端只读遥测时序失败，各自单跑与顺序最终全量均通过（flaky 风险留档）。
- 2026-12-18 四续：S07 记忆开始有保守切片——`AssemblyFact` 映射 `Components.memoryMatches`，`addS07` 生成注入记录的 id/type/版本/召回分数/理由、边界题与限制；真实隔离副本的记忆表 0 行，所以仅有合成单测、无浏览器走查。未读取正文/候选全集/淘汰原因，不把召回分数当成回答影响。后端全量 1448 tests 全绿；前端 141 files / 992 tests 全绿。
- 2026-12-18 五续：S08 增加极保守的记录回放规则——`addS08` 只读 `RunSnapshot` 的 maxRounds/maxTools/maxPerTool/maxReportedTokens/maxSeconds/maxAgentRounds/maxAgentTools、rounds/tools/elapsedMs 与 `stopCause`，并明确标注无费用预留/结算/余额、无检查点与恢复来源，不计算剩余额度、不出判分题。仅有合成单测；无专属前端与真实浏览器验证。后端全量 1448 tests 全绿；前端 141 files / 992 tests 全绿。
- 2026-12-18 六续：在自行启动的 Docker Desktop 下创建临时 `pgvector/pgvector:pg16` 容器（127.0.0.1:55433、独立测试库），设置 `WORKBENCH_PG_TEST=true`、`RUN_DOCKER_TESTS=true` 与临时 PG 环境变量，运行 `PostgresPgVectorIntegrationTest` 5 + `PostgresReaderInputOriginIntegrationTest` 1 + `SchemaSegmentUpgradeTest` 2 → **8 tests 全通过，0 fail/error/skip**；随后删除本轮临时容器。隔离 PostgreSQL 的 Schema 迁移、pgvector/HNSW、Reader 来源投影得到实测，但其余 Docker 门控套件和 PG 并发压力未跑。详见实机验证 README 第 7 节。
- 2026-12-18 七续：S09 开始有账本回放切片——`TeachingSnapshotLoader` 在同一只读事务加载 `SubagentLedgerStore.forRun` 到 `TeachingSnapshot.subagentLedger`，`addS09` 对每个账本行生成 OBSERVED 卡，显示 callId、purpose、status、depth、toolCalls、主窗估算节省 token（标注估计）、子任务真实 token/cost 与边界题；SUCCEEDED 不等于父任务采用，账本不含输入正文、授权继承或返回产物。只有合成单测；无真实子任务样本/浏览器验证。后端 1448 tests 全绿；前端 141 files / 992 tests 全绿。
- 2026-12-18 八续：显式设置 `RUN_DOCKER_TESTS=true` 运行三套 Docker 门控测试：`BugDockerIntegrationTest` 4、`BugDynamicWorkflowIntegrationTest` 21 通过；`BugWorkflowIntegrationTest` 1 error（单独复跑同样失败，`IllegalArgumentException: Bug 修复工作流需要从 Bug 入口绑定模拟 Bug。` 于 `WorkflowTemplate.java:120`，测试第 76 行）。整批 26 tests / 0 failures / 1 error，Docker 门控尚未全绿，此失败未修复。日志 `mvn-round8-docker.log` / `mvn-round8-docker-workflow.log`。
- 2026-12-18 九续：定位 `BugWorkflowIntegrationTest` 失败：只读 bugId 旧构造请求被标准路由送入要求写授权的 `bug-fix` 模板；试改只读到 `workspace-analysis` 后触发非 bug 模板拒绝，再允许只读模板后行为变为 COMPLETED 而旧测试期望 BLOCKED/VALIDATION_MISSING。属旧 Bug 工作流与 G-2 标准工作流语义差异；试验改动已全部撤回，失败仍未修复。详见实机验证 README 第 8 节末。
- 2026-12-18 十续：第10轮真实模型小任务尝试 run `6e4fe66a-011f-478c-82d8-6d4a5ed99b5c`（隔离库副本，绑定副本默认 deepseek-flash）立即失败 `FAILED/UNCLASSIFIED_FAILURE`，原因「工作流执行被拒绝：无法解密凭据。」；ROUNDS=0、TOOLS=0、models=[]，没有发生模型调用或 token 消耗。没有读取/复制/打印凭据，未触碰真实业务库。真实模型小规模运行仍待以安全提供的测试凭据重试。截图 13、实机验证 README 第 9 节。
- 2026-12-18 十一续：新增 `S02AssemblyFlow`/`s02AssemblyFlow`，在 S02 教学卡上方按服务端事实重排角色与工具集合流程块，隐藏重复事实、缺失阶段不补造；真实历史 run 00dca076 第一轮模型调用显示 ANALYST 最终装入 READ/WRITE 搜索→实际执行 READ 两阶段（无 declared/authorized 历史维度），1440 亮色截图 14；新增 1 个前端单测，`npm test` 141 files / 992 tests 全绿。
- 2026-12-18 十二续：S02 装配流程在 Edge 390×900 暗色真实 run 复验：流程块可见且内容一致，`scrollWidth=innerWidth=390`、流程块宽 340px 无横向溢出；截图 15。历史样本仍仅两阶段。
- 2026-12-18 十三续：工作区交付审计（未提交）：`master @ c6e48ba`，`git status --short` 共 66 条（27 个 tracked modified、39 个 untracked，tracked diff 为 27 files changed / 2421 insertions / 100 deletions）；其中既有未跟踪的 `backend/cp.txt` 属无关用户文件不得纳入提交。本轮未提交、未推送、未创建 Release；18088 无监听，隔离服务已停止。
- 2026-12-18 十四续：新增 S08 快照专属面板 `S08BudgetSnapshot`（只把服务端 `teaching.s08.fact.*` 事实集中呈现，不计算剩余/费用），增一前端单测；`npm test` 141 files / 992 tests 全绿。Edge 1440 亮色真实历史 run 从第 1 轮模型点「再看一处：预算与停止」可见 `s08-budget-snapshot`：仅 BLOCKED、USER_REVIEW 和缺证边界，没有上限/已用数值；截图 16。S08 仍缺过程值/费用/检查点。
- 2026-12-18 十五续：S08 快照面板在 Edge 390×900 暗色真实 run 复验：仍显示 BLOCKED/USER_REVIEW 与缺证边界，`scrollWidth=innerWidth=390`、快照块 340px 无横向溢出；截图 17。
- 2026-12-18 十七续：修正隔离实例启动工作目录后真实模型小任务跑通——run `f45e9320-e422-41e7-8c60-cd3bb4daf12e`「为什么蓝鲸不是鱼」纯文本陌生任务 COMPLETED，2 rounds/0 tools/8475ms，2次真实模型调用共输入3662/输出1093 tokens（vender cache hit 512/384，未推算费用）。自动教学动作投影覆盖 S01、S02（两次 primary）、S06、B01、T01；截图18/19。仍缺 shipping-v1/activities-v1及其他场景；第9节的失败记录保留。
- 2026-12-18 十八续：真实内置 `shipping-v1` 两次受控运行：A run b42d7144… 5 rounds/4 tools，LIMITED/TOOL_CALL_LIMIT；B run 8225cca6… 8 rounds/8 tools，LIMITED/MODEL_ROUND_LIMIT，8条模型记录输入24796/输出2246，两次写成功均改内容且回读匹配但无目标行为验证。自动教学29 actions覆盖 S01/S02/S03/S04/S05/S08/B01/V01/W01/T01；截图20。两次均未完成教程，activities-v1 当时未运行（第21轮已真实 COMPLETED，见后）。
- 2026-12-18 二十续：更正并补全真实 shipping-v1 B 的 S05 证据——`act_tc_5203…` 对应工具为「读取授权文件」(WORKSPACE_READ/COMPLETED)，不是写入；通过显式 cardId 只读接口取到完整 `gatewayAllowed` 卡：noDenyRecorded、grantedByNode(tool=WORKSPACE_READ,version=1,effect=READ_ONLY)、riskNoApproval(LOW)、writeGatesNotApplicable、toolRecordedStatus(COMPLETED)，limits=gatewayAllowNotBehavior/checkScope。真实读路径放行证据；真实写 CAS 操作数样本仍未在本 run 走查。
- 2026-12-18 二十一续：真实内置 `activities-v1` 只读任务 run b847351b… **COMPLETED**（3 rounds/1 tool/11249ms；3 models 输入4867/输出2022；读授权文件 COMPLETED；结果晨读、观星）；超模板上限请求被正确422拒绝。自动教学10 actions覆盖 S01/S02/S03/S04/S08/B01/T01；截图21。shipping-v1 仍为两次 LIMITED，不混同。
- 2026-12-18 二十二续：按 shipping-v1 模板默认限额(10轮/16工具/180秒)真实运行 run `9899f066…` 到达人工复核门：**BLOCKED / USER_REVIEW**，9 rounds/6 tools/28591ms，9 models COMPLETED 输入29576/输出6351，4读2写(两次写改内容+回读匹配)，尚无目标行为测试证据；28 actions、规则覆盖S01/S02/S03/S04/B01/S08/V01/W01/T01，截图22。这是真实待验收，不是COMPLETED；未冒充人工批准。前两轮A/B限额是人为收紧，不是模板上限。
- 仍未实现/未验证：S08 的预留→消耗→释放/结算→剩余预算过程值、真实费用与检查点恢复；S09 的输入正文/授权继承/返回产物/父任务采用证据；S07 的候选/淘汰/正文/实际注入位置；S06 的上下文组成/预算/压缩/轮次 diff；S01 专属依赖图/调度原因；S02/S03/S06 专属视觉组件；E02 实机；真实模型小规模新运行；Docker 门控 `BugWorkflowIntegrationTest` 的失败（`IllegalArgumentException`）与 PG 并发压力；性能基线对比；原生 200% 缩放/键盘读屏；真人新手验收。`teaching.enabled` / `teaching.capture-origins` 默认仍为 false。

> 未达发布候选的当前工程交付状态汇总见 [最终工程交付状态报告](最终工程交付状态报告.md)。


- 2026-12-19 二十三续（按动作教学优先）：修复 handlers 全部 12 GAP 中 HANDOFF 与 TOOL_REQUEST；S03 绑定卡/未绑定独立材料、动作局部优先序、全部相关项按需入口、S05→E01→原位返回已补代码与隔离实机截图 23–29；origin 开关开=8 行绑定（deterministic mock run `ee551d84…`），默认关=0 行且卡片全 UNBOUND。后端 1452/0/0/22 skipped、前端 141/994 五门禁全过。详见实机验证第14节；后续真实验收边界未变，不能称 D01–D14 完成。


- 2026-12-19 二十四续：5 个隔离历史运行 92 个动作重建 0 GAP；旧五类交接均显式 S03 主卡（历史无来源行=unbound）；真实模型调用 27/27 有其观测对应的 S06 候选（未观测不造）；旧未绑定输入预览在 2 KiB 内解开截断 SDK 文本信封；S02 装配→E02→原位返回同一模型动作实机通过。后端全量 1453/0/0/22 skipped，前端沿用同源码五门禁 141/994 全绿；PG8/8通过、Docker 现代 Bug25/25通过，历史只读 Bug 兼容测试仍 error，未擅改/跳过。
- 2026-12-19 二十五续：历史只读 Bug 分析兼容路由和工作流语义修复；旧测试原样通过，新只读回归及现代门控全通过；最终隔离 JAR 实跑 BLOCKED/VALIDATION_MISSING/EXECUTION_BLOCKED、工具仅一次授权读取、零写入且文件 SHA-256 未变。全量后端 1456/0/0/23 skipped。
- 2026-12-19 二十六续：S07 从只展示第一条真实注入改为逐条真实匹配均有独立入口；缺证仍跳过，不添加任何未记录的筛选/正文/影响。最终后端全量1456/0/0/23 skipped，最终JAR重打包。
- 2026-12-19 二十七续：最终隔离 JAR 的小载荷教学摘要基线：29动作×8轮232请求均200，p50 19.90ms / p95 31.00ms；未覆盖大载荷、全卡正文或并发，不计作性能最终验收。
- 2026-12-19 二十八续：S08 在没有任何模型调用而已终止的真实运行上不再被丢弃：记录仍锚定运行终点，有模型时原锚点不变；未补造预留/结算/费用。最终后端全量1456/0/0/23 skipped，JAR重打包。
- 2026-12-19 二十九续：S09 不再把任意首条模型调用当成派发者；按真实 parentNodeId 唯一解析父节点/父实例模型，无法安全定位时诚实降级或不出关联。只改可达锚定，不新增授权继承/采用声明。最终后端全量1456/0/0/23 skipped，JAR重打包。
- 2026-12-19 三十续：S08 预算/终止事实统一归到真实运行终点，有模型时不再任意挂第一条；最终隔离 JAR + Edge 已实点从终点相关项打开 S08（LIMITED/8轮8工具/MODEL_ROUND_LIMIT），仍不编造预留结算费用。最终后端全量1456/0/0/23 skipped，JAR重打包。
- 2026-12-19 三十一续：最终隔离 JAR 输出124行脱敏行动清单（117动作+7终点，0 GAP），含推荐规则、全部可用规则与降级原因；仅文档/实测数据交付，无代码变更。
- 2026-12-19 三十二续：最终状态前端五门禁重新实跑全绿，format:check/lint/typecheck/test/build退出0，141测试文件994用例通过；无源码变更，沿用后端1456/0/0/23 skipped。
- 2026-12-19 三十三续：S06 补齐已记录的供应商 miss/write 及仅前缀摘要/断层观测入口，双语展示缺失不补0，旧边界/不硬出题保持；后端1456、前端141文件994测试及五门禁全过，最终隔离 JAR+Edge 验证真实历史卡。
- 2026-12-19 三十四续：S08 补齐 maxIdenticalTools 存在判断/事实与双语说明，并纠正仅终止运行归终点、活跃运行借真实展示动作而非伪造终点；历史样本未录此限额仅夹具验证。后端1456/0/0/23 skipped，前端五门禁141文件994测试全绿，JAR重打包。
- 2026-12-19 三十五续：S08 补采消费任务级 roleBudgets/toolBudgets，仅有配置时也可出事实卡，不伪称 used/剩余；历史样本映射为空仅离线测试验证。后端1456/0/0/23 skipped，前端141文件994测试五门禁绿，JAR重打包。
- 2026-12-19 三十六续：S08 接通已有费用账本只读投影，真实累计/逐笔状态、未知结算与边界分开显示；历史隔离库无费用行，新分支仅夹具验证。后端1456/0/0/23 skipped、前端五门禁141/994、JAR重打包。
- 2026-12-19 三十七续：费用账本真实仓库持久化→快照加载→认证教学API完整S08卡贯穿集成通过，新增1项总1457；clean后JAR99,186,234 bytes，无服务监听。
- 2026-12-19 三十八续：S08 读取仅元数据保存检查点，区分保存与恢复，并与费用事实分支/实际 RunCheckpointStore→API贯穿回归收口。后端1457、前端五门禁141/994，clean JAR99,908,497 bytes。
- 2026-12-19 三十九续：最终JAR Edge 390×844窄屏无页面横向溢出，键盘Enter打开教学对照并Tab到6个可见控件，S08长事实面板366px右缘378无原始占位；非原生200%/读屏全套，无源码变更。
- 2026-12-19 四十续：S08 投影真实恢复相关事件并区分事件声称/元数据行/恢复成功，旧text运行实机API与Edge显示新事实，保存行0与SAVED事件并存不掩盖。后端1457、前端141/994，clean JAR99,194,275 bytes。
- 2026-12-19 四十一续：最终JAR英文Edge实际打开text运行S08恢复事件事实/边界/保存行0文案，无模板占位或抽查中文回退；无代码变更，总目标仍active。
- 2026-12-19 四十二续：当前最终JAR重新导出交付行动清单124行/0GAP，kind/primary/relation/degrade计数已更新文档，路径中立双语；旧叙事计数以本轮实际CSV为准。无源码改动。

## 最终交付完整性（2026-12-19 收口复核）
- 最终 clean JAR：`agent-workbench-2.1.0-rc.1.jar`，99,194,275 bytes，SHA-256 `6a14570ef1a2f075dd1456d659c1adafc044e52f162aaedcdd08ffeacb2a9096`。
- `行动清单-最终隔离验证.csv`：124行，42,852 bytes，SHA-256 `387ee197c921a2e5786697877c6d91e020ae50415d6f95023cc9e29bf194a64b`。
- `行动清单-最终隔离验证-运行终点.csv`：7行，1,926 bytes，SHA-256 `30200925a9c07f585da1394c1150a98d1689d861a98c6eb1b4011447d601f4fa`。
- `git diff --check` 退出0；18088无监听；未提交/推送。
- S07候选补研结论：`MemoryRetrievalService`确实在内存计算BM25/vector/RRF、拒绝低于阈值的条目并取top5；但`MemoryService.recordLoad`只持久化入选引用，完整被淘汰候选及其原因未落库。仅凭只用入表引用不能反造淘汰原因；补全需要新增候选审计采集，本轮未把推测伪装成实据，仍列为未完成项。
- 2026-12-19 四十三续：修正S07过期的“只展开首条”与可证明项措辞，双语一致；前端五门禁绿，clean JAR99,194,275 bytes SHA256 6a14570e…，后端源码不变。
