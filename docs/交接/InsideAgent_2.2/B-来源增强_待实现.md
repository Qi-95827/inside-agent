# B 批 · 来源增强（当前未实现）

状态：**存储/读侧地基 + 保守单依赖采集切片 + 读侧说明卡已写；真实端到端未验证、仍是保守切片**。

- 已加 H2 V27 / PG V17 `reader_input_origins`、实体/仓库、`TeachingSnapshotLoader.inputOrigins` 读取；H2 验证外键块删除级联（PG 实机未验证）。
- 已加 `ClaimedNode.attemptId`、`AgentInput.Origin` 与 `WorkflowScheduler.inputOriginsFor`：`teaching.capture-origins=true` 且本次输入的所有上游依赖都非空、无 toolEvidence、形态可识别时，为每条依赖生成一条 `DERIVED_FROM` / `RESULT` 提示（各自 inputOrdinal；条数 >64 或任一依赖形态不明/空白/带 toolEvidence 时整组省略，不按文字搜索）。`AgentScopeExecutor` 把提示放到初始 USER `Msg.metadata`，不改变模型可见文本；`ControlledModel.buildInputEvidence` 只在该 USER 消息第一 TEXT 块上落实 `messageIndex/blockIndex`。新增 `AgentScopeUserOriginPropagationTest` 1 test 通过：用真实 SDK `ReActAgent` 和 mock `Model` 确认初始 USER 消息 metadata 会保留到最终 `model.stream` 请求；这仍不包含 `AgentScopeExecutor` 全依赖装配与 `ControlledAgentRuntime` 到台账的贯穿调用。
- `EvidenceLedgerService` 将 `CapturedOrigin` 随 `PublishRequest` 传入 `reserveForWriting`：在写入 `WRITING` 记录与结构块的同一事务内先 flush 块再保存来源（只接受 scope 同一 attempt、USER/TEXT 目标、来源为 `WORKFLOW_ATTEMPT`/`SYSTEM_CHECK`、relation=`DERIVED_FROM`、field=`RESULT`、schema=1；核验目标块并生成版本化长度分隔 SHA-256 `origin_key`；同键已存在时只跳过不覆盖）。若来源写入抛错会回滚该结构事务，不再在发布后单独写来源；后续分片落盘/完成发布仍是独立步骤（不声称整个多事务发布协议原子）。无真实全链路/SDK 集成测试，只有 `ControlledModelInputOriginTest` 3 个直接元数据映射/摘要防护测试与 `EvidenceLedgerServiceTest` 新持久化断言。新增初始输入正文 SHA-256 写入 metadata：若压缩/改写后同一 metadata 被带到正文已变的消息，ControlledModel 比对失败并诚实丢弃来源（旧无摘要 metadata 兼容）；摘要/压缩后的**有效父集合转移**仍未实现。
- 读侧已消费：`TeachingRuleBook.addS04WorkflowOrigins` 对同 run、同记录/修订/目标 USER TEXT 块、同接收 attempt、schema=1、`DERIVED_FROM`/`RESULT`、来源为 WORKFLOW_ATTEMPT/SYSTEM_CHECK 的 origin 生成 S04 **无题目说明候选卡**：单条为单父派生；同一目标块、同 receiver、inputOrdinal 各不相同的多条保留为 **多父派生**（关系 DERIVED_FROM、保留每父 ORIGIN basis、明确不表示互相反驳）；同一目标块存在重复 ordinal 的多条则生成 **CONFLICT 说明卡**（CONFLICT、dispatch UNKNOWN）。均 ready=false、优先级 6、可能被截为次要候选，不冒称 EXACT/原文/模型采纳、不生成单选题目；receiver 不一致则整组跳过。`TeachingGeneratorTest` 覆盖通过（共 9），新增 1 对 zh/en `workflowMultiParent` 词典键通过 i18n 检查。
- 已加写入保护：候选总数 >256 或任一目标块候选 >64 时整组省略（不写、不报错、不重发模型请求）；`EvidenceLedgerServiceTest` 现 9 tests 通过，覆盖 65 条同块整组省略、64 条存入、257 条分散在不同消息位置时按总数上限整组省略（行数保持 64）。另验证同键但 receipt_key 不同时保留原行、不覆盖（原 `receipt-original` 不变）；仍未实现把争议键标成 CONFLICT/撤回。
- **尚未完成**：摘要压缩时父集合的转移/裁剪、异载荷同键冲突标记/撤回、多父前端专有展示（当前只显示事实与多 ORIGIN basis）；无 `AgentScopeExecutor` 经真实 SDK 到台账的贯穿测试；PG 空库迁移 5/5 与来源 FK 级联 1/1 已在临时容器验证，旧库升级/事务回滚/并发配额未专项验证；未验证真实模型重试/双订阅；跨分片落盘/最终发布的整体事务不在本次范围。

## 为什么暂未硬写

- 现有 `AgentInput` 的上下文是单个字符串（`AgentInput.text()`），`AgentScopeExecutor` 把它作为单条用户 goal（`agent.call(goal)`）交给 AgentScope；`ControlledModel` 在最终消息列表上生成证据块。仓库目前没有把某个 workflow dependency 映射到最终输入中独立块/字段的受信元数据。
- 设计 01 §2.2 禁止按最终文字搜索/摘要包含/文本相等来恢复身份；若把多个 dependency 都强行映射到同一个整段 goal 块，会把“派生自多个父”误报成唯一精确来源或冲突，违反“不造假强边”。因此未用伪造映射或脆弱字符串匹配来充当 B。
- 现有 A 批只读规则通过既有 `evidence_links` 和入站工具结果 origin 做降级；B 的新 `reader_input_origins` 是独立补强，不是 A 的前置条件。

## 完成 B 必须做到（建议顺序）

1. 已完成 H2 V27 / PG V17 `reader_input_origins`（字段、外键、两个索引见 `docs/详细设计/InsideAgent_2.2/01-事实采集与数据演进.md` §3）；实体/仓库、`TeachingSnapshotLoader.inputOrigins` 读取、H2 块删除级联验证。仍需 PG 真实环境/旧库升级验证。
2. 独立开关 `teaching.capture-origins`（已有 `TeachingSettings.isCaptureOrigins()` 配置入口）；关闭时不写新表、A 批只读仍可用。
3. 已做保守切片：`AgentInput` 增加可选 `origins` 并保留旧重载，`WorkflowScheduler` 在同一次 `attempt.dependencies()` 上生成保守单依赖提示；多父与复杂字段元数据仍未实现（避免把整段 goal 错标成精确字段来源）。
4. 装配器/消息克隆/压缩必须显式转移或按设计切断来源：只保留能定位到真实最终消息块的映射；无法保留时不写（降级），不按文字回填。
5. 已做保守切片：消息 metadata → `ControlledModel` `ModelDeliveryEvidence.origins` → `EvidenceLedgerService` 持久化；只接受上述单依赖 DERIVED_FROM。**未做**：与证据发布同一原子事务、同键异载荷冲突标记/撤回、每块 ≤64/每输入 ≤256 配额、真实全链路测试与真实模型重试/双订阅验证。
6. 部分已做：`TeachingRuleBook.addS04WorkflowOrigins` 只消费同 run/块/attempt 的单条 DERIVED_FROM origin，生成无题目的说明卡；多父保留、EXACT 来源、CONFLICT 卡仍待实现。继续不新增“模型已采纳”。
7. 补测试：H2/PG 空库、旧版本升级、重发同来源、异载荷冲突、发布回滚、配额、级联清理（D11）；D02 单依赖/并行多父/双重订阅/失败重试/跨运行/重复块；D03 USER 伪造调用 ID/权限/检查/dependencies 零新增可信边；关采集仍走 A；真实模型隔离工作区验证与性能（D12/D13）。

## 验收前不要声称

- 不要说已采到新强证据或已通过 D02/D03/D11。
- 不要把合成记录直接插入快照的测试声明为真实采集链路；采集层必须有真实 `AgentInput → ControlledModel request → evidence block → origin row` 的贯穿测试。
- 不要自动提交/推送，或触碰用户本地文档与 `backend/cp.txt`。
