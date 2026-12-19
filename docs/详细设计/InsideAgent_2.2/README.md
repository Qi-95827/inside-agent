# InsideAgent 2.2 技术详细设计 · 从真实运行生成教学对照

v2.2.0 · 2026-12-17 · 设计交接稿，基线 master c6e48ba，含尚未提交的 2.2 产品稿。下述新增类型、表、接口、用例均待开发。只读本目录即可确定实现顺序，变更前再核对实际 HEAD。

[产品](../../产品文档/InsideAgent_2.2/README.md) · [概要](../../概要设计/InsideAgent_2.2_教学对照概要设计.md) · [Figma 起点](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq/InsideAgent?node-id=65-3) · [2.1 实施基线](../InsideAgent_2.1_教学投影详细设计.md)

| 顺序 | 必读契约 | 开发产出 |
|---|---|---|
| 1 | [01 事实采集、身份与数据演进](01-事实采集与数据演进.md) | 复用已有证据，区分输入准备、调用与响应，按需补新运行的交接来源 |
| 2 | [02 确定性教学生成器](02-确定性教学生成器.md) | 核心算法、九机制规则、命题与反例、无教案推演 |
| 3 | [03 阅读协议与交互状态](03-阅读协议与交互状态.md) | HTTP、DTO、并发与降级、原文定位、练习反馈 |
| 4 | [04 验收、上线与开发交接](04-验收与开发交接.md) | 可分批实施的交接提示词、性能、兼容与回滚 |
| 测试输入 | [合成判定向量](教学判定向量.json) | 测试层可读。不得打入生产资源或当成演示标本 |

## 一条不可拆开的链

真实事件 → 已授权、同版本的事实 → 可证的区别 → 本次判断 → 能核对的输入与输出 → 为什么这样设计 → 本次还缺什么 → 可选练习。任何结论都能反向追到记录。**先决定能证明什么，再选择问什么。** 任意任务都能解释到自身的证据边界。没有实际轨迹时，最多展示启动状态或缺口。

例：陌生插件返回“已部署”。如果只有文本，能教的是“谁声称已部署”。再加实际插件执行回执，可以教“插件是否执行”。再加与环境、产物版本绑定的检查结果，才可以教“哪一版通过了哪个检查”。同一套规则不需要认识部署业务。解释业务成败须另有可信协议。

## 本版裁定

- 不增加教学 LLM、模型请求、离线标本管线、任务脚本或持久化答题记录。新增采集只在真实执行路径，阅读不补写缺字段。没有认证的文本只能作为材料。
- 2.1 的动作、机制、完整记录、E01/E02 和真实命令保留。新功能使用单独的可选读取接口，避免旧客户端强制全量投影。既有 overview 不要求同步返回新卡片。
- Figma 表达信息层级与跳转。设计稿中的轮号、题干、正确选项、章节直达、合成内容都不是业务规则。所有可判选项等权，盲测不显示带答案的侧栏。
- 首批必须让历史运行也能受益。无派发关联仍能对照两份独立材料；没有行为测试协议也能讲明回读的局限。新记录的强关联增强单独开启。禁止迁移历史数据时猜测补边。
- 术语收紧：原型中“收到”在生产按证据改成“已装入待发输入 / 调用已尝试 / 对应调用已有响应”。服务端输入重建不证明网络原始字节、供应商内部处理或模型采纳。以本目录的证据要求为准。

## 最小改动地图

基于 [后端目录](../../../backend/src/main/java/dev/workbench/) 和 [阅读器目录](../../../frontend/user-workbench/src/features/reader/)。

| 层 | 现有点 | 新职责 |
|---|---|---|
| framework / orchestration / infrastructure | AgentInput、WorkflowScheduler、ControlledModel、AgentRuntime、ControlledAgentRuntime | 只传递来源和真实调用事件，不依赖阅读 DTO 或题库 |
| store / persistence | EvidenceLedgerService、ReaderProjectionStore、reader_heads | 元数据归档、受限查询、稳定快照。不得输出题目或面向用户的话术 |
| delivery.reader | ReaderController、ReaderDtos、ReaderProjector、TeachingProjection | 分离 TeachingFactIndex、SourceResolver、TeachingRule、TeachingSelector、TeachingPresenter。普通 Java 值对象与纯函数优先，不引入规则框架 |
| 前端 | api/reader.ts、ReaderPageShell、readerReducer、StepCausalCard、TeachingBody、PayloadReaderModal | 只消费语义键、引用与反馈。命令与练习分开，保留原位返回 |

新能力不得引入反向包依赖。历史测试构造器用兼容重载和显式空集合，新缺失类型保留 UNKNOWN。不要把新增判断塞入 ActionSummaryDto.args 或前端 readerCopy 的文案分支。

