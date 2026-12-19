# InsideAgent 2.2 · S05 真实浏览器实机走查记录（2026-12-18）

> 本记录只覆盖本次实际走过的 S05 网关对照链路，不是全部九机制的实机验收，更不是真人新手验收。

## 1. 环境与隔离

- 代码：当前未提交的 2.2 工作区（本轮修改后执行 `mvn -q -DskipTests package` 生成的 `target/agent-workbench-2.1.0-rc.1.jar`）。
- 数据库：把用户库 `data/workbench.mv.db` **复制**到临时目录 `%TEMP%\ia22-run\workbench.mv.db` 后，仅在该副本上启动应用（`--spring.datasource.url=jdbc:h2:file:…/ia22-run/workbench;DB_CLOSE_ON_EXIT=FALSE`）。未对用户原库执行 Flyway 迁移或任何写入。
- 临时应用参数：`--teaching.enabled=true --server.port=18088 --workbench.retention.enabled=false`（`teaching.capture-origins` 保持默认 false；阅读/教学只读）。
- 登录：在隔离副本上为临时账号设置了临时测试密码（未改用户原库），用 Microsoft Edge（Playwright `chromium.launch(channel="msedge", headless=True)`）真实登录后进入界面。
- 走查目标：运行 `00dca076-7513-49d5-aea8-139daf2858af`（shipping-v1，已阻断于等待用户复核）。
- 路由：`#/runs/{runId}?view=reader`。操作路径：
  1. 左侧「实际动作流」选择 10「写入后内容改变」（动作 id `act_tc_1d4d5576-987b-4824-98fd-2f21d494eff7`，tool = 修改授权文件）。
  2. 打开「核对运行结果」（`data-testid=teaching-open`）进入教学对照。
  3. 对照范围点「当前动作」→ 主卡是 V01 → 点「再看一处：工具安全网关」，切到 S05 CAS 卡。

## 2. 实际观察（中文 GUIDED、亮色、1440×1100）

- 主卡标题：「版本一致，CAS 版本守卫放行写入」。
- 关系/派发：不适用关联 / 派发状态未确认。
- 可核对的事实（逐条文本）：
  - 期望版本（模型写入参数 expectedSha256）：`a92bc5872d2e8bdd5be0e12353c8152cb80e9edd1ca11379e48a00259a646a5b`
  - 实际版本（写入前回执里的磁盘摘要）：同值。
  - 期望版本与实际版本一致：CAS 版本守卫记录为 PASS，允许继续执行写入。
  - 期望版本来自模型提出的写入参数；实际版本来自执行时的真实磁盘摘要，各自由网关检查证据给出。
  - 原子落盘写入记录为 PASS：文件通过替换写入磁盘。
  - 写入后摘要与写入前不同：这次调用确实改变了文件内容。
  - 落盘后校验：同次读盘的摘要与刚写入内容的摘要一致（PASS）。
  - 它只说明读到的内容与本次写入内容一致；不能证明这段代码或文件在业务上正确。
  - 工具调用记录的状态：COMPLETED。
- 证据边界：写后回读一致不是行为测试结果；网关放行或写入成功不等于任务目标或功能行为通过验证；只重述这一次工具调用的网关检查记录。
- 练习（LOCATE 三选一，最终修复后）：题干「对照期望版本与实际版本：这次 CAS 版本守卫应当得出什么结论？」三个等权选项：
  - 没有执行版本核对 / 不适用
  - 两者不一致 → 拒绝覆盖写入
  - 两者一致 → 放行，允许继续写入
- 实际作答：点「两者一致 → 放行，允许继续写入」→「提交判断」→ 页面显示「回答正确」与反馈：
  「正确：期望版本 a92b… 与实际版本 a92b… 一致，版本守卫放行并继续写入。」并出现「返回阅读」按钮。
- 切到「改为独立作答」后：提示「独立作答中：先选再看解释，可主动揭示」；可见材料区只剩「查看材料 / TOOL / 原始角色：工具 / 目标版本 …」，没有提前露出事实、边界与原理；选项被中性化为「选项 1 / 选项 2 / 选项 3」，仍可提交或主动揭示。再次点「再看一处：工具安全网关」仍可回到 S05 独立卡（题干保留，选项中性）。
- 英文（`locale=en-US` 浏览器上下文）：同路径显示 "Versions matched, so the CAS version guard allowed the write"、英文事实/边界/三选项与 "Submit judgment"（截图见下）。
- 暗色 1440：同卡暗色主题渲染（截图为中文 GUIDED S05 卡）。
- 390px 暗色：同一流程可操作，到 S05 卡；`document.documentElement.scrollWidth == window.innerWidth == 390`（无横向溢出）。截图只覆盖 390×844 视口的顶部可见区域（阅读器为内部滚动容器）。
- 200% 等效窄视口（1440 宽下改为 720 宽 CSS 视口）：`scrollWidth == innerWidth == 720`，无横向溢出；截图 06。注意这是「半宽视口」近似，并非浏览器原生 200% 缩放控件，仍需补做真正的 zoom 验证。
- 网络：点击「核对运行结果」后实际发出的教学请求为
  `GET /api/runs/{runId}/reader/teaching?focus=OUTCOME&mode=GUIDED` → 200；
  之后切换「当前动作」/「再看一处」会带 `focus=ACTION&actionId=…` 请求，未见任何写请求（只读）。

## 3. 浏览器实机发现并修复的问题

**问题**：第一次走查时，CAS 选择型题被渲染为数字输入框，字段标签还显示「改变次数」，没有出现三个文字选项。原因：
后端 `attachCasPrompt` / `attachByteLimitPrompt` 用 `TeachingPromptSupport.build(...)` 建了**带 3 个选项**的题，却把 intent 写成 `COMPARE`；按阅读协议 `COMPARE` 是计数题（choices 为空、用数字输入），前端因此按数字输入渲染。这个问题 Vitest/单测没有捕获，只有真实浏览器才暴露。

**修复**：把这两处 intent 改为 `LOCATE`（3 个选项的选择题语义），同步更新 `TeachingGeneratorTest` 的两处断言；重新打包、重启隔离应用；重新走查确认 3 个选项正确显示、可选中、可提交并显示反馈。后端 `TeachingGeneratorTest,TeachingApiIntegrationTest,TeachingRulesVectorsTest` 重跑通过。

**仍存局限**：S05 当前仍由通用教学卡承载，没有专属「操作数并排 → 规则 → 结果」专用组件；未接 E01 版本变化实验；未验证 BYTE_LIMIT/DENY 真实数据的浏览器卡（这些由单测覆盖）。本记录不能替代 E01、真实模型、PG 或新人验收。

## 4. 截图证据（本目录）

| 文件 | 内容 |
|---|---|
| [01-s05-cas-guided-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/01-s05-cas-guided-light-zh.png>) | 中文亮色 1440 GUIDED S05 CAS 版本一致卡（选项在修复后版本；第一次截图未保存错误版） |
| [02-s05-cas-guided-correct-feedback-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/02-s05-cas-guided-correct-feedback-light-zh.png>) | 选择「两者一致 → 放行」提交后的「回答正确」反馈 |
| [03-s05-cas-independent-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/03-s05-cas-independent-light-zh.png>) | 独立作答模式 S05 卡（中性选项、材料隐藏） |
| [04-s05-cas-guided-dark-390.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/04-s05-cas-guided-dark-390.png>) | 暗色 390px S05 卡顶部 |
| [05-s05-cas-guided-light-en.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/05-s05-cas-guided-light-en.png>) | 英文亮色 1440 S05 CAS 卡（含三选项） |
| [06-s05-cas-guided-720-halfwidth.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/06-s05-cas-guided-720-halfwidth.png>) | 720 宽 CSS 视口（200% 缩放等效近似）英文 S05 卡 |
| [07-s05-cas-guided-dark-1440.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/07-s05-cas-guided-dark-1440.png>) | 暗色 1440 中文 GUIDED S05 卡 |
| [08-s05-operand-compare-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/08-s05-operand-compare-light-zh.png>) | 二轮增补（重打包重启同一隔离库副本）：S05 卡首屏新增「这次检查的关键操作数」两列——期望版本（模型写入参数 expectedSha256）与实际版本（写入前回执里的磁盘摘要）并排同值；下面的事实列表不再重复这两条。1440 亮色中文 |
| [09-s05-operand-compare-dark-390.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/09-s05-operand-compare-dark-390.png>) | 同一新增操作数对照在 390px 暗色窄屏的堆叠布局；滚动到该块后截图；`scrollWidth == innerWidth == 390` 无横向溢出 |

### 二轮增补：为什么增加操作数对照及验证

- 上一轮 S05 卡只有事实列表；虽然有两行摘要文本，仍要求初学者在长列表里自己对照。本轮在 `TeachingContrastPanel.tsx` 增加 `S05OperandCompare`（及纯函数 `s05OperandCompare`）：服务端 S05 卡同时包含 `teaching.s05.fact.casExpected`/`casActual` 的 `version` 槽位，或 `byteActual.actualBytes`/`byteMax.maxBytes` 时，把这两个关键值提成两列并排块；只重排服务端事实，不在客户端计算 PASS、比较结论或改文案逻辑。对应两条事实从下方 generic facts 列表过滤掉，其余事实、边界、选项与反馈不变。
- 新增 `frontend/user-workbench/src/features/reader/S05OperandCompare.test.tsx`：2 tests（CAS 并列与隐藏重复键、BYTES 并列、非 S05/缺操作数返回 null）；`npx vitest run` 该文件 + TeachingI18n 共 4 tests 通过；最终前端五道门禁全部 exit 0，全量 `npm test` **141 files / 990 tests passed**（加入实验入口测试之前为 141 files / 989 tests，再之前 140 files / 987 tests），`npm run typecheck` exit 0，`npm run build` exit 0。
- 重打包 jar 后在同一 18088 隔离实例用 Edge 重新登录和走查：`s05-operand-compare` 存在且仅出现 1 次，两种 label 在正文各只出现 1 次（原事实列表不重复），1440 亮色和 390 暗色截图如上；390 无横向溢出。
- 未覆盖：字节并排布局只经组件单测（没有真实 BYTE_LIMIT 超限运行样本走查）；DENY 真实样本未走查；规则流程可视化未做。E01 已在下一轮接入并完成真实浏览器 Dry-Run（见下）。

## 6. 第三轮：教学卡 → E01 / E02 条件实验入口

- 后端规则：`s05CasAllowed` 的 draft 设置 `experiment = "E01"`（只有写前 CAS PASS、两个版本操作数相等且允许继续的写工具调用）；`addS02` 中仅当有明确装配决策、基线 `writeAuthorized=true`、declaredTools/effectiveToolKinds 都含 `WORKSPACE_WRITE` 且 hasWorkspace 时设置 `experiment = "E02"`。历史无决策、写授权已被裁剪、没有写工具的卡不提供 E02 入口，避免把不适用入口放到卡片上。
- 前端：`TeachingContrastPanel` 增加可选 `onExperiment?(experiment, actionId)`；当 `displayedCard.experiment` 且有回调时，原理区下显示 `data-testid=teaching-experiment-link` 的按钮及“纯只读推演”边界文字；`ReaderPageShell` 的回调关闭教学面板、`handleJumpToActionId(actionId)` 选中卡片的真实锚点动作、`setNavTab('experiments')` 打开既有 ExperimentLabView。新词条 `teaching.experiment.boundary`、`teaching.experiment.E01.cta`、`teaching.experiment.E02.cta` 中英双语。
- 测试：`TeachingContrastPanel.test.tsx` 新增 1 test（有 experiment 时显示 CTA 并回传 `('E01', 'act_mc_m1_d0')`；没有 experiment 时不显示）；`TeachingGeneratorTest` 增加 `s05…` 断言 `card.experiment()=="E01"`，S02 新增 writer 装配用例断言 E02，并断言写授权被撤回的卡 `experiment()==null`。
- 真实浏览器（同一隔离 DB 副本，重新打包 jar 与前端 bundle）：00dca076 运行 → 写入动作 10 → 当前动作 → 再看一处工具安全网关 → S05 CAS PASS 卡出现按钮「到实验中推演：如果磁盘版本已经变化？」（[10-s05-e01-link-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/10-s05-e01-link-light-zh.png>)）→ 点击进入「局部条件假设实验（纯内存 Dry-Run）」页，E01 已选中，绑定动作 #10，显示基线请求版本/实测版本及写前写后摘要（[11-s05-e01-experiment-tab.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/11-s05-e01-experiment-tab.png>)）→ 选择预测「在版本检查处拦截 (CONFLICT)」→「提交后端 Dry-Run 推演」→ 页面显示预测与后端判定一致、基线「版本匹配，允许进入写入」、改变条件后「版本冲突，在写前检查拦截」stopAt VERSION_CHECK，并展示不可推演边界（[12-s05-e01-experiment-result.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/12-s05-e01-experiment-result.png>)）。
- 未覆盖：E02 只经过后端与组件测试，未真实浏览器跑 E02；E01 仅走 PASS→CONFLICT 假设路径，未覆盖 DENY 原样本（experiment 引擎不支持作为基线）；E01/E02 的教学卡入口不自动运行实验，仍需用户在既有 ExperimentLabView 中确认预测并提交。
- 最终门禁：后端 `mvn -B clean test` 单独运行 → 1445 tests / 0 failures / 0 errors / 22 skipped / BUILD SUCCESS；前端 `format:check`/`lint`/`typecheck`/`build` exit 0，`npm test` 单独重跑 → 141 files / 990 tests passed。并行跑前后端全量时曾分别出现一个前端 `findByRole` 超时和一个 `ReadOnlySideEffectProbeA0Test` 只读遥测时序断言失败；两者各自单跑通过，随后两端分别顺序全量均通过；记录为负载相关 flaky 风险，不能视为稳定无抖动证明。

## 5. 复现前置条件

- 需要 `teaching.enabled=true` 且运行 overview 的 `capabilities.teachingContrastV1=true`。
- 需在隔离的数据库副本中准备可登录测试账号；不要对用户真实库做迁移或改密。
- 只读边界：未用「提交判断」之外任何写入命令；教学评分由 `POST …/reader/teaching/evaluate` 只读求值。
- 截图对应的构建时间：01–07 为 2026-12-18 19:40 后（jar 已包含 LOCATE 修复）；08–09 为 2026-12-18 20:23 后（前端 bundle 已包含 S05OperandCompare）。源码后续改动如需重跑请以当时构建为准。


## 7. 第六轮：隔离 PostgreSQL 16 + pgvector 集成验证

- 本机 Docker 服务原先 Stopped；本轮通过启动 Docker Desktop 使 Docker 29.4.3 daemon 可用。没有连接或迁移任何日常数据库。
- 自行创建临时容器 `ia22-pgtest-round6`：镜像 `pgvector/pgvector:pg16`，仅绑定 `127.0.0.1:55433 → 5432`，独立库 `workbench_test`、独立临时账号与密码，无命名卷，未使用仓库默认 `docker-compose` 的容器名或数据卷。
- 环境变量仅在当前命令进程设置：`WORKBENCH_PG_TEST=true`、`RUN_DOCKER_TESTS=true`、`WORKBENCH_PG_URL=jdbc:postgresql://127.0.0.1:55433/workbench_test`、临时 `WORKBENCH_PG_USER`/`WORKBENCH_PG_PASSWORD`。
- 执行：
  `mvn -B "-Dtest=PostgresPgVectorIntegrationTest,PostgresReaderInputOriginIntegrationTest,SchemaSegmentUpgradeTest" test`
- 结果：`PostgresPgVectorIntegrationTest` 5 tests、`PostgresReaderInputOriginIntegrationTest` 1 test、`SchemaSegmentUpgradeTest` 2 tests → **8 tests / 0 failures / 0 errors / 0 skipped / BUILD SUCCESS**。覆盖 pgvector 扩展与 HNSW 索引、工作区向量隔离、Reader 输入来源在 PostgreSQL 下的投影、历史 Schema 分段升级等这些测试类实际声明的验证点。
- 清理：测试结束后执行 `docker rm -f ia22-pgtest-round6`，确认 `docker ps -a` 无该容器。Docker Desktop daemon 仍运行（本轮启动）；未留下测试容器或卷。日志：`%TEMP%/ia22-tools/mvn-round6-pg.log`。
- 边界：只运行了上述三个 `WORKBENCH_PG_TEST` 测试类，不等于所有带 `RUN_DOCKER_TESTS` 的容器化 Bug/Workflow 套件都已跑；也尚未完成真实模型、性能对比、原生 200% 缩放读屏或真人新手验收。


## 8. 第八轮：Docker 门控 Bug/Workflow 套件实测（2/3 类通过，1 类失败待修）

- 在已运行的 Docker Desktop 下显式设置 `RUN_DOCKER_TESTS=true`（未设置 `WORKBENCH_PG_TEST`），执行 `mvn -B "-Dtest=BugDockerIntegrationTest,BugDynamicWorkflowIntegrationTest,BugWorkflowIntegrationTest" test`。
- 结果：`BugDockerIntegrationTest` **4 passed**；`BugDynamicWorkflowIntegrationTest` **21 passed**；合计 25 tests 通过，0 failures/errors/skipped。`BugWorkflowIntegrationTest` 1 个测试 **error**。整批 26 tests / 0 failures / 1 error / BUILD FAILURE。
- 单独重跑 `mvn -B "-Dtest=BugWorkflowIntegrationTest" test` 仍得到同一 error（排除并发/顺序类 flaky）：`observedFailureAndReadOnlyAnalysisRemainUnresolved` 抛出 `java.lang.IllegalArgumentException: Bug 修复工作流需要从 Bug 入口绑定模拟 Bug。`，栈顶 `WorkflowTemplate$Scope.authorizationDigest(WorkflowTemplate.java:120)` ← `RunCreationService.buildEntities(RunCreationService.java:345)` ← `RunServices.create(RunService.java:217)` ← 测试第 76 行。**Docker 门控测试尚未全绿，此失败未修复，不作为通过验收。**
- 日志：`%TEMP%/ia22-tools/mvn-round8-docker.log`（三套合并）、`%TEMP%/ia22-tools/mvn-round8-docker-workflow.log`（单独复跑）。本轮未删除或改动任何既有用户容器；此前自行创建的 `ia22-pgtest-round6` 已删除，本轮无新的命名测试容器残留。
- 边界：25 个通过用例仍不等于所有 D14 PG/并发/配额、真实模型、性能、原生 200% 与真人验收已完成。


### 第九轮：BugWorkflowIntegrationTest 失败根因定位（未修复，试验改动已撤回）

- 对第 8 节的失败做了受控复现：当前 `bug-fix` 模板要求显式写授权，而该测试用 `CreateTaskRequest` 旧前缀构造器（入口默认 GENERAL、writeEnabled=false）创建一个只读 bugId 任务，`StandardWorkflowRouting.templateFor` 却因 bugId 非空将它路由到 `bug-fix`，在 `WorkflowTemplate.Scope.authorizationDigest` 第 120 行抛 `IllegalArgumentException`。
- 试验 1：让只读 bugId 任务改走 `workspace-analysis` 后，`WorkflowTemplate.authorizationDigest` 的下一道守卫（第 132 行，非 bug-fix 模板不接受带 bugId 的任务）继续抛 `所选动态模板不支持 Bug 任务`。
- 试验 2：进一步允许 GENERAL/只读模板携带 bug 证据绑定后，创建与执行通过，但该测试要求 `BLOCKED / VALIDATION_MISSING` 且不进行自动修复的历史行为，与当前标准工作流实际得到 `COMPLETED` 不符（`AssertionFailedError: expected BLOCKED but was COMPLETED`）。
- 判断：这是旧 Bug 工作流测试期望与收口 G-2 标准工作流路由/错误处理之间的产品行为差异，不能靠放宽断言或局部跳过守卫修复。试验改动已全部撤回（后端恢复为上一轮已验证版本，仅 `mvn -q -DskipTests compile` exit 0）；第 8 节记录的 Docker 门控失败仍待按产品设计修复。日志：`mvn-round9-bugworkflow.log`、`mvn-round9-bugworkflow2.log`。


## 9. 第十轮：真实模型小任务尝试（被凭据隔离边界阻断，未发生模型调用）

- 从隔离库副本的模型连接元数据只读确认存在默认 `deepseek-flash`（providerType DEEPSEEK、enabled、lastTestStatus OK）。未读取/打印/复制任何 API key。
- 在隔离 H2 副本实例（18088）通过同源已登录会话 + CSRF 创建了一个非内置的小任务：run `6e4fe66a-011f-478c-82d8-6d4a5ed99b5c`，目标为用一句话回答「为什么蓝鲸不是鱼」、不调用工具，`modelMode=user` 绑定默认模型连接，limits=2 rounds / 1 tool / 60 seconds。
- 创建后立即进入终态：`STATUS=FAILED`、`STOP_CAUSE=UNCLASSIFIED_FAILURE`、`ROUNDS=0`、`TOOLS=0`、`ELAPSED_MS=501`、`REASON=工作流执行被拒绝：无法解密凭据。`；`models=[]`，即没有任何模型调用/ token 消耗记录。失败页截图：[13-real-run-credential-failure.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/13-real-run-credential-failure.png>)。
- 原因判断：隔离 DB 副本只复制了数据库，模型连接的密文需要原运行环境的凭据密钥才能解密；本轮没有读取/使用/复制真实凭据密钥，也未对用户真实库运行或迁移。故此项是**明确失败的真实模型尝试，不是成功验证**；真实模型小规模运行仍受隔离凭据环境限制待验证，需以安全方式注入测试凭据后重试。隔离服务已停止，目标 `Data\...` 日常库未触碰；没有输出任何密钥。


## 10. 第十七轮：真实模型小规模运行成功（陌生纯文本任务）

- 第 9 节失败原因已定位：隔离实例此前从临时目录启动，SecretCipher 按相对路径查找密钥；改为**以仓库根目录为工作目录**启动同一隔离 H2 副本（仍用临时库 URL、独立端口 18088，未读取/打印/复制任何 API Key），既有 `config/master.key` 可供应用解密副本内模型连接。未对真实业务库运行或迁移。
- 通过已登录同源 API 创建非内置陌生纯文本小任务：run `f45e9320-e422-41e7-8c60-cd3bb4daf12e`，目标「请用一句话回答：为什么蓝鲸不是鱼？不要调用任何工具，不要读写文件。」，绑定默认 deepseek-flash 用户连接，limits=2 rounds / 1 tool / 60s。
- 真实结果：`STATUS=COMPLETED`、`STOP_CAUSE=null`、`ROUNDS=2`、`TOOLS=0`、`ELAPSED_MS=8475`，结果文本完成回答并附带审查分析。`models` 两条，均 `STATUS=COMPLETED / MODEL_NAME=user-connection`：
  - 第1次模型：输入 tokens=1877、输出=319、时长2377ms、供应商缓存命中512、CACHE_BILLING_SOURCE=VENDOR_API_AGENTSCOPE；
  - 第2次模型：输入=1785、输出=774、时长4684ms、供应商缓存命中384、同类来源。
  - 合计输入3662、输出1093 tokens（仅记录值，不推算费用；cache miss/write 字段为未记录 null；均没有可确认费用数字）。实际发生过两次真实模型调用。
- 自动教学：真实 run 的 reader actions 共6（2 NODE、2 MODEL_CALL、1 HANDOFF、1 OUTCOME）。按动作读取教学投影：第1轮模型 primary=S02（workspaceScopeMissing），同时出现 S06（vendorCache）与 B01；第2轮模型 primary=S02（assembledNoCut）+B01；节点有 S01；OUTCOME 有 T01。**陌生任务自动生成了教学页，无需预置 shipping/activities 剧本**；该任务无工具请求，因此没有 S05/E01 真机样本，不代表所有机制案例均覆盖。
- 截图：`18-real-model-run-completed-1440-light-zh.png`（真实 COMPLETED 运行阅读页）、`19-real-model-run-teaching-1440-light-zh.png`（点击第1轮模型并打开教学对照，S02AssemblyFlow 在新样本中出现）。隔离服务已停止。第9节失败记录保留为历史。
- 仍未验证：shipping-v1、activities-v1（本轮只做了这一项陌生纯文本小任务）、真实模型带工具写入/失败恢复/多 Agent等场景、费用金额与预算过程；不得把本轮成功扩大为所有真实模型场景通过。


## 11. 第十八轮：内置 shipping-v1 真实模型两次受控运行（均触达限额，未完全跑通教程）

- 通过 `/api/lessons/preview` + `/api/lessons/launches` 在隔离 H2 副本、临时教学 workspace root（`%TEMP%/ia22-run/lesson-workspaces`，不写仓库）启动真实 `shipping-v1`。预览返回只读写 `shipping.js`、writeEnabled=true，确为隔离教学 Git 小仓。未打印/复制 API key，未使用真实业务库，服务已停止。
- **运行 A（收紧限额）**：预览 maxRounds=6/maxTools=4/maxSeconds=120 → launch `21afec70-32f7-43e8-94cb-1fc7b91f49d5`、run `b42d7144-f934-4be5-b3ae-26e1558ac4ce`。终态 `LIMITED / TOOL_CALL_LIMIT`（工具调用次数达到上限），5 rounds / 4 tools / 18351ms；5 条模型调用均 COMPLETED，输入12852/输出1703 tokens，供应商缓存命中9088。实际 4 次工具：读取授权文件、搜索授权文件、读取授权文件、修改授权文件（均 COMPLETED），随后请求第5次工具被限额终止。实际 19 个 reader actions，教学卡覆盖 S01/S02/S08/S03/S04/B01/V01/W01/T01；没有 S05（该样本工具未触发网关写检查卡）。
- **运行 B（放宽限额后仍到轮次上限）**：maxRounds=8/maxTools=10/maxSeconds=180 → launch `bf2854d0-ce04-4352-890e-6ca2e7a2ed44`、run `8225cca6-3e56-4e33-a68a-cc2fddaf2300`。终态 `LIMITED / MODEL_ROUND_LIMIT`（Agent 轮次达到上限），8 rounds / 8 tools / 12174ms；8 条模型调用均 COMPLETED，输入24796/输出2246 tokens。实际工具依次为读、搜、读、搜、写、读、写、读，均 COMPLETED；两个写入均改变内容并回读匹配，页面明确说这还不是目标行为验证。自动教学 29 actions；规则计数 S01 3、S02 14、B01 2、S08 1、S03 13、S04 11、V01 3、W01 3、S05 1、T01 1。截图 [20-shipping-v1-real-limited-1440-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/20-shipping-v1-real-limited-1440-light-zh.png>) 可见「已达限制」「2次成功写入中2次改变了内容」「回读匹配2次」「停止原因：模型调用总轮次上限」。
- 结论：内置 shipping-v1 的真实模型、真实工具回执/写入/失败限额链路已实际发生，并自动生成含 S03/S04/S05 的真实教学卡；但两次都因我们设定的限额 `LIMITED`，教程未确认完成、未做行为验证，不能记为 shipping-v1 全链路验收通过。activities-v1 当时尚未运行（第21轮已真实 COMPLETED，见后）。未取得费用数字（cost unknown，不写零）。


### 第十九轮补充：shipping-v1 B 的真实 S05 规则引用核查

- 复读 run `8225cca6…` 的 teaching API：工具执行动作 `act_tc_52036e88-34b2-42f4-8437-880a8b27564c` 的候选/其它教学卡中包含 `S05 / teaching.s05.title.gatewayAllowed`。该 anchor 对应的真实工具是「读取授权文件」（WORKSPACE_READ，COMPLETED），**不是写入工具**；它是读取路径的网关放行卡，不应写成写入 CAS 路径。
- 当时候选摘要没有完整 facts；第20轮已通过显式读接口 `/api/runs/{runId}/reader/teaching/{cardId}?snapshotToken=…&focus=ACTION&actionId=…` 获取完整真实 S05 卡（仍为只读 API，未切换浏览器 UI）：
  - title `teaching.s05.title.gatewayAllowed`；5 条事实：`noDenyRecorded`；`grantedByNode(tool=WORKSPACE_READ, version=1, effect=READ_ONLY)`；`riskNoApproval(risk=LOW)`；`writeGatesNotApplicable`；`toolRecordedStatus(status=COMPLETED)`。limits：`gatewayAllowNotBehavior`、`checkScope`；materials 0；无 prompt。
  - 这是真实 shipping-v1 的**读授权工具网关放行**证据：没有拒绝记录、读权限有效、风险 LOW、写 gates 不适用；**不是**一次真实写 CAS 检查。早先带写 CAS 操作数并排的样本仍来自截图08/09，不能移花接木到本次 run。



## 12. 第二十一轮：真实内置 activities-v1 只读任务 COMPLETED

- 在隔离 H2 副本、临时教学 workspace root、仓库根工作目录启动；通过 preview+launch 尝试超过模板上限（8轮/10工具）被 422 `INVALID_LESSON_LIMIT` 正确拒绝（maxRounds 上限4），随后按模板允许的默认上限 **4 rounds / 4 tools / 120s** 重新预览（200）并启动。未修改模板/守卫，也未绕过限额。
- Launch `0339c78c-163d-43e7-b932-e73380af8337`，run `b847351b-8276-4e06-b78f-0b07cde89a87`：真实 `STATUS=COMPLETED / STOP_CAUSE=null`、**3 rounds / 1 tool / 11249ms**、3次真实模型调用、合计输入 **4867** / 输出 **2022** tokens。writeEnabled=false、writePaths=[]，实际唯一工具「读取授权文件」COMPLETED。结果返回 activities.json 中 enabled=true 的活动为晨读、观星（夜跑 false 不列出），与只读工具记录一致；没有声称执行测试。
- 教学投影：10 个 reader actions，规则计数 S01×3、S02×4、B01×2、S08×1、S03×2、S04×2、T01×1。真实只读工具/模型/结果页面见截图 [21-activities-v1-real-completed-1440-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/21-activities-v1-real-completed-1440-light-zh.png>)（顶栏「已完成」，实质「记录了1次成功读取」与3轮模型）。
- 至此，一个内置只读任务 activities-v1 与一个陌生纯文本任务真实模型小规模 COMPLETED；内置 shipping-v1 两次仍 LIMITED，需明确区分。未取得费用字段，不推算。


## 13. 第二十二轮：真实 shipping-v1 在模板默认限额内到达人工复核门（BLOCKED / USER_REVIEW）

- 先查询模板：shipping-v1 `defaultLimits` 为 maxRounds=10、maxTools=16、maxSeconds=180（前两次并非模板上限，8轮/10工具是人为收紧）。本轮按模板默认限额 preview 200、launch 202，未修改模板。
- Launch `ee7a52d3-2b97-4442-8ae7-ba278094583c`，run `9899f066-dc39-4484-8183-403339b14579`：终态 **BLOCKED / USER_REVIEW**（原因「已保存写入记录，等待核对工作区差异和验收条件」），**9 rounds / 6 tools / 28591ms**；9 条模型记录均 COMPLETED，合计输入 **29576** / 输出 **6351** tokens。工具记录依次为读、读、写、读、写、读（全部 COMPLETED；4 次成功读取、2 次写修改，2 次写入均改变内容且回读匹配）。
- 这是真实的**人工复核门**而非限额错误；launch `allowedActions=['OPEN_RUN']`，run 页面顶栏「待验收/已阻断」，正文「停止原因·等待用户复核」「当前没有能确认目标版本行为的测试证据，这不代表测试失败或从未执行」。未以 Agent 自身冒充人工批准，没有继续推进该运行，也不算 shipping-v1 完整通过。
- 教学投影：28 actions；规则计数 S01×3、S02×13、B01×3、S08×1、S03×12、S04×10、V01×3、W01×3、T01×1。截图 [22-shipping-v1-real-user-review-blocked-1440-light-zh.png](</D:/software program/AI/agent-dev-workbench/docs/交接/InsideAgent_2.2/实机验证/22-shipping-v1-real-user-review-blocked-1440-light-zh.png>)。未取得费用数字。
- 三次真实 shipping 状态小结：A `b42d7144…` LIMITED/TOOL_CALL_LIMIT；B `8225cca6…` LIMITED/MODEL_ROUND_LIMIT；C `9899f066…` BLOCKED/USER_REVIEW。A/B 是人工收紧限额触发；C 在模板默认限额内到达产品真实复核门。不能将 A/B 的限额归咎于产品上限，也不能将 C 写成 COMPLETED。

## 14. 第二十三轮：按真实动作直达机制与 origin 采集开闭验证

- **隔离与入口**：沿用隔离 H2 副本 `%TEMP%\ia22-run\workbench.mv.db`、临时 `lesson-workspaces`、仅隔离库登录态，没有读取或改动真实用户库/真实仓库。启动为运行中版本 jar，显式 `--teaching.enabled=true --server.port=18088 --workbench.retention.enabled=false`；本轮为了不调用收费外部模型而另启测试用 `--workbench.model.allow-mock-runs=true`（生产默认仍禁止 mock）。关闭对照只省略 `--teaching.capture-origins`，其它参数与 jar 相同。验证结束服务已停止，18088 无监听。
- **采集开（新运行，非旧数据补写）**：按真实 `/api/tasks` CODE 入口，用新建临时 Git 仓（alpha.txt/beta.txt）+ 测试启用的确定性 DemoModel 跑完真实 Scheduler→AgentScopeExecutor/ControlledModel→EvidenceLedgerService→Reader API；run `ee551d84-3ca6-4fb0-b952-387341158c35`，16 actions，5 models、2 tools（两个工具均为真实的读取调用），终态 BLOCKED/OUTPUT_MISSING（DemoModel 未改文件，系统没有伪造成功或验证）。直接查隔离库 `READER_INPUT_ORIGINS`：**8 条唯一键**，其中 RESULT/WORKFLOW_ATTEMPT 4 条分布于接收尝试 `dae99f5d…` 与 `b658d184…` 各 2，TOOL_EVIDENCE/TOOL_CALL 4 条同分布。HANDOFF `act_ho_1_dae99f5d-4ee6-424c-8b49-220856598fc9` 的 GUIDED 主卡是 `READY / S03 / DERIVED_FROM`，展示接收尝试的真实 USER 输入块、交接记录里的来源文本、发送尝试模型文本；7 facts（去重后的工具引用只一条），4 limits，ORIGIN basis 可核对。截图 [23-handoff-bound-light-zh.png](<23-handoff-bound-light-zh.png>)；同卡 390px 暗色实际视口 390/文档 scrollWidth 390、panelW 366、主标题可见，[29-handoff-bound-390-dark.png](<29-handoff-bound-390-dark.png>)。
- **采集关（默认）对照**：同脚本同 jar 新 workspace，省略 capture flag，run `0441a5fc-d85e-4883-8ac0-db8b14fc0dc1` 同样终态 BLOCKED/OUTPUT_MISSING、5 models/2 tools；H2 `READER_INPUT_ORIGINS` 对该 run **0 行**。3 个 HANDOFF 的 GUIDED API 均为 `S03 / UNBOUND / teaching.s03.handoff.unboundTitle`，主材料为「独立材料，未绑定」并保留文字边界，不补造来源。旧真实 activities `b847351b…` 与 shipping B `8225cca6…` 同样 0 行：B 的 `act_ho_1_9d8adfb9…` 在最终代码 Edge 打开是「这份交接未绑定到具体输入块，先并看独立材料」，截图 [28-handoff-unbound-legacy-light-zh.png](<28-handoff-unbound-legacy-light-zh.png>)。开/关差异来自真实落库行而非文本推断。
- **真实写入第一落点**：旧真实受限 run B `8225cca6…`（LIMITED/MODEL_ROUND_LIMIT）中实际成功写入动作 `act_tc_5c2be306-23c4-4633-a935-fa7602e4dfb7`，在 Edge 默认「关键变化」流点击「写入后内容改变」并打开教学后，主卡为 `S05 / teaching.s05.title.casAllowed`、带 `experiment=E01`；首屏直接显示 expectedSha256 与真实磁盘摘要的并排操作数（均 f2678acf…）、CAS/原子落盘/写后回读/内容改变等事实和证据边界。后续隐藏候选仍可点「全部相关项（9）」在 details 中按需读取完整卡。截图 [24b-write-s05-default-key-changes-light-zh.png](<24b-write-s05-default-key-changes-light-zh.png>)、[24-write-s05-primary-light-zh.png](<24-write-s05-primary-light-zh.png>)、[25-write-related-expanded-light-zh.png](<25-write-related-expanded-light-zh.png>)。
- **E01 往返**：从该 S05 主卡点击 `到实验中推演：如果磁盘版本已经变化？` 后进入实验 E01，绑定真实动作 #18，显示原判断基线/写前写后版本；截图 [26-write-e01-from-card-light-zh.png](<26-write-e01-from-card-light-zh.png>)。修复 ReaderPageShell：从教学卡进入实验时保存 `ACTION` 返回焦点；点击「返回原阅读位置」后实际重新出现 S05 教学对照，文本含 `当前动作：act_tc_5c2be306-23c4-4633-a935-fa7602e4dfb7` 与 CAS 主标题（之前只回到动作详情，不重开对照），截图 [27-write-s05-after-e01-return-light-zh.png](<27-write-s05-after-e01-return-light-zh.png>)。非教学入口/切标签/换 run/撤权不保留这个返回意图。
- **调用请求与模型派发**：同旧真实 run B 的 8 个 TOOL_REQUEST 经 API 选中均 FIRST = READY/S04；首轮无工具回执的是新事实卡 `teaching.s04.toolRequestTitle`，下一轮接收了工具回执的请求直达 S04 DERIVED_FROM 卡，不把请求说成执行。带真实前缀观测的模型动作 `act_mc_5da80d42…` 首落点 S06；没有相应 S06 观测候选的模型动作不虚构 S06，仍由全局主卡解释（本轮未把 S06 扩成每个模型调用一张卡）。`related` 为去掉首卡后的全部候选（不是只有异机制前二），前端默认折叠不增加首屏卡数，展开按钮用 cardId+snapshotToken 调既有详情接口。
- **自动化**：新增 `TeachingHandoffTest` 3 项（真绑定/旧未绑定/仅工具引用不提升为文本绑定）；新增 `ReaderHandoffOriginChainTest` 1 项，用 Spring Boot 内存库真实走 HTTP 创建隔离 git workspace、确定性 DemoModel、真实来源行断言、会话/交接身份匹配、S03/ORIGIN 主卡、S04 请求直达、S06 推断有界与 related 完整性；它是 Mock/Controlled 模型验证，不伪称收费模型实跑。前端新增 related 按需详情测试与 E01 返回重开同动作测试。全量 `mvn -B clean test`：**1452 tests, Failures 0, Errors 0, Skipped 22, BUILD SUCCESS（06:15 min）**；前端 `format:check`、`lint`、`typecheck`、`test`（**141 files / 994 passed**）、`build` 五门禁全部 0 退出。旧 run/真实库/原稿/密钥未改，本轮未做 git commit/push/release。
- **仍未验证（不把此节当 D01–D14 全部收官）**：此次新增绑定来自确定性测试模型的新隔离 run，旧真实模型运行的历史 origin 仍为 0，不回溯补写；生产默认两个 teaching 开关仍为 false（显式启用及默认 off 的行为见上），没有新增默认产品入口；未在本轮重跑 PG/Docker、性能/大载荷、原生 200%/读屏、真人新手教学，也未以收费模型跑全新 shipping/activities。S05 新截图是旧真实有限 run B 的既有真实写入数据，非新调用；费用未知不推算，shipping C 的 USER_REVIEW 仍只是历史真实验证样本，不阻塞或等待人工批准。

## 15. 第二十四轮：全样本复测、所有已观测模型直达 S06、真实材料可读与 PG 复验

- **全样本重放而非仅修首屏**：隔离 H2 副本 / 临时候选根，最终 JAR 入参 `teaching.enabled=true`、`teaching.capture-origins=true`、`workbench.model.allow-mock-runs=true`（仅测试模型开关）；对隔离副本中的历史模型真实运行 `f45e9320…`（纯文本 6 actions）、`b847351b…`（活动 10）、`8225cca6…`（运费 29）、`9899f066…`（运费复核门 28）、`b42d7144…`（较早运费限额 19）全部逐动作请求 GUIDED ACTION 端点。合计 **92 actions，0 GAP**；所有 HANDOFF、真实 TOOL_REQUEST、TOOL_EXECUTION 均有动作主卡。旧真实运行历史来源行仍为 0，所以交接主卡是明确 `UNBOUND` 的独立材料，不伪称 Derived。服务已停止。
- **HANDOFF 主卡与材料**：新采集确定性双角色 run `ee551d84…` 仍为 S03 `READY/DERIVED_FROM`，同依赖的来源行、接收方真输入、源记录文本、发送尝试原文与工具引用边界保留。旧运费交接 `act_ho_1_9d8adfb9…` 的原预览是截断 SDK 信封（开头 `{"blockKind":"TEXT","text":"{\"goal\":…`）；本轮在既有 `TeachingPreviewReader` 2 KiB 读取上限内、只对已知文本信封做有界 JSON 字符串解码，Edge 复看主材料开头直接是 `{"goal":"让空购物车免运费…`、无 `blockKind`/反斜线转义，从“未绑定独立材料”到工具事实与限制仍明确。截图已更新 [28-handoff-unbound-legacy-light-zh.png](<28-handoff-unbound-legacy-light-zh.png>)。新增单测覆盖 2048 截断解码仍只读一次、≤240 码点、非法结构不获解释权；既有边界/失败降级测试继续通过。
- **S06 的覆盖粒度修复**：此前 `addS06` 在全运行只选一条观测最完整的 ModelData，其他有自身真实前缀/供应商缓存字段的模型动作完全无 S06 候选。本轮按每个有自身观测的模型派发各建一条 S06，排序只用于稳定输出；没有 `localPrefixHitRatio` 且没有 `vendorCacheHitTokens` 的派发仍不生成。生成器新增多模型回归：3 个有观测的调用各得一张且 basis 闭合，第 4 个无观测调用无 S06。隔离实机 GUIDED API：五个历史真实样本的模型动作 **2/2、3/3、8/8、9/9、5/5 共 27/27** 均有对应 S06；确定性 mock run 开关开/关各 5 个模型动作，只有实际带观测字段的 **2/5** 首选 S06，其余 3 个仍由 S02 解释，没有借用其它模型数据或硬出题。
- **S02→E02→同执行者原位返回**：旧真实运费 B 的模型动作 `act_mc_7f3d2349-e0df-448c-a0ca-8b58062f2a58_d0`（第 11 动作，已打开“全部动作”）第一落点 S02 装配主卡。截图 [30-e02-from-s02-assembly-light-zh.png](<30-e02-from-s02-assembly-light-zh.png>) 显示真实四段：声明候选 3 个、角色授权 5 个、最终装入 3 个、本轮实际执行 3 个；多出的角色候选没有装入。事实明确本轮**声明工具未被裁剪**，不可说成实际删过声明工具。点击「到实验中推演：移除写授权会怎样？」进入 [E02 实验页](<31-e02-experiment-tab-light-zh.png>)，再点「返回原阅读位置」，实际重新打开同一动作的 S02 四段装配（`s02-assembly-flow` 计数 1），截图 [32-e02-return-same-action-s02-light-zh.png](<32-e02-return-same-action-s02-light-zh.png>)。上一轮 E01 返回实现复用于 E02，浏览器实点不是单测推定。
- **回归与独立外围**：本轮最后修改后后端 `mvn -B clean test` **1453 tests, Failures 0, Errors 0, Skipped 22, BUILD SUCCESS (06:37)**（新增截断信封单测 1；S06 扩展回归 1；`ReaderHandoffOriginChainTest` 1 与 `TeachingHandoffTest` 3 仍通过）。前端本轮无源码改动，沿用同一工作树上一轮已实跑的 format/lint/typecheck/test **141 files/994 passed**/build 全绿。启动本地 Docker Desktop 后：现代 `BugDockerIntegrationTest` **4/4**、`BugDynamicWorkflowIntegrationTest` **21/21** 通过；旧 `BugWorkflowIntegrationTest` 仍 **1 error**（`Bug 修复工作流需要从 Bug 入口绑定模拟 Bug。` 于测试第76行 legacy `runs.create`），未改测试、未绕过写授权。新起临时 pgvector/pgvector:pg16 容器，三套 PostgreSQL 门控测试 **8/8 通过**（PostgresPgVector 5、PostgresReaderInputOrigin 1、SchemaSegmentUpgrade 2），结束后删除该临时容器；无真实库/密钥读取。
- **遗留（所以不宣称总目标完成）**：历史只读 Bug 修复兼容路由/对应旧事件与 handoff 语义未完成；D01–D14 总表按最新证据仍待更新，真实计费模型、性能基线与大载荷、原生200%/读屏/真人仍未完成。旧历史绑定仍不造来源；新绑定证据来自确定性测试模型而非收费模型。

## 16. 第二十五轮：历史只读 Bug 兼容恢复（原测试原样通过，独立 JAR 实跑）

- **原来不是可留作待办的边界，而是路由错误**：旧十参 `CreateTaskRequest`（只有 `bugId`、`entryKind=null`、`writeEnabled=false`）在创建时被规范成 GENERAL，随后 `StandardWorkflowRouting.templateFor` 又仅凭非空 bugId 无条件选 `bug-fix`。需要 BUG 入口和写授权的模板自然拒绝，测试在发出运行之前抛“Bug 修复工作流需要从 Bug 入口绑定模拟 Bug”。本轮没有改旧测试、没有给只读任务加写权限、没有放宽 `WORKSPACE_BUG_FIX` 的授权摘要检查。
- **恢复的只读语义**：`RunCreationService` 对老客户端“bugId 非空但没 entryKind”仍识别为 BUG 任务；`StandardWorkflowRouting` 对已绑定 Bug 根据显式授权分岔：写入授权 true → 原 `bug-fix`；false → 专用 `bug-analysis`。`bug-analysis` 存为既有的 `WORKSPACE_READ_ONLY`（不扩枚举/不改库约束），步骤严格为 `reproduce`（真实固定容器复现检查）→ `analyze`（WORKSPACE_ANALYSIS，仅只读/搜索）→ `review`（WORKSPACE_REVIEW，无工具）。只读模板接受 Bug 绑定有显式范围，但 `RunCreationService` 只允许未写授权的 Bug 走 `bug-analysis`；若显式指定其它只读模板仍拒绝，写模板继续独立要求授权。最终结算识别该真实模板：`BLOCKED / VALIDATION_MISSING / EXECUTION_BLOCKED`，原因「只读 Bug 分析已完成复现与定位；未授权写入，未执行修复和回归验证，不能视为 Bug 已修复。」，并保存 `TEST_FINISHED` 与 `CHECKPOINT_SKIPPED`（Bug 任务不生成分析后可恢复检查点）。
- **旧交接是真实结果的受限投影**：仅该旧只读兼容完成时，从本轮实际完成的分析/审查 Agent 记录和 `bug_checks` 本次运行实际生成的 UUID 组装一份 schema v2 `ANALYSIS_AGENT→REVIEW_AGENT` 的 AGENT_TRANSFER，继续走正式 `HandoffValidator`；其它运行、重复 ID 仍被拒绝。未新增 Agent、工具或模型调用，未改现代动态交接表/现代流程结果。旧写授权十参请求另走 `bug-fix-legacy`（仍 `WORKSPACE_BUG_FIX`，要求显式写授权；保留真实复现、修改、回归与无工具审查，只把旧客户端需要的独立审查置于回归之前），回归失败仍 `CHECK_FAILED` 阻断，仅当真实分析/修改/审查已结算时投影旧版两份版本2交接。现代显式 BUG 入口的 `bug-fix` 顺序与行为未变。
- **回归证据**：`RUN_DOCKER_TESTS=true mvn -B -q -Dtest=BugDockerIntegrationTest,BugDynamicWorkflowIntegrationTest,BugWorkflowIntegrationTest,LegacyBugReadOnlyCompatibilityIntegrationTest test` → 退出0；**4/4、21/21、原 `BugWorkflowIntegrationTest` 1/1、新 `LegacyBugReadOnlyCompatibilityIntegrationTest` 1/1，共27/27**。新回归断言只读计划 template=`bug-analysis`、scope=`WORKSPACE_READ_ONLY`；仅 ANALYST/REVIEWER 两名，首工具为真实“读取授权文件”、无 WORKSPACE_WRITE 调用、原文件内容不变；模型上下文含本次证据 ID 且绝不含另一运行的 `OTHER_RUN_UNTRUSTED_MARKER`；唯一真实 `REPRODUCE / FAILURES_OBSERVED`，schema2 checkIds 精确匹配该 ID，篡改其它运行 ID/重复 ID 均拒绝。新增非 Docker 路由单测 `StandardWorkflowRoutingTest` 2项通过（Bug只读/写入分岔及非Bug路径不变），`StandardWorkflowMaterializationTest` 3/3、`WorkflowWorkspaceGuardTest` 2/2、`BugControlTest` 1/1 同轮通过。
- **最终 JAR 实际运行（不只 JUnit）**：打包 `target/agent-workbench-2.1.0-rc.1.jar`（2026-12-19 14:02:28，99,176,517 bytes），只绑定 `%TEMP%\ia22-run` 的隔离 H2 副本和临时空仓库夹具，临时开启确定性 mock。真实 Edge 临时会话经 `/api/tasks` 发送不含 entryKind、`writeEnabled=false`、`bugId=MOCK-PY-001` 的旧载荷；返回的隔离运行 `98449fff-970c-49bf-9aa4-eb2584756012` 终态 **BLOCKED / VALIDATION_MISSING / EXECUTION_BLOCKED**，原因含“未执行修复和回归验证，不能视为 Bug 已修复”，3 次模型调用、1 次工具调用。停服后只读查隔离库：`WORKFLOW_PLANS`=`bug-analysis` v1 `WORKSPACE_READ_ONLY`；Agent 仅 ANALYST、REVIEWER 且均 COMPLETED；工具唯一是读取授权文件、写工具 0；原 `calculator.py` SHA-256 前后相同；`BUG_CHECKS` 为 `REPRODUCE / FAILURES_OBSERVED` 属该 run；旧交接行 1、事件含 TEST_FINISHED 1 次及 CHECKPOINT_SKIPPED（旧契约消息在内）。临时捕获开关下本次还落 6 条来源行：SYSTEM_CHECK 的 EVIDENCE/RESULT 各2、RESULT/WORKFLOW_ATTEMPT 1、TOOL_EVIDENCE/TOOL_CALL 1（真实采集，不是补写历史）。`target` 重新打包成功，18088 已停止。
- **最终门禁与剩余边界**：上述修改最后，默认 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS (06:41)**（此前1453 + 新路由单测2 + 新Docker门控回归1；新门控未设置环境时如常跳过）。本轮未改前端源码，沿用同代码上一轮五门禁全绿 141 files/994 tests。PG8/8沿用上一轮实际通过，本轮无数据库迁移/持久化约束更改。此前记录中的“旧只读 Bug 仍 error”已被本节取代。仍不能宣称整个 2.2 目标完成：性能基线/大载荷、原生200%全测与读屏、真实计费模型新运行、其余机制未实现范围仍按各自证据保留；没有提交 Git、推送或发布。

## 17. 第二十六轮：S07 不再静默丢弃已实际注入的其他记忆

- **定位到的真实产品缺口**：`TeachingRuleBook.addS07` 对每个冻结装配只 `findFirst` 取第一条 `memoryMatches`，然后写一条 `otherMemoryMatches=N` 计数。但首屏/related 没有任何“其它记忆”的导航入口；这不是“候选/淘汰没有记录”的未知边界，而是明明已有两条真实注入记录，却只能看见第一条。用户无法从第二条记忆核对其 ID、类型、版本、分值与来源。
- **本轮修改**：`addS07` 遍历该装配 `memoryMatches` 的每一项；只跳过 null 或缺 memoryId 的项，不把占位项造出来。每条有效真实记录保留自身独立的资格键（记忆ID、版本、分数）、`occ_mem_<id>` 出现标记、`MEMORY` 材料、实际召回原因、basis `MEMORY` / `ASSEMBLY_RECORD`。其它事实与边界不变：仅证明这个冻结装配记录了这条注入，不能证明检索时所有候选、为什么淘汰、注入正文或对答案的因果影响；仍保留 noCandidates/noContent/scoreNotImpact，不新增题型或伪造过程数据。
- **回归判据**：在已有真实形状的双记忆夹具（`mem-1` SEMANTIC v3 score 0.912345、`mem-2` EPISODIC v1 score 0.42，同一冻结装配）上，S07 候选由1变2；每张分别具有闭合 basis，第二张可读到自身 EPISODIC / v1 / 0.4200 / injectedFromAdapter。仍只有这两条真实记录产生候选，`withNull` 的旧装配 S07 计数为0。测试对原 mem-1 的选卡不再依赖无序 map 的第一个，显式按卡片事实的 memoryId 选中；原有正确选项/反例反馈/未记录限制断言全部保留并通过。`TeachingGeneratorTest` **20/20**、`TeachingPreviewReaderTest` **5/5**、`TeachingHandoffTest` **3/3** 通过。
- **最终验证**：上述最后代码修改后默认 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:31）**；`mvn -B -q -DskipTests package` 成功，最终 JAR 99,176,463 bytes（2026-12-19 14:13:36），18088 无监听。未改前端/数据库/安全授权；上一轮原样通过的27项 Docker 兼容/现代回归与 PG8/8仍是同一代码的近期有效证据，本轮未新增持久化或容器语义修改。
- **仍未完成**：S07 真实检索候选/淘汰原因/注入正文仍缺采集，本条只保证“已实际注入的记录不再被首条掩盖”；S08 预留/消耗/结算/恢复、S09 父子委托授权返回、S06 上下文组成/压缩/diff、S01调度过程等仍未补全。不能把本轮具体修复等同于整个2.2目标完成。

## 18. 第二十七轮：最终隔离 JAR 的教学摘要小载荷延迟基线（不冒充大载荷验收）

- **范围与入口**：本机 Windows，最终 `target/agent-workbench-2.1.0-rc.1.jar` 仅绑定临时 `%TEMP%\ia22-run` H2 隔离副本与临时 workspace root，教学与来源捕获开启；Edge headless 使用该隔离实例的临时会话，真实已登录页面内 `fetch` → `/api/runs/8225cca6-3e56-4e33-a68a-cc2fddaf2300/reader/teaching?mode=GUIDED&focus=ACTION&actionId=…`，对象为该历史运费运行真实29个动作。请求串行，无并发、无限流、无缓存改写；只读，不触发模型/工具。完整数字保存于临时证据 `%TEMP%\ia22-bugreadonly-lab\r5-teaching-latency.json`（非交付、不提交）。
- **结果**：3 次预热后，按动作列表走8个完整周期，共232次请求，全部HTTP200。浏览器内 `performance.now()` 含 fetch 与读取响应文本：均值21.06ms、最小11.80ms、**p50 19.90ms、p95 31.00ms、p99 43.30ms、最大56.30ms**；串行墙钟5.188s，吞吐44.72请求/秒。29个响应的文本长度中位4,645字符、最大6,422字符。只代表本机此隔离数据的小型摘要响应，不是SLA或跨机器基准。
- **边界**：这不是“大载荷”验收：全卡正文/Referenced record/原始长文本、超大装配或巨型记忆匹配、并发/长稳、JVM冷启动后首包分位、多浏览器/不同硬件均未测量；没有既有性能阈值可据此宣称达标。本轮未发现需要修复的延迟回归，不把测量数据包装成性能问题已优化。服务已停止、18088未监听；未改前端、数据库或业务语义。

## 19. 第二十八轮：S08 在首次模型派发前终止的运行中仍展示真实记录的运行限额

- **复现的真实缺口**：`addS08` 先读取第一条 ModelData，取不到就直接 return。运行限额、已用轮数/工具数和 stopCause 是 `RunSnapshot` 的运行级记录，并不由某次模型调用产生。若受信检查（如复现前置安全检查或前门校验）在任何模型调用前已阻断，页面虽然知道当前预算和停止原因，却完全不生成 S08，也没说明为何缺证——这是错误丢弃，而非未采集。
- **本轮行为**：保留已有模型锚定首条调用的行为；找不到有效模型时改用 `TeachingEvidenceIndex.outcomeAction()`，即 `act_outcome_<runId>` 运行终点。规则仍完全由同一真实快照事实构成：状态、各上限、实际 used（仅在有对应上限时成对展示）、stopCause、noRemaining/noReservationOrCheckpoint/noCostOrCheckpointEvidence。没有新增额度推算、花费、预留/结算日志、检查点恢复或判分题；这些仍为未完成。
- **回归判据**：既有 `s08ReplaysRecordedLimitsAndStopCauseWithoutInventingRemainingBudgetOrCheckpoints` 新增无模型终止分支：LIMITED 运行（rounds4/tools11 等真实快照字段，stopCause MODEL_ROUND_LIMIT）即使 ModelData 列表为空也生成 S08，anchor=`act_outcome_<RUN>`，basis 闭合，仍读出 status=LIMITED、maxRounds=10、stopCause=MODEL_ROUND_LIMIT、noCostOrCheckpointEvidence；原 on-model 断言与 noLimits 不出 S08 的负例保持通过。`TeachingGeneratorTest` 20/20、`TeachingProjectionTest` 4/4、`TeachingHandoffTest` 3/3、`TeachingPreviewReaderTest` 5/5。
- **最终验证**：本轮最后修改后默认 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:34）**；最终 `mvn -B -q -DskipTests package` 成功，JAR 99,176,468 bytes（2026-12-19 14:23:37），18088未监听。未改前端、数据库、安全授权或模型/工具执行。上一轮小载荷API基线中的29动作端点不因本规则的单测夹具而改变；该基线仍仅代表小摘要，不是大载荷或并发验收。
- **仍未完成**：S08 只新增“无模型也保留已记录事实”的入口，并未实现预算预留→消耗→释放/结算的过程采集、真实费用或检查点恢复；S07 检索候选/淘汰/正文、S09 授权继承/返回采用、S06 上下文组成/压缩/diff 等范围仍须分别实现并验证。总目标仍在进行中。

## 20. 第二十九轮：S09 不再把所有子任务账本误挂在“第一条模型调用”下

- **具体错误关联**：`addS09` 不管账本 `parentNodeId` 是谁，都取全运行第一条有 ID 的 `ModelData`，把所有 S09 候选的 anchor/actionId/basis 指向该调用的第一派发。如果第一条模型调用属于另一个节点，用户点击 S09 会跳到错误动作；有账本却无模型记录时整条规则还会被丢弃。账本确实存有派发来源信息：当前写入方 `resolveParentNodeId` 优先记录真实计划节点 UUID，计划不可读时回落为父 agent 实例 ID。
- **本轮修复（只用已有真实记录，不新增采集）**：`addS09` 不再要求存在模型、不再取全局第一条。新增 `s09ParentAnchor`：① `parentNodeId` 精确等于 `PlanNodeFact.nodeId` → 唯一真实节点 `act_node_<nodeId>`；② 否则仅当旧账本的父实例标识精确对应**恰好一个**计划节点的 agentId → 该节点；③ 若多个复用节点共享父实例，则只在存在 `ModelData.agentId == parentNodeId` 的真实模型记录时回到该父实例自己的模型动作；④ 仍无法解析且运行已终止 → `act_outcome_<runId>` 运行终点；⑤ 运行仍在进行且完全不能可信关联 → `continue` 不生成错误卡片（不借用无关调用，不凭名称猜）。不改变 ledger 事实、限制或题面。
- **回归**：原 S09 夹具新增真实 parentNode `node-parent`（agent-parent）以及排在前面的无关节点；原全局第一条模型为另一 agent，断言新 S09 anchor 必须是 `act_node_node-parent`。旧格式仅父实例 `agent-parent` 可唯一定位到父节点。两个复用节点共享 `agent-shared` 时，添加真正属于该实例的 `m-parent-shared`，断言回到 `act_mc_m-parent-shared_d0`，既不任取复用节点也不取另一 agent 的第一条。第三项未知父实例且 RUNNING 的账本不出 S09（宁缺不误连）。`assertBasisClosed` 对全部正例检查真实动作、basis 与动态槽闭合。`TeachingGeneratorTest` 20/20、`TeachingProjectionTest` 4/4、`TeachingHandoffTest` 3/3、`TeachingPreviewReaderTest` 5/5。
- **最终验证**：最后代码变更后默认 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:39）**；随后仅更新一处中文注释，未改逻辑，并 `mvn -B -q -DskipTests package` 成功。最终 JAR 99,176,807 bytes（2026-12-19 14:35:23），18088未监听；无前端/数据库/安全权限变更。
- **没有越界宣称**：本轮只校正 S09 已记录事实应挂在哪个真实动作及避免误关联；仍不证明子任务收到哪些输入正文、继承/削减了哪些具体工具授权、返回了什么、父任务是否采用或结果是否提升正确性，`noInputOrReturn` / `noGrantInheritance` / `successNotAdoption` 继续保留。总目标仍未完成。

## 21. 第三十轮：S08 统一归属真实运行终点，并在最终 JAR + Edge 实点打开

- **上一轮遗留的归因错误**：无模型时已回退 `act_outcome`，但只要存在 ModelData，S08 仍把全运行限额和 stopCause 挂到“第一条模型调用”。这是一种任意关联：预算上限和终止原因是运行级快照，第一条模型既不是设定限额者，也不一定是触达限额的调用。由于原锚点在模型动作，运行终点全局页反而完全找不到 S08。
- **本轮**：`addS08` 删除首模型选择，所有满足“有限额或已记录 stopCause”的真实运行快照统一以 `index.outcomeAction()`（`act_outcome_<runId>`）为 anchor/relatedActionId/basis.actionId。仍只重放实际状态、限额、已用计数、stopCause；无新增预留/结算/费用/检查点或推断。`TeachingGeneratorTest.s08...` 原 positive（有模型、LIMITED）现明确断言 anchor 为运行终点，无模型终止分支仍同；noLimits 负例仍不出 S08。`TeachingGeneratorTest`20/20、`TeachingProjectionTest`4/4、`TeachingHandoffTest`3/3、`TeachingPreviewReaderTest`5/5。
- **最终 JAR 的合法 OUTCOME API**：隔离实例旧运费运行 `8225cca6-3e56-4e33-a68a-cc2fddaf2300`，GUIDED/focus=OUTCOME（运行终点无需 actionId；误带它返回422属于正确输入校验）HTTP200 READY。primary T01 `teaching.t01.title.limited` anchor=`act_outcome_8225…`；首屏其它卡 V01、S03；`related` 共71项，**含 S08 `teaching.s08.title.recordedLimits`，anchor同样为运行终点**。说明用户可从全局终点的按需入口找到它，不增加首屏异机制卡数量。
- **真实 Edge 走查**：最终隔离 JAR 上打开该旧真实运费运行的 reader，点默认 `teaching-open` → 教学对照面板 → 「运行终点」→ 展开 `teaching-all-related` → 有且仅有一个 `teaching-related-card[data-rule-key="S08"]` → 点击后面板正文切换为「本次运行记录里的预算约束与停止原因」，截取正文确认：LIMITED；模型轮次上限8/已用8；工具调用总次数上限10/已用8；最长耗时上限180秒/已记录12174毫秒；停止原因 `MODEL_ROUND_LIMIT`；原文说明未读取 CostReservation/RunCostLimit/RunCheckpoint，**不推算余额、费用、预留结算或恢复**。这是既有前端按需阅读路径的实际可达，不是新增题型或自测替身。
- **验证收口**：最后逻辑修改后默认 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:32）**；随后 `mvn -B -q -DskipTests package` 成功，JAR 99,176,728 bytes（2026-12-19 14:43:58）。实机服务停止、18088无监听；无前端/数据库/安全修改。本轮仅表明全局预算事实可达且不误归因；S08 预留→消耗→释放/结算过程仍缺采集，未完成总目标。

## 22. 第三十一轮：最终 JAR 的完整脱敏行动清单（交付物）

- **产物**：[行动清单-最终隔离验证.csv](<行动清单-最终隔离验证.csv>)（124行数据+表头，UTF-8 BOM，43,140 bytes）与 [行动清单-最终隔离验证-运行终点.csv](<行动清单-最终隔离验证-运行终点.csv>)（7行+表头）。仅记录样本标签、隔离 runId、动作序号/ID/kind、推荐 ruleKey/titleKey/relation、relatedCount、全部可用 rule keys、用户路径、降级原因/终点推荐；不包含凭据、模型正文、用户文件内容或本地原路径。
- **实际来源与范围**：最终 JAR 99,176,728 bytes（2026-12-19 14:43:58）再次仅绑定 `%TEMP%\ia22-run` 隔离 H2 副本，Edge 临时已登录会话经官方 reader API `GET /api/runs/{id}/reader/actions?limit=50` 与逐动作 `GET …/reader/teaching?mode=GUIDED&focus=ACTION&actionId=…` 实读。样本：五个独立复核历史运行（纯文本6、活动10、运费B29、运费C28、较早运费19 =92行，含各自终点条目）以及真实隔离确定性运行 capture-on16、capture-off16。合计 **124行，0 GAP、0缺少主卡**。其中 **117个实际动作 + 7个运行终点条目**；kind分布：NODE20、MODEL_CALL37、HANDOFF13、OUTCOME7、TOOL_REQUEST24、TOOL_EXECUTION23。
- **推荐规则分布（可直接按CSV筛选）**：S01 20、S06 31、S03 13、S08 2、S04 24、S05 23、T01 4、V01 1、S02 6。历史 action 主卡全部非空；五次历史运行的真实交接仍按来源行缺失标为UNBOUND（不补边），新采集确定性运行用真实origin显示DERIVED_FROM/OBSERVED。
- **精确用户路径与降级原因**：CSV 每行 `reachablePath` 是 `GUIDED/ACTION → 选动作 → 教学对照(teaching-open) → primary card`；其余可用规则在已存在的“全部相关项”按需折叠中，以 snapshotToken 读取完整卡，不扩首屏。`degradeReason` 空69行；`HISTORICAL_INPUT_ORIGINS_ABSENT_RENDER_INDEPENDENT_MATERIALS_ONLY` 10行（旧数据无来源行，仍看图/原文与限制）；`REQUEST_RECORDED_EXECUTION_RECEIPT_MISSING` 11行（有真实请求、无回执时讲请求事实，不宣称执行）；`RULE_REACHABLE_BUT_NOT_APPLICABLE_TO_THIS_ACTION` 34行（规则可达但此动作不适用，如只读网关不冒充拒绝；不是丢失或虚构题目）。无 GAP；不把事实型/不适用卡说成可判分题。
- **运行终点推荐**：纯文本 S02 `workspaceScopeMissing`；活动 S03 independent；运费B T01 limited；运费C V01 gap；较早运费 T01 limited；origin-on/off T01 blocked。终点清单列全部可用规则键（含相关项），保留全局排序结果；例如运费B终点相关项含S08 `recordedLimits`（上一轮实点证明）。
- **验证口径与边界**：只读查询，未发模型/工具、未写库；生成后服务已停止（18088无监听）。本轮无源码、配置、依赖或JAR修改，沿用前一轮最终全量 `1456 tests / 0 failures / 0 errors / 23 skipped` 和真实 Edge S08 路径实测；行动清单是正式指令要求的完整行动输出，不是新增题型/统计替代开发。真实收费模型双语任务、改名/改文件名的另起真实运行、全自动原生200%与读屏、大载荷和未采集机制仍不可据本清单宣称完成。

## 23. 第三十二轮：最终工作树的前端五门禁重新实跑

- **执行位置与命令**：`D:\software program\AI\agent-dev-workbench\frontend\user-workbench` 下依次 `npm.cmd run format:check`、`lint`、`typecheck`、`test`、`build`；完整日志保留在临时 `%TEMP%\ia22-tools\r11-frontend-five-gates.log`（非交付/不提交）。
- **实际结果**：五道门禁退出码均为0。Prettier检查通过；ESLint无错误；TypeScript `--noEmit`通过；Vitest **141 test files passed (141) / 994 tests passed (994)**，耗时67.68s；Vite生产构建成功（13.85s）。测试运行日志里的 jsdom `Not implemented: navigation (except hash changes)` 是既知 stderr 提示且进程退出0，不能写成零警告，也不能把提示冒充测试失败。没有执行 `format` 写入或改源文件。
- **一致性**：本轮无源码/依赖/配置修改，`git status --short` 仍75行（含前序未提交修改和未跟踪交付文档/测试）。最终后端沿用同一工作树最近一次 `mvn -B clean test` **1456 / 0 failures / 0 errors / 23 skipped** 与最终JAR（99,176,728 bytes）；最终隔离JAR的 reader API/CSV、真实Edge S08路径均在前文。前端本轮只复验，不伪称新增功能；未提交/推送/发布。
- **仍保留的范围**：前端复验全绿不等于所有用户旅程自动完成；真实计费模型双语、文件名/任务名/轮数另起真实运行的自动不变量、原生200%全量键盘/读屏、真人教学、大载荷与长期稳定性，以及 S06/S07/S08/S09 缺采集机制仍需单独验收。

## 24. 第三十三轮：S06 读取全部已记录的前缀/供应商缓存字段（含真实历史卡片与双语显示）

- **定位到的真实漏读**：`ModelData` 已持久化 `vendorCacheHitTokens`、`vendorCacheMissTokens`、`vendorCacheWriteTokens`、`cacheBillingSource`、`prefixSha256`、`localPrefixHitRatio`、`prefixBreakBlockIndex`，但新增 S06 的入口条件只检查 local ratio 或 vendor hit 非空，预览只给 hit，不展示已记录的 miss/write。供应商只上报未命中/写入（hit 为空）的调用会整条消失；已记录 prefixSha256/prefixBreakBlockIndex 但没有相邻比较比值的调用也会消失。这不是“未采集”，是已有字段被忽略。
- **本轮代码**：`hasS06Observation` 接受任一已记录观测（local ratio、vendor hit/miss/write、prefixBreakBlockIndex、非空 prefixSha256）；无任何这些字段的调用仍不生成 S06（现有 `cacheBillingSource=UNREPORTED` 但其它全空的 unobserved 负例仍不出）。标题在本地比值存在时优先既有 prefixComparison；否则按已有 hit、miss/write-only、digest-only 分明显示。新增 `teaching.s06.title.vendorCacheUsage`、`prefixDigestOnly` 与事实 `vendorCacheMiss`、`vendorCacheWrite`、`vendorCacheCountsPartial`；双语 zh-CN/en-US 同步。`vendorCacheMissTokens`/`vendorCacheWriteTokens` 加入原预览模板，缺失展示 `-`（明确非0），原本地比值/hit/来源不变。只记录 hit 而未记录 miss/write 的历史行如实提示三类计数未全部上报，不按 hit+miss 反推输入或按写入宣称节省。若仅记录 prefixBreak 而无 local ratio，也单独展示真实 break 索引及块；不生成 localPrefixRatio，不显示0%命中。
- **不越界**：没有把 vendor miss/write 当成本地四块中断数；仍仅 `localPrefixHitRatio` 与 `vendorCacheHitTokens` 同时有值时使用原 local-vs-vendor 判分题（旧题及边界文字不变）；usage-only/digest-only 明确无题（`prompt==null`），只给事实及限制。“完整上下文组成、预算分配、压缩前后内容、轮次 diff”仍缺。
- **后端回归**：原有 S06 大测试扩展到同一真实形状夹具：usage-only（hit=null, miss=123, write=45, source VENDOR_API_AGENTSCOPE）生成 vendorCacheUsage 标题、miss/write事实和预览、hit仍明确未上报、无判分题；digest-only（prefixSha d×64、ratio=null、breakIndex=1,FrozenMemorySnapshot）生成 prefixDigestOnly，可读 firstCallNotZero/prefixBreak、无localRatio/无题；多观测模型快照由3条变5条，每张 basis 闭合，仍未观测调用不生成。`TeachingGeneratorTest`20/20、`TeachingProjectionTest`4/4、`TeachingHandoffTest`3/3、`TeachingPreviewReaderTest`5/5、`TeachingRulesVectorsTest`2/2。
- **前端回归**：新增/修改双语 JSON 仅 S06 模板，`format:check`/`lint`/`typecheck`全部退出0；Vitest **141 files passed / 994 tests passed**（83.26s），Vite build成功（14.27s）。后端同时在最终源码上 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:56）**。最终 `mvn -B -q -DskipTests package` 成功，JAR **99,893,659 bytes（2026-12-19 15:06:50）**；服务已停止、18088无监听。
- **最终隔离 JAR 真实数据核对**：重新启动更新后 JAR、只读 API 遍历五个历史样本的 S06。真实历史模型行目前均记录 vendor hit，而 miss/write 为 null：API 返回新增 `vendorCacheCountsPartial`（历史S06调用可见），新预览槽位含 hit/miss/write；这是对“未上报”的诚实标注，不冒充已采集miss/write。随后真实 Edge 打开运费B真实前缀比较模型动作 `act_mc_5da80d42-cfbc-4598-9b30-17fd5628bff4_d0`：标题仍是“本地前缀比较”，预览实际显示 `vendorCacheHitTokens：1280 | vendorCacheMissTokens：- | vendorCacheWriteTokens：- | cacheBillingSource：VENDOR_API_AGENTSCOPE`，无原始 `{miss}`/`{write}` 未展开，正文实际出现“三类计数未全部上报”的边界。usage-only/digest-only仅有上述确定性单测夹具，当前历史隔离样本未观察到此真实形态，不能宣称已真实捕获该两形态。

## 25. 第三十四轮：S08 连续相同工具上限不再漏读，并修正 RUNNING 不能挂“运行终点”的边界

- **已记录字段被丢弃**：`RunSnapshot.maxIdenticalTools` 是运行级约束（`RunControl` 用同工具同参数指纹的连续尝试守卫，达到后 `StopCause.REPEATED_TOOL_LIMIT`）。它既没有进入 `addS08.hasLimit` 判断，也没有成为事实；若运行只记录此上限，整张 S08 不生成。该字段在旧十参/测试快照中可为空，不是每运行必有。
- **本轮**：`hasLimit` 加入非空 `maxIdenticalTools`；真实非空时 S08 增 `teaching.s08.fact.maxIdenticalTools`（max=记录值）。中英文准确说明它是“连续相同工具调用（同工具+同参数指纹）的运行级守卫上限”，不是单工具总次数、模型轮次、剩余额度或已触发证据。没有新增used推算、费用、预留结算、恢复、判分题。
- **更正上一轮过宽锚点规则**：`TeachingEvidenceIndex.allActionIds` 只为已终结状态加入 `act_outcome_<runId>`；上一轮“S08一律归终点”对 RUNNING/PAUSED 等可取消运行会引用并不存在的真实动作（新夹具触发 `虚构动作` 失败，已捕获）。修正 `s08Anchor`：非 `canCancel()` 的终止运行仍统一真实终点；活跃运行若有可用真实 ModelData，按既有展示兼容用它的一条真实派发动作（只作为全局事实展示位置，不称为预算触发者/设定者），无模型时用已开始/结束的真实计划节点；若无任何真实动作则不出无锚点卡。没有重新引入把运行限额说成某模型造成的因果断言。
- **回归**：原 S08 limited 有模型卡断言 maxIdenticalTools=2，并保留 act_outcome；新增 `identicalOnlyRun` LIMITED / 无模型 / rounds0 tools0 / 仅 maxIdenticalTools=2 正确生成 S08、basis闭合、anchor=真实终点、status=LIMITED、事实max=2、prompt=null。新增 `activeLimitRun` RUNNING / 仅同样上限+真实模型 `m-s08-active`，S08 anchor=`act_mc_m-s08-active_d0`、status=RUNNING、max=2、basis闭合，证明活跃运行仍可达且无伪终点。原有 noLimits不出S08、原 prefix/本地/vendor等测试不改断言全部通过。`TeachingGeneratorTest`20/20、`TeachingProjectionTest`4/4、`TeachingRulesVectorsTest`2/2；复跑最终后端 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（07:15）**。
- **前端/双语**：仅增 `teaching.s08.fact.maxIdenticalTools` 的中英文模板。五门禁 `format:check`/`lint`/`typecheck`/`test`/`build` 全部退出0；复取测试日志确认 **141 files / 994 tests passed**（77.01s），Vite build14.39s。最终 `mvn -B -q -DskipTests package` 成功，JAR **99,894,660 bytes（2026-12-19 15:18:17）**；服务已停止，18088未监听。
- **真实历史数据边界**：重新启动最终JAR只读查七个隔离样本（五历史复核+origin on/off），全部已有 S08 且均为终止状态，anchor真实终点；其 `maxIdenticalTools` 均为null，故不出现新事实。`vendorCacheCountsPartial` 等上轮 S06 字段仍在。没有重跑或新造收费模型；maxIdenticalTools新分支仅由确定性离线快照夹具验证，不能宣称真实历史卡片出现该新事实。总目标仍未完成。

## 26. 第三十五轮：S08 消费任务级角色预算与工具种类专属上限

- **已有真实配置漏读**：`TeachingSnapshot.task` 是只读任务定义，已包含 `roleBudgets: Map<AgentRole,RoleBudget>` 和 `toolBudgets: Map<ToolKind,Integer>`。`addS08` 只看 `RunSnapshot` 的运行级上限/stopCause，因此任务只配置了角色预算或工具种类专属预算时不出 S08；有运行上限时这些任务配置也完全不展示。它们不是 S08 缺失的过程观测，而是已有数据。
- **实现**：S08 的 `hasLimit` 纳入两映射非空。仅非空时新增 `teaching.s08.fact.roleBudgets` / `teaching.s08.fact.toolBudgets`；值由枚举名稳定排序（不受 `Map.copyOf` 遍历顺序影响）。角色显示 `ANALYST(maxModelCalls=3)`、`REVIEWER(maxToolCalls=2)` 等，只列非空配置，不输出 used、不把上限当已用、不计算剩余。工具种类显示 `WORKSPACE_READ=4, WORKSPACE_WRITE=1` 等，明确它区别于运行级 maxPerTool/总次数，不给未记录调用量或“已触发”断言。新增双语模板仅描述配置、单位和不可推断的边界；仍不新增判分题、预留/消耗/结算/恢复时间线或费用。
- **回归**：新增 `taskWithBudgets`（ANALYST 只有 maxModelCalls=3；REVIEWER 只有 maxToolCalls=2；toolBudgets WORKSPACE_READ=4、WORKSPACE_WRITE=1），RunSnapshot 各项运行级上限为空，真实模型动作存在；S08仍因任务预算出现，anchor=真实模型展示位置，roleBudgets与toolBudgets按稳定顺序精确相等，无maxRounds/maxIdenticalTools伪事实，noCostOrCheckpointEvidence仍在，无题。空任务预算的原 noLimits 负例、maxIdenticalTools、S06 等回归保持。`TeachingGeneratorTest`20/20、`TeachingProjectionTest`4/4、`TeachingRulesVectorsTest`2/2。
- **最终门禁与产物**：后端 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（07:02）**；前端五门禁 `format:check`/`lint`/`typecheck`/`test`/`build`全部退出0，日志确认 **141 files / 994 tests passed**（79.15s），Vite build15.12s。最终 `mvn -B -q -DskipTests package` 成功，JAR **99,896,344 bytes（2026-12-19 15:29:18）**；服务停止，18088无监听。
- **真实数据边界**：最终隔离JAR逐个获取七个历史/确定性运行的 OUTCOME S08 完整卡（用 snapshotToken 打开，不是把 related 摘要当完整事实），实际看到既有 maxRounds/maxTools/maxSeconds/stopCause 等记录；这七个运行的任务 roleBudgets/toolBudgets 映射为空，因此新角色/工具预算事实均未出现，未伪造空对象或默认值。两种新事实目前仅由确定性夹具证明；真实新任务若显式配置这些预算才会出现。目标仍未整体完成。

## 27. 第三十六轮：S08 接通已有费用预留/结算账本的只读投影（仍不冒充完整时间线或真实收费样本）

- **发现的已存在数据源**：此前 S08 文案始终称快照没有费用/预留/结算记录，但代码库已有 `cost_reservations`（每调用预留，含 reserved/settled/overBudget/status/priceVersion/时间）与 `run_cost_limits`（maxCost、当前reserved、累计settled、unknownCalls、overage、更新时间）；`CostService.reserve/settle/cancel` 会真实写入。缺的是教学只读投影，不是引擎完全没有账本。然而不能把存在表结构等同于本隔离库有数据。
- **本轮实现**：`TeachingSnapshot` 追加可选 `costReservations: List<CostReservationFact>` 与 `costLimit: CostLimitFact`；保留旧18/19参兼容构造（缺失为空/ null，不推断）。`TeachingSnapshotLoader` 用可选注入的 `CostReservationRepository`/`RunCostLimitRepository` 在同一 REPEATABLE_READ `loadOnce` 事务读本运行 rows 与 id=runId 的累计行；映射只含金额/状态/标识，不携带价格JSON、密钥或供应商敏感配置。`addS08` 将“存在费用账本”也计入真实预算事实；有行时新增 `costLimitCumulative`、`costReservationRowsCount`、每行一个 `costReservationRow`；有累计但无逐笔行时如实 `costReservationRowsAbsent`；无账本沿旧 `noCostOrCheckpointEvidence`/`noReservationOrCheckpoint`。
- **事实/边界**：累计仅展示 maxCostMicros、仍挂起 reservedMicros、已知结算 settledMicros 累计、unknownCalls 次数、overageMicros；不说 reserved 等于已花或余额，不计算 max−settled，不把未知费补0。每行按加载顺序编号，展示 status、原始 reservedMicros、settledMicros（null→UNKNOWN 而非0）、记录的 overBudgetMicros，并明确该 over 字段是结算时运行累计字段，不等于该次调用自己花费。状态仍按原值，不从状态推断调用成功。新 `costLedgerBoundary`、`costLedgerNotRemaining`、`checkpointRecoveryMissing` 保留“不是完整事件时间线、不推算剩余、不证明检查点恢复”的限制；中英双语模板齐全；旧题/无依据不出题不变。
- **回归**：对最终源码/新增记录类型，确定性强类型夹具包含累计 max10000/reserved1500/settled5000/unknownCalls1/overage300，逐笔 SETTLED(reserved4000,settled3000,over0)、CANCELLED(settled null→UNKNOWN)、UNKNOWN(settled null)、OVER_BUDGET(settled4000,over300)。S08 正确生成、basis闭合、真正终点锚定、逐槽数值/UNKNOWN精确匹配，limits不再错误声称未读取费用记录但仍保留检查点缺失；有累计无逐笔的另一个夹具准确说明未读到行，不造预留；旧无账本用例仍出现原有noCost/noReservation且新费用事实缺席。`TeachingGeneratorTest`20/20、`TeachingProjectionTest`4/4、`TeachingRulesVectorsTest`2/2、`TeachingHandoffTest`3/3、`TeachingPreviewReaderTest`5/5。
- **最终门禁/产物**：后端 `mvn -B clean test` **1456 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:52）**，证明新增可选Spring依赖使完整上下文启动且原测试不回归。前端五门禁全部退出0，复取日志 **141 files / 994 tests passed**（78.73s），Vite build14.59s。最终 `mvn -B -q -DskipTests package` 成功，JAR **99,903,136 bytes（2026-12-19 15:42:44）**；18088已停止。
- **真实数据核对/限制**：用H2只读查询 `%TEMP%\ia22-run` 隔离副本，`COST_RESERVATIONS=0`、`RUN_COST_LIMITS=0`（检查点表名非该名，未据此推断）。最终JAR重启后实际调用七个样本的OUTCOME教学/完整S08卡，服务/查询健康，无新费用事实，无行的旧边界仍在（活动的旧独立/S08相关显示异常见其既有条目，不以此新增断言）。因此本轮新费用分支只经过内存强类型夹具，**没有**真实预留/结算/未知费用样本、没有收费模型验证；也不能声称重建了逐次事件或RunCheckpoint恢复。目标仍未完成。

## 28. 第三十七轮：费用账本从真实 Spring/H2 持久化到认证教学 API 的贯穿集成

- **补强而非新功能扩张**：上一轮实现 loader 到 S08 投影，但只有内存快照单测；本轮新增 `TeachingApiIntegrationTest.costLedgerPersistedByRepositoriesReplaysThroughAuthenticatedTeachingCard`，用实际 Spring 容器、H2、MockMvc 认证管理员/CSRF 与真实 JPA 仓库，检查读完完整链路。没有改成新的收费模型运行，也没有写生产/用户日常库。
- **真实路径**：测试 `initializeAdminAndLogin` → `POST /api/tasks` 创建隔离确定性 mock 运行并等终态 → 通过 `RunCostLimitRepository.save` 保存 `RunCostLimitEntity`，调用实体真实 reserve(4000)→settle(4000,3000,false)→reserve(1500)→settle(1500,0,unknown=true)；通过 `CostReservationRepository.save` 保存三条 `CostReservationEntity`，分别调用真实 settle(3000,false)/cancel()/settle(null,true)，createdAt递增确保顺序 → 认证 `GET /api/runs/{id}/reader/teaching?mode=GUIDED&focus=OUTCOME` 获取相关S08 summary与snapshotToken → `GET …/teaching/{cardId}?snapshotToken=…&mode=GUIDED&focus=OUTCOME` 读取完整卡。
- **实际API断言**：正常200 S08卡，累计事实精确 `max=10000, reserved=1500, settled=3000, unknownCalls=1, overage=0`；row count=3；按 createdAt 加载 order为①SETTLED reserved4000 settled3000 ②CANCELLED settled=UNKNOWN ③UNKNOWN settled=UNKNOWN；prompt缺省不硬出题；旧 `noReservationOrCheckpoint` 和 `noCostOrCheckpointEvidence` 都不再出现，新 `costLedgerBoundary` 存在。由此验证了真实表→repository→loader→快照不变字段→Teaching规则→认证API完整链路，而非只在JSON里假拼快照。
- **门禁/产物**：定向 `TeachingApiIntegrationTest` **4/4**（包含原有先前的3个测试全部通过）。最终后端 `mvn -B clean test` **1457 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:34）**。重新 `mvn -B -q -DskipTests package`：JAR **99,186,234 bytes（2026-12-19 15:53:14）**；比上轮小约716KB是因为前几轮未clean的重复package把多个旧Vite哈希资源累计打进target，clean后只保留最近构建，功能未减少。18088未监听。本轮无前端源码改动，沿用上一轮五门禁 **141文件/994测试**全绿。
- **边界未变**：该测试使用真实持久化与API但费用行是测试夹具经实体生命周期持久化，不是实际收费供应商调用；历史隔离库仍无费用/累计行（上轮只读计数0）。仍非完整逐次预留→实际消耗→部分释放→结算的转移时间线，未加载/验证RunCheckpoint恢复，仍不计算余额或声称真实花费；旧无账本运行保持原文案。总目标仍未完成。

## 29. 第三十八轮：S08 读取已保存检查点的受控元数据，不把“保存过”说成“恢复成功”

- **检查到已有数据但未投影**：`RunCheckpointStore.checkpoint` 将 GUID、版本、stage、rounds/tools/elapsed、toolResult、checksum等写入 `checkpoints`；`RunCheckpointRepository.findByRunId` 已能只读查元数据。原教学快照完全没有checkpoint字段，因此S08一直写“未加载/没有检查点记录”。事实是表/写路径已有，但隔离历史库零行，不能假称这些运行真的存过。
- **本轮实现**：`TeachingSnapshot` 追加可选 `checkpoints: List<CheckpointFact>`（旧19/21参构造兼容，缺失空列表不推理）。`TeachingSnapshotLoader` 可选注入既有 `RunCheckpointRepository`，同一 REPEATABLE_READ `loadOnce` 里按真实创建顺序读本run。`CheckpointFact` 只取 checkpointId、version、stage、engine、rounds、tools、elapsedMs、createdAt；**故意不加载/不展示 toolResult、正文、checksum**，不输出原引擎状态内容。S08 把非空checkpoint行也当作真实的运行预算/恢复相关证据入口，非空才新增 `checkpointsSavedCount`、每行 `checkpointSavedRow`、`checkpointSavedBoundary` 及 `checkpointRecoveryNotProven`；`null`元数据槽显示UNKNOWN，不补数。检查点元数据没有伪装成费用累计，也没有计算恢复后剩余预算。
- **分支文案**：只有检查点、无费用账本 → 新 `noCostLedgerEvidence`/`noCostLedger` 说明未读到费用行、检查点不能替代费用、未知费用非0；不出现“没有检查点记录”。有费用无检查点 → 保留真实费用边界并明确未读到检查点保存行、未证明恢复。既无费用也无检查点 → 保持原 noCostOrCheckpointEvidence/noReservationOrCheckpoint 旧路径。有保存行时不再说未加载；明确保存记录不等于恢复，缺少RESUMED/RECOVERY_STARTED/恢复后状态核验，不从elapsedMs推算恢复后预算。新增中英文全部模板，无新增判分题。
- **确定性强类型回归**：checkpoint-only快照（无费用累计/预留）包含BEFORE_TOOL version3 rounds1 tools0 elapsed500 AGENTSCOPE、BEFORE_REVIEW version4 rounds2 tools1 elapsed1234 AGENTSCOPE；S08因真实保存行存在，basis闭合、终止锚定，count2与每行槽位精确匹配；`noCostLedgerEvidence`/`noCostLedger`、`checkpointSavedBoundary`/`checkpointRecoveryNotProven`在场，旧noCost/noReservation和cost facts不在场；仍无题。原有cost-only、role/tool budget、无账本测试全部保持。
- **实际持久化/API贯穿补强**：上一轮 `TeachingApiIntegrationTest.costLedger...` 同一真实Spring/H2运行先经真实仓库/实体生命周期保存费用行，再调用真实 `RunCheckpointStore.checkpoint(runId, BEFORE_TOOL, 1,0,500,null)` 写检查点与事件，然后认证教学API读完整S08卡。实际断言count1，row `BEFORE_TOOL/AGENTSCOPE/version3/rounds1/tools0/elapsed500`，新checkpoint boundary/recovery limit在场，费用三条与累计仍正确。首次测试键映射漏了checkpoint row导致断言失败，已修正测试映射；生产断言未放松。`TeachingGeneratorTest`20/20、`TeachingApiIntegrationTest`4/4（定向两者总24 tests通过）。最终后端全量 **1457 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:54）**。
- **前端与产物**：双语新增模板，五门禁全退出0；Vitest **141 files / 994 tests passed**（79.31s），Vite build14.77s。最终 `mvn -B -q -DskipTests package` 成功，clean JAR **99,908,497 bytes（2026-12-19 16:06:06）**；18088无监听，本轮没有可交付新收费模型运行。
- **诚实边界**：H2只读查隔离历史库 `CHECKPOINTS=0`，这些真实样本没有保存过检查点，因此新元数据只由强类型夹具及真实持久化/API集成测试证明，不是真实历史卡或收费模型输出。只读投影证明有保存行存在；没有加载/验证恢复事件、恢复后采用行、恢复成功或恢复后预算。完整恢复链仍未实现/验收，总目标仍未完成。

## 30. 第三十九轮：最终 JAR 的 390px 窄屏 + 键盘焦点冒烟（不是原生200%或读屏验收）

- **环境/入口**：最终隔离 JAR（前轮clean产物99,908,497 bytes；本轮无源码、JAR或依赖修改），Edge headless 实际已登录临时会话，viewport **390×844 CSS px**，zh-CN，打开旧真实运费运行 reader `/runs/8225cca6…?view=reader`。
- **实际结果**：reader页面 `innerWidth=390, documentElement.scrollWidth=390`，无页面级横向溢出；`teaching-open` 可见，用键盘 `focus()` + Enter 真正打开教学对照，面板可见。随后连续6次真实 `keyboard.press('Tab')`，activeElement依次为可见控件：`teaching-close`（收起对照）、运行终点、当前动作、当前分支、`teaching-tighten-mode`（改为独立作答）、“为什么这样看”（SUMMARY）；6/6非BODY。首屏正文未出现原始 `{hit}`/`{miss}`/`{write}`/`{budgets}`/`{max}` 占位。
- **长内容窄屏核对**：同一390px视口通过运行终点标签→展开全部相关项→S08卡片实际打开（此段点击为鼠标；上段键盘已达对照面板控件）。面板 `getBoundingClientRect().width=366,right=378≤390`，document scrollWidth仍390；正文1334字符含 `LIMITED` 与预算边界说明，未见 `{max}`/`{budgets}`/`{status}`/`{cause}` 原始占位。说明当前真实S08长事实在窄Panel内可读而非撑破页面。
- **明确未覆盖**：这是390px CSS viewport + 少量键盘Tab冒烟，**不是**浏览器原生200%缩放全页面检查、不同DPR/真实手机/软键盘、全量键盘操作与焦点陷阱/恢复验证、双主题×双语全排列、屏幕阅读器朗读或音频、所有卡片/弹窗/表单的适配。本轮只是实测证据补强，不修代码、不把局部通过扩大成最终可访问性验收。服务已停止，18088未监听；未提交/推送。

## 31. 第四十轮：S08 陈列真实恢复相关事件，明确事件不等于保存行、更不等于恢复成功

- **已存在却未投影的数据**：`EVENTS` 里已经有 `CHECKPOINT_SAVED`/`CHECKPOINT_SKIPPED`/`RESUMED`/`RECOVERY_STARTED`。生产者语义：RunCheckpointStore 写 CHECKPOINT_SAVED；RunEvidenceRecordService/WorkflowRecoveryService 可写 CHECKPOINT_SKIPPED；RunCommandService.resume 写 RESUMED 仅“用户请求继续执行”，普通暂停唤醒也用它；RunCreationStore/WorkflowRecoveryService 给恢复新运行写 RECOVERY_STARTED。它们都不是恢复成功或预算已恢复的充分证据。
- **实现**：`TeachingSnapshot` 再追加可选 `recoveryEvents`（新兼容重载；旧调用缺失空列表不推断）。`RecoveryEventFact` 仅保存eventType/runSeq/reasonCode/createdAt/nodeId，但卡只展示前3类槽（eventType/runSeq/reasonCode），不加载/不复制message、原始错误正文、节点/校验等内容。`TeachingSnapshotLoader` 在同一重复读事务筛选四个类型并按事件id顺序投影。S08 原有预算/停机入口才生成，事件本身不单独触发S08；有事件时新增 `recoveryEventCounts`（saved/skipped/resumed/recoveryStarted事件数，与真实 `checkpointRows` 数分开计）、每条 `recoveryEventRow`（空reasonCode/runSeq显示NOT_RECORDED），`recoveryEventsBoundary`与`recoveryEventNotProof`。仍保留已有保存元数据边界；如仅cost且无任何事件/保存行仍给 checkpointRecoveryMissing，不再错误声称完全未加载。
- **语义边界**：RESUMED只是用户请求继续，可能只是普通暂停唤醒；CHECKPOINT_SAVED只是事件日志声称保存过内部状态，不代表存在可读可用的保存行；CHECKPOINT_SKIPPED只表示某次路径跳过且原因码可能未记录；RECOVERY_STARTED只表示记录了开始，不证明完成、采用结果、恢复预算或释放费用。事件与元数据行来自不同来源，计数可以不一致；不将不一致归因为保留策略/落库失败，不将空counts补成成功次数。中英双语齐全，没有新增题/枚举充数；这些是已有事件真实记录。
- **真实旧数据证据（首次）**：只读SQL对隔离历史库统计有 CHECKPOINT_SAVED17、CHECKPOINT_SKIPPED30、RESUMED2、RECOVERY_STARTED0；七样本API复读中旧 text run `f45e9320…` 的S08完整卡实际返回恢复事件投影：`savedEvents=1, skippedEvents=1, resumedEvents=0, recoveryStartedEvents=0, savedCheckpointRows=0`，逐事件 `CHECKPOINT_SAVED runSeq=3 reasonCode=NOT_RECORDED`、`CHECKPOINT_SKIPPED runSeq=7 reasonCode=NOT_RECORDED`。保存行仍为0，所以“有CHECKPOINT_SAVED事件却读不到保存行”的差异被原样陈列，不把事件当实际保存行，更不说恢复。其余六样本该次完整卡未见新counts（其中activity旧相关投影异常见前，不外推）。
- **实际浏览器**：最终JAR隔离18088，Edge真实会话1440×1000中文打开旧text run reader → 教学对照 → 运行终点 → 全部相关项展开 → S08。面板正文1531字符实际可见 CHECKPOINT_SAVED、CHECKPOINT_SKIPPED、NOT_RECORDED；有“保存行0条”的真实计数及恢复未证明/事件语义边界，无 `{savedEvents}`/`{skippedEvents}`/`{eventType}`/`{runSeq}`/`{reasonCode}`/`{ordinal}` 原始占位。服务已停，18088无监听。
- **回归/产物**：确定性强类型事件-only夹具（无保存行、无费用）包含SAVED/SKIPPED(WRITE_TASK)/RESUMED/RECOVERY_STARTED四事件，S08正确计数/逐行、basis闭合；noCostLedgerEvidence/事件边界/事件限制在场，旧noCost、checkpointSavedBoundary、checkpointRecoveryMissing/NotProven不得误现，无题。真实持久化/API集成同一运行真实 RunCheckpointStore.checkpoint 后读回 savedCheckpointRows1、savedEvents≥1且逐事件CHECKPOINT_SAVED/NOT_RECORDED、checkpointSavedBoundary/recoveryEventNotProof均在。`TeachingGeneratorTest`20/20、`TeachingApiIntegrationTest`4/4；最终后端全量 **1457 tests / 0 failures / 0 errors / 23 skipped / BUILD SUCCESS（06:51）**。前端五门禁全0，复取 **141 files / 994 tests passed**（78.93s），Vite build14.73s。最终 clean package成功，JAR **99,913,806 bytes（2026-12-19 16:20:24）**。
- **未完成边界**：事件仅证明日志存在该类型/序/原因码，未逐项核验消息内容、校验和、事件与具体检查点/采用行/恢复后状态的贯穿对应；没有证明任何真实样本恢复成功、预算已恢复或花费正确。完整恢复链仍待具备真实可恢复样本/验证后再谈，总目标仍未完成。

## 32. 第四十一轮：英文真实浏览器核对新增 S08 恢复事件事实（验证，无源码变更）

- **环境**：最终隔离JAR（上轮clean产物99,913,806 bytes，本轮不改源码/JAR/依赖），Edge headless，viewport1440×1000，browser locale=en-US，对既有登录临时State先刷新认证，再用 `context.add_init_script` 设置应用已有偏好键 `localStorage.agent_studio_locale='en-US'`。实际读取 `document.documentElement.lang` 为 `en-US`，润色不是中文界面的假英文。
- **真实交互路径**：打开旧text run `f45e9320…` reader（`view=reader`）→真实可见 `teaching-open`点击→面板按钮实读为英文（Close contrast、Run outcome、Current action、Current branch、Switch to independent answering等）→点击 `Run outcome`→展开全部相关项→点击唯一 `data-rule-key=S08` 对照卡。
- **实际英文文本**：面板正文共4295字符（含面板其他控件/对照文案，非仅卡）；可读到 `CHECKPOINT_SAVED`、`CHECKPOINT_SKIPPED`、`NOT_RECORDED`，可读到英文恢复事件解释（“request to continue”“Recovery-related event”“completing recovery”等检查命中）以及 `RunCheckpoint metadata rows actually loaded 0` 的真实计数。在抽查的英文文本里无 `恢复相关事件`、`实际读到`、`用户请求继续`、`事件语义限定` 中文句子回退；无 `{savedEvents}`/`{skippedEvents}`/`{eventType}`/`{runSeq}`/`{reasonCode}`/`{ordinal}` 原始模板占位。事件仍只作为事件陈列，不被说成恢复成功。
- **范围与状态**：本次只证实新增S08恢复事件事实/边界在真实英文UI中可显示且翻译/插值工作；不是英文教学验收、不是全部页面/全部双主题×双语排列或读屏验收。无新代码修改，沿用后端 **1457/0/0/23 skipped**、前端五门禁 **141 files/994 tests passed**、JAR99,913,806 bytes。服务已停止、18088无监听；未提交/推送，总目标仍未完成。

## 33. 第四十二轮：以当前最终 JAR 重导出用户可执行行动清单（交付物刷新，无源码变更）

- **为何刷新**：原交付CSV生成于较早验证轮，其后完成S06字段消费、S08锚点/任务预算/费用账本/检查点及事件等修改并多次重打包。primary排序本质可能保持，但交付证据应与当前最终JAR对应，不能把旧表写成永远最新。本轮启动最终隔离JAR（99,913,806 bytes），真实Edge登录状态调用官方 `/reader/actions?limit=50` 和每动作 `/reader/teaching?mode=GUIDED&focus=ACTION&actionId=…`，另取七运行 `focus=OUTCOME`，重写两份CSV。
- **覆盖**：7样本、**124行＝117真实动作+7 OUTCOME、0 GAP**。样本行数 reviewed-shipping-B29 / reviewed-shipping-C28 / reviewed-earlier-shipping19 / origin-capture-on16 / origin-capture-off16 / reviewed-activity10 / reviewed-text6。输出列仍只含 sample/runId/actionNumber/actionId/actionKind/recommendedRuleKey/recommendedTitleKey/relation/relatedCount/availableRuleKeys/reachablePath/degradeReason，不含凭据、消息/文件正文、完整用户数据。
- **当前实际统计（覆盖文档中较早的叙事快照，以CSV为准）**：kind NODE20、MODEL_CALL37、HANDOFF13、OUTCOME7、TOOL_REQUEST24、TOOL_EXECUTION23；推荐primary S01 20、S06 37、S03 13、S08 2、S04 24、S05 23、T01 4、V01 1；relation DEPENDS_ON20、OBSERVED39、UNBOUND10、EXACT23、NOT_APPLICABLE28、DERIVED_FROM4。降级原因：空75、HISTORICAL_INPUT_ORIGINS_ABSENT_RENDER_INDEPENDENT_MATERIALS_ONLY 10、REQUEST_RECORDED_EXECUTION_RECEIPT_MISSING 11、RULE_REACHABLE_BUT_NOT_APPLICABLE_TO_THIS_ACTION 28。注意NOT_APPLICABLE的28是机制可到达但此动作不适用，不是无候选/缺陷；无候选/NO_PRIMARY是0GAP。
- **运行终点7行**：reviewed-text→S02 `teaching.s02.title.cut.workspaceScopeMissing`；reviewed-activity→S03 `teaching.independent.title`；reviewed-shipping-B→T01 `teaching.t01.title.limited`；reviewed-shipping-C→V01 `teaching.v01.title.gap`；reviewed-earlier-shipping→T01 limited；origin-capture-on/off→T01 `teaching.t01.title.blocked`。保留USER_REVIEW样本原状态，未代批准。
- **路径文案**：ACTION路径依旧 GUIDED→选动作→teaching-open→主卡/展开all-related；OUTCOME路径改为语言中立 `GUIDED/OUTCOME -> teaching-open -> outcome tab (ZH:运行终点 / EN:Run outcome) -> expand all-related if needed`，避免旧文案写“tab Terminal”与现中文/英文按钮标签不一致。
- **产物**：`行动清单-最终隔离验证.csv` 124行、42,852 bytes UTF-8 BOM；`行动清单-最终隔离验证-运行终点.csv` 7行、1,926 bytes UTF-8 BOM，mtime均为2026-12-19本轮导出。无源码/JAR/依赖修改，沿用后端 **1457/0/0/23 skipped**、前端五门禁 **141 files/994 tests passed**。18088无监听；未提交/推送。总目标仍未完成。

