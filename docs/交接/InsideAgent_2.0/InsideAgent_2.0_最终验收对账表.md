# InsideAgent 2.0 最终验收对账表（A01–A16 / I01–I10）

- **封板日期**：2026-12-13
- **对账基准**：[InsideAgent_2.0_首课与验收场景.md](../../产品文档/InsideAgent_2.0_首课与验收场景.md) §5、[06-联调与验收.md](../../详细设计/InsideAgent_2.0/06-联调与验收.md) §2
- **状态口径**：`已验证通过` / `已修复并复测` / `部分验证（环境受限）` / `需要真人学习者验证`

---

## 一、A01–A16 验收对账

| 编号 | 验收目标 | 对应真实代码 | 自动化测试 | 浏览器 / 实机验证（C 阶段） | C 阶段整改与说明 | 最终状态 |
| --- | --- | --- | --- | --- | --- | --- |
| **A01** | 首次连接双入口（BYOK / Ollama）、保存不探测、无离线标本库 | `LessonStageCanvas.tsx`, `ModelConnectionService.java` | `LessonLaunchDialog.test.tsx`, `modelPolicyGuardrails.test.js` | 实机验证管理员初始化、保存连接零探测、手动测试成功；首页无离线标本入口 | 外部真实 BYOK Key 与本机 Ollama 需外部环境补跑；真人 30 秒计时待真人验收 | **工程已验证通过 / 待真人与外部模型补证** |
| **A02** | 首课预览范围、两小仓隔离、幂等启动、重跑不覆盖 | `LessonLaunchService.java`, `LessonTemplateCatalog.java`, `LessonStageCanvas.tsx` | `LessonLaunchServiceTest`, `LessonLaunchDialog.test.tsx` | 实机验证 `shipping-v1` 与 `activities-v1` 独立隔离建仓与权限预览 | 幂等启动、隔离目录与只读/可写范围明示均已验证 | **已验证通过** |
| **A03** | 真实动作出题、偏离路径诚实展示、公共前缀折叠 | `ReaderProjector.java`, `StepCausalCard.tsx`, `readerCopy.ts` | `ReaderProjectionA2Test`, `ReaderPageShell.test.tsx` | 实机验证 1-based 模型轮次、偏离缺口 `UNEXECUTED_TOOL_REQUEST` 诚实展示 | 未伪造不存在的工具执行 | **已验证通过** |
| **A04** | 双库两表身份列、并发/缺口/截断不误连、跨轮溯源 | `ControlledModel.java`, `EvidenceLedgerService.java`, `ReaderController.java` | `ReaderEvidenceChainIT`, `AgentScopeIdentityChainA0Test`, `PostgresPgVectorIntegrationTest`, `EvidenceLedgerServiceTest` | 实机核验记录块与因果边；H2 `V24–V26` 与 PG16 `V14–V16` 全通过 | **C 阶段修复** `EvidenceLedgerService` 在 H2 MVCC 并发争抢最后配额的竞态（64 槽分段锁 + `saveAndFlush`） | **已修复并复测** |
| **A05** | 多上游并行与汇合、交接来源与权限分离 | `ReaderProjector.java`, `MechanismCatalog.java` | `ReaderProjectionA2Test`, `ReaderB1B2IntegrationTest` | 实机核查 `handoff` 与 `agent_assembly` 模块实例 | 缺并行自然触发时诚实标 `NOT_TRIGGERED` | **已验证通过** |
| **A06** | E01 写前版本对比、禁止前端伪判、缺失拒绝 | `ReaderExperimentEngine.java`, `VersionGuard.java`, `ExperimentLabView.tsx` | `ReaderB1B2IntegrationTest`（含写后 `ResourceVersion` JSON 兼容）, `ReaderB1B2.test.tsx` | 实机验证非写动作准确返回 HTTP 422 人话解释；写动作 200 推演由集成测试与前期实机验证覆盖 | 严格拒绝缺少版本基准的动作 | **已验证通过** |
| **A07** | E02 写授权裁剪、E03/E04 预测与零副作用 | `ReaderExperimentEngine.java`, `AgentAssemblyPlanner.java`, `ExperimentLabView.tsx` | `ReaderB1B2IntegrationTest`, `ReaderB1B2.test.tsx`, `ReadOnlySideEffectProbeA0Test` | C 阶段实机在中英双语下运行 E02 写授权裁剪预测均返回 HTTP 200 一致判定并截图留证 | 零副作用由 8 通道探针持续守卫 | **已验证通过** |
| **A08** | 现场与阅读解耦（FOLLOW / PIN）、断流轮询兜底、返回位置 | `readerReducer.ts`, `ReaderPageShell.tsx` | `ReaderPageShell.test.tsx` | 实机验证阅读固定、返回上一步与轮询同步横幅 | 阅读操作不发送运行控制命令 | **已验证通过** |
| **A09** | 并发多分支审批、版本冲突 409、过期动作拒绝 | `ReaderCommandController.java`, `PendingCommandBar.tsx` | `ReaderB1B2IntegrationTest`, `ReaderB1B2.test.tsx` | 极简首课不自然触发并发审批，确定性断言由自动化测试覆盖 | 409 乐观锁冲突与过期拒绝全绿 | **自动化已验证通过** |
| **A10** | 终态只读阅读与实验新增外呼、写盘、改库全为零 | `ReaderController.java`, `ReaderExperimentEngine.java`, `RecordedSampleController.java` | `ReadOnlySideEffectProbeA0Test` (8 通道探针), `RecordedSampleIntegrationTest` | 实机验证阅读、机制索引、E02 实验与 1.x 标本下线页零外呼零写库 | 覆盖 21+ 端点均 0 副作用 | **已验证通过** |
| **A11** | 九大机制索引三态诚实展示，无证据不点亮 | `MechanismCatalog.java`, `MechanismIndexView.tsx` | `ReaderPageShell.test.tsx`, `ReaderB1B2IntegrationTest` | C 阶段实机核查中英双语九大机制 `OBSERVED` / `NOT_TRIGGERED` / `DISABLED` 三态 | **C 阶段修复** AUD-11（英文长标题零截断）与 `occ.reactionKey` 词条翻译 | **已修复并复测** |
| **A12** | 区分已写未测试、拒止、未知与只读完成 | `ReaderProjector.java`, `StepCausalCard.tsx` | `ReaderProjectionA2Test` | 实机验证 `BLOCKED` 与缺口状态诚实区分模型自述与真实执行 | 不把写回执或模型自述冒充测试通过 | **已验证通过** |
| **A13** | 跨账号隔离 404、撤权清理、刷新不保留内存正文 | `ReaderController.java`, `ReaderPageShell.tsx`, `PayloadReaderModal.tsx` | `ReaderB1B2IntegrationTest`, `ReaderEvidenceChainIT` | 跨账号统一 404，阅读位置仅驻留内存、刷新清空 | 隐私与越权防护完整 | **已验证通过** |
| **A14** | 双主题液态玻璃、中英 1:1、键盘可达、窄屏与长运行性能 | `palettes.ts`, `workbenchTheme.ts`, `frontendGuardrails.test.js` | `ReaderPerformance.test.tsx` (200 动作 50 次切步 p95 ≤ 200ms), `frontendGuardrails.test.js` | C 阶段实机验证 Porcelain Light / Obsidian Dark、ZH/EN、390×844 零横向溢出、键盘 Tab 导航 | 2,000 动作生产真机极限长任务压测待专项环境补测 | **工程已验证通过** |
| **A15** | 生产无 `samples/`、无录制流水线与假模型、旧 API 410、旧深链安全下线、1.x 历史兼容 | `RecordedSampleController.java`, `LegacySampleRetiredView.tsx`, `RunHistoryPage.jsx`, `AgentKernelLifecycle.tsx` | `RecordedSampleIntegrationTest`, `LegacySampleRetiredView.test.tsx`, `KernelRingRouting.test.jsx`, `modelPolicyGuardrails.test.js` | C 阶段实机验证 `#/runs/sample_84f_bubble_sort` 展示下线提示且 0 请求 `/api/samples`；`#/runs` 无标本筛选；`#/architecture` 绑定真实运行 | **C 阶段彻底完成** 0-Key 退场与 410 鉴权契约 | **已修复并复测** |
| **A16** | 迁移练习 `activities-v1` 零答案、独立定位证据 | `LessonTemplateCatalog.java`, `ReaderPageShell.tsx` | `LessonLaunchDialog.test.tsx`, `ReaderPageShell.test.tsx` | C 阶段实机验证预览零答案、只读限制与真实运行记录 | 10 名真人 5 分钟迁移验收待组织真人执行（见评分表） | **工程已验证通过 / 需要真人学习者验证** |

---

## 二、I01–I10 核心工程不变量对账

| 编号 | 工程不变量 | 验证依据 | 结论 |
| --- | --- | --- | --- |
| **I01** | 真实动作与模块反应一一对应，不虚构未触发机制 | `MechanismCatalog.java` + C 阶段中英实机核查 `OBSERVED` / `NOT_TRIGGERED` / `DISABLED` | **已验证通过** |
| **I02** | 跨账号、游标绑定、防越权 404 与内存零残留 | `ReaderCursorCodec.java` + `ReaderEvidenceChainIT` + `ReaderB1B2IntegrationTest` | **已验证通过** |
| **I03** | 大载荷流式切片、UTF-8 码点边界、重复键与大整数保真 | `Utf8CodepointChunker` + `rawJsonTree.ts` + `PayloadReaderModal` 中英实机验证 | **已验证通过** |
| **I04** | Dry-Run 复用生产纯函数且读写完全隔离零副作用 | `ReaderExperimentEngine.java` + `ReadOnlySideEffectProbeA0Test` + C 阶段 E02 实机 | **已验证通过** |
| **I05** | 交接与授权严格区分，不因授权变化抹除历史交接 | `AgentAssemblyPlanner` + `ReaderB1B2IntegrationTest` + C 阶段 E02 实机 | **已验证通过** |
| **I06** | SSE 断流降级轮询与并发乐观锁 409 冲突保护 | `ReaderPageShell.tsx` + `ReaderCommandController.java` + `ReaderB1B2.test.tsx` | **已验证通过** |
| **I07** | 性能与取消防竞态（200 动作切步 p95 ≤ 200ms、epoch + AbortController、配额并发锁） | `ReaderPerformance.test.tsx` + `ExperimentLabView` 迟到防护 + C 阶段 `EvidenceLedgerService` 64 槽分段锁 | **已修复并复测** |
| **I08** | 迁移练习零预置提示与零静态伪造 | `LessonTemplateCatalog.java` + `ReaderPageShell.test.tsx` + C 阶段 `activities-v1` 实机 | **已验证通过** |
| **I09** | 双主题实底代码与玻璃分层可读性 + 中英 1:1 守卫 | `frontendGuardrails.test.js` + `palettes.contrast.test.ts` + C 阶段浅暗双语 13 张实机截图 | **已修复并复测** |
| **I10** | 终态诚实区分执行成功、写回执与行为测试验证 | `ReaderProjector.java` (`BEHAVIOR_UNVERIFIED` / `COMPLETED`) + 实机验证 | **已验证通过** |
