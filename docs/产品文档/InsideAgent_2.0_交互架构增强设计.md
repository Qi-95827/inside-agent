# InsideAgent 2.0 · 交互架构增强设计

**交互基线 v1.1 · 2026-12-12 · 开发前决策稿**
产品范围遵循 [PRD v2.0.1](InsideAgent_2.0_Harness交互式实验室_PRD.md) 与 [首课及验收](InsideAgent_2.0_首课与验收场景.md)。本文增补 [交互与视觉 v1.0](InsideAgent_2.0_交互与视觉设计文档.md)、[大载荷阅读](InsideAgent_2.0_大载荷与原始交互数据阅读设计.md) 与 [技术概要设计](../概要设计/InsideAgent_2.0_Harness交互式实验室_技术概要设计.md)。同一操作有冲突时，按本文的选择、返回、预测和提示语义执行。1.0 视觉宪章、真实运行和零新增副作用要求保持不变。

**原型入口**　[从第 2 轮输入开始](https://www.figma.com/proto/Rm8typSbnLyaWTIF0BnJBq/InsideAgent?page-id=45-2&node-id=61-2523&scaling=scale-down) · [读取网关](https://www.figma.com/proto/Rm8typSbnLyaWTIF0BnJBq/InsideAgent?page-id=45-2&node-id=61-3465&scaling=scale-down) · [授权预测](https://www.figma.com/proto/Rm8typSbnLyaWTIF0BnJBq/InsideAgent?page-id=45-2&node-id=61-3008&scaling=scale-down) · [版本预测](https://www.figma.com/proto/Rm8typSbnLyaWTIF0BnJBq/InsideAgent?page-id=45-2&node-id=61-3209&scaling=scale-down) · [手机缺证情境](https://www.figma.com/proto/Rm8typSbnLyaWTIF0BnJBq/InsideAgent?page-id=45-2&node-id=61-7028&scaling=scale-down)。均为设计示意。本文中的示意 ID、数值与行数只在各自示例内成立。

## 1. 这轮要解决的理解障碍

新手看到“工具已返回”时往往同时做了三个推断：文件已经读出、平台已把它放进下一轮、模型一定依据这段内容行动。三句需要不同证明。产品应帮助用户亲自查到前两句的依据，并停在第三句的证据边界。

| 读者现在的困惑 | 设计决定 | 能否进入研发的判别条件 |
|---|---|---|
| 不知道内部模块何时参与 | 当前动作展开局部模块路径，必要时扩展到上下游 | 不开索引能指认本步处理者与结果 |
| 知道模块名，看不懂内部行为 | 模块展示操作数、规则、结果与去向 | 能从结论点回本次输入及输出 |
| 多份长 JSON 很难手动比对 | 对照按变化单元组织，原文按字段定位 | 一次点击可以查决定性字段，完整可见记录至多两次操作 |
| 看深了忘记研究哪次调用 | 当前阅读位置、来源和现场独立，返回恢复精确位置 | 退出对照或实验后不重新找消息 |
| 新手不知道该提什么问题 | 从已发生事实触发一道可忽略的问题 | 无引导也能查完整事实，迁移练习第一遍不泄题 |
| 点击模块跳到另一件事 | 对象类型决定动作。跳转文案包含目标与影响 | 读取放行不得跳写前检查，看到实测值不能自动进实验 |
| 能看答案，不能验证理解 | 用户先选预测再核对决定性条件，也可跳过 | 正误和不确定有区别，真实任务状态不变 |

**禁止用更多一级入口解决理解成本。** 保留运行、实验、机制索引。任务依赖图、模块运转图、字段关系图是同一选择的不同范围。全局 DAG 解释“谁等待谁”，局部路径解释“这次怎么处理”，字段视图解释“这一项从哪来到哪去”。从任一范围进入下一范围都要带着对象身份。

## 2. 一个动作，两种顺序，四块区域

```text
修复运费函数  /  现场 审查中  /  待决定 1                     回到现场
分析已结束  ──  修改已结束  ──  审查进行中                   看依赖
─────────────────────────────────────────────────────────────────
浏览目录          修改者 › 尝试 1 › 第 2 轮 › 工具结果       阅读已固定
                  工具结果怎样进入下一轮？
① 接收分析        本次涉及的处理环节                        模块检视
② 模型提读        读取 → 消息装配 → 模型请求                消息装配
③ 文件读回                   └┄ 前缀观测                    本次输入及规则
④ 第 2 轮 ●       输入             处理       输出           实现与局限
⑤ 请求写入        先前消息           保留      共同前文       可查证据
⑥ 写前校验        执行回执           引用      结果块         可选思考题
                  查看完整输入       只看变化   追到读取回执
```

### 2.1 首屏的优先顺序

1. 任务岛常驻现场状态、真实待办、有效工作区范围。读者操作的对象另外写“你在看”。现场有风险时提高可见性，不夺焦点。
2. 最醒目的是一个可回答的问题或事实标题，随后一句话说明本次确定发生了什么，关键影响和不知道的部分。没有教学模板时使用通用事实标题。
3. 中央只显示当前动作的决定性处理环节、输入输出对照、可见缺口。默认呈现当前模块和少量直接上下游，完整记录按需加载。右侧检视片只解释当前选中对象，不并列堆放第二份时间线。
4. 正式控制留在任务岛和审批面。阅读区只有查看、追踪、比较、原理、返回、实验。真实重跑、恢复和分叉必须经过确认。终态回看从结果和任一证据都能进入。
5. 新手没有主动固定阅读时跟随现场。选择历史、模块、字段、原文、对照、实验或正文选区即固定。固定后新动作只更新现场状态和相对阅读点的新增数，不自动替换正文。

**浏览顺序**按可证顺序和分支切步。**因果顺序**沿明确引用前后跳。相邻的两行只能说明浏览相邻。未声明依赖的两项，即使时间先后明确也不得画箭头。“下一步”遇到分支先选路径，“查看接收者”只列实际得到该信息的对象。

### 2.2 宽度与减法

- 1440 与 1366 主区按既有视觉规范安排。优先保住决定性输入、处理、输出三项。正文不足时，先把动作目录收为带当前项的按钮，再压缩辅助说明。禁止缩小字号硬塞九个模块。
- 760–1279 保留右侧浮片和左侧来源锚点。空间不足时，点“比较”在同一平面展开。≤759 采用单列和可切换目录，顶部保留对象名与回到本步。比较按字段逐对上下配列。手机触点至少 44×44，长值中间省略但可查看全部获准值。
- 长链首次显示当前、决定性模块、直接上游和下游。其余显示“另有 N 个环节”。参与范围不明确时不用精确数量。200% 缩放按实际可用宽度重排。连线不可遮挡代码或成为唯一点击路径。
- 继承 1.0 瓷白浅 / 深空暗。玻璃限导航、任务岛和检视层。正文、代码、变化表实底。蓝色用于当前选择，绿色限实际成功，琥珀用于风险或明确标注的假设。预测前所有答案同字重、同底色、无预选。假设永不写回真实时间线。

## 3. 模块运转图如何生成

### 3.1 同屏读懂一次循环

```mermaid
flowchart LR
  A["角色装配 · 工具范围"] -->|能力约束| B["工具网关"]
  M["模型 M1 · 提出读"] -->|请求块| B
  B -->|允许继续| C["文件服务 · 读取"]
  C -->|回执 T7| D["消息装配"]
  H["上游交接"] -->|注入片段| D
  D -->|候选内容| E["上下文处理"]
  E -->|有效输入| F["模型 M2"]
  E -.指纹观测.-> G["前缀分析"]
  F -->|如有新请求| J["下一次判定"]
```

此图描述关系种类和一个可能实例，不能直接做成每次都点亮的固定管线。能力约束不等于调用，观察分支不代表网关拦截或请求被改写。M1 与 M2 是两次调用，循环展开为不同实例，不能因类名相同而复用同一个执行结果。

| 关系 | 画法与可点击说明 | 必要依据 |
|---|---|---|
| 直接传递 | 实线箭头，标“回执”“注入”“实际输入” | 同一调用、确定块引用或已验证映射 |
| 加工 | 中间明确写“卸载”“摘要”“提取”等，保留原值和目标 | 可证转换记录及输入输出范围 |
| 能力或执行条件 | 带判定符的边，标“允许继续”“拒止”“需决定” | 本次有效规则及判断，不能用配置推测 |
| 观察 | 侧置虚线与“观测”文字，点击只看被观察对象及报告 | 观测记录存在，不将观察者画成内容消费者 |
| 同值、同资源 | 并排“也出现于”或“同一文件”，无传递箭头 | 完整值、可比语义和授权范围 |
| 未参与、无记录、未知 | 明确负证据才说未参与。缺证画断点，写缺少的事实 | 仅看到后续成功不补前序调用 |
| 并行与汇合 | 独立泳道，汇合逐项列满足、等待、未知 | 真实依赖边、接收记录或执行身份 |

**现场构图规则**　以 actionId 定位锚点，在授权边集合内一次展开直接相邻关系。先列改变结果的规则，再列处理同一字段的模块，最后列旁路观测。相同证据、版本与语言必须得到相同内容。重复的短动作可按尝试折叠，拒止、写入、首次权限变化、人工决定和重试边界单列。新证据补入时稳定已有节点位置。无合法边时显示两张独立记录与解释，禁止用动画跨过断点。

### 3.2 点击语义的统一裁定

| 点哪里 | 第一反应 | 再深入 | 明确禁止 |
|---|---|---|---|
| 任务节点 | 选该节点与尝试，恢复最后所读动作 | 查依赖与汇合 | 自动跳同名其他尝试 |
| 本步内模块 | 原屏突出其输入、处理、输出，检视片换内容 | 看本次判断、规则和源码 | 因同一个类也用于写入而改变操作对象 |
| 上下游模块 | 先标目标动作与关系，再按显式链接进入 | 返回恢复来源 | 把“接下来”当作随意推荐的知识点 |
| 本步字段 | 高亮所属模块，展示含义、来源、去向及局限 | 追踪具体引用，打开完整记录 | 无确定关联时选第一个同值 |
| 判定值 | 展开当时操作数、比较结果和影响 | 手动进入可用实验 | 点击真实值自动改变条件 |
| 规则或类名 | 解释职责、版本、取舍及代码符号 | 主动打开外链，版本不符标参考 | 自动请求外部内容 |
| 现场或待办 | 获取当前已确认对象及影响范围 | 明确决定后再提交 | 跳到未来的交付、自动批准 |
| 回到原位置 | 还原查看对象与视图状态 | 失权时回合法上层 | 重发命令、重跑任务、恢复旧权限 |

## 4. 每个模块的内外两面

### 4.1 模块说明的最小内容

人话职责用一句话。**本次事实**分别给输入引用、适用条件、实际处理、输出引用、下一影响。**设计原理**解释做这一步保护什么、有何取舍、哪些结论超出记录。**实现**提供版本、类、可核对的方法和代码入口。一个模块可能只有部分字段。内部判断未记录时展示缺口，不靠静态源码倒推出当次中间变量。

| 模块主题 | 当前屏要露出的变化 | 进入内部后必须核对 | 容易误学的地方 |
|---|---|---|---|
| 规划与调度 | 哪个节点还在等谁 | 计划版本、直接前置、满足时刻与实际启动 | 就绪与已运行要分列 |
| 角色与能力装配 | 哪个工具为何可用或被裁剪 | 声明、工作区、角色和节点限制、最终授予 | 接收消息不会自动获得权限 |
| 多 Agent 交接 | 交出多少、收到多少、进入哪次输入 | 原交接、接收回执、平台选取、注入范围 | 只给引用不等于读到全文 |
| 模型与工具 | 谁提出，谁执行，谁收到 | 发起块、执行身份、消费结果块及各自尝试 | 进入请求不等于模型采纳 |
| 网关与副作用 | 哪一关改变了结果 | 参数版本、实际值、规则、审批、回执与回读 | 读取和写入不能共用另一动作的判定 |
| 上下文与缓存 | 减少多少、前缀断在哪 | 六段内容占用、L0–L3 实际记录、四块指纹、厂商报告 | 消息前文相同、指纹相同和真实命中分别计算 |
| 记忆与检索 | 为什么某段内容进入提示词 | 冻结与实时来源、获准候选、排序和注入 | 排名第一不代表一定被注入 |
| 预算与恢复 | 还在结算什么 | 限额、预留、已用、在途和恢复边界 | 暂停阅读不冻结费用 |
| 子任务、技能与外部工具 | 委托范围与返回内容 | 子任务授权、技能加载、工具调用和独立成本 | 主窗口节省与总成本分开显示 |

**四类深读形式**　集合裁剪用保留与差集，内容变换用前后对照，规则用实测与条件，汇合用来源与接收。复用这些组件，保留压缩刻度、前缀对齐和网关门标的专用视图。仅在详情里展开多维数据，不能把每个机制都做成独立管理页。

### 4.2 变化对照的统一语言

先回答“哪一项变了”，再给完整两侧。比较前显示左、右对象名称、尝试、记录版本和可比范围。不同对象类型用不同的等价判定。比较口径不可混用。

| 类型 | 判断依据 | 默认强调 |
|---|---|---|
| 消息 | 同分支连续实际请求中，角色、块类型、引用与完整摘要 | 新增、移除、替换、未对齐；共同前文折叠 |
| 工具 | 同角色条件下前后有效授予，或明确标注两个角色的横向对比 | 保留、裁剪、装配拒绝及依据。横向差集不声称历史变更 |
| 交接 | 一次发送与确定的接收尝试 | 已送达、已注入、仅引用、转换、明确丢弃、未知 |
| 压缩 | 本轮处理前后与已记载的阶段数据 | 原块、摘录、产物、摘要及受保护项。没有分段数据不倒推 |
| 文件 | 同资源、同算法、同语义的完整版本与回读 | 期望、写前、写后、回读分列。短字符串仅作显示 |
| 前缀 | 相邻模型调用的四个稳定指纹块 | 首处不同、其后不计入连续前缀。未上报、未测量和零分开 |

“只看变化”仅隐藏已证未变项，始终保留关键未知、拒止与决定性相等值。比如写前版本相等使本关通过，即使切到只看变化也须保留。无变化写明“已核对的 N 项没有变化”，另列无法比较项。“只看移除”只在有明确移除证据时出现。缺任一侧的历史不能显示删除数。切换不会重排源数据、改写历史或清空原定位。

## 5. 从动作深入到一个 JSON 字段

### 5.1 一份数据的四种读法

1. **事实摘要**直接露出改变结果的值和限制。选中后定位真实来源。若视图还没加载，先显示新对象标题与占位，避免上一份正文误导。
2. **结构对照**以已证输入、处理、输出对齐。每行携带原记录和目标字段引用。显示“只看新增 2 条”时同时显示原有消息范围与返回完整输入的动作。
3. **完整记录**保留获准且已存字段，初始光标在命中处。查看记录目录、格式化、保存文本、内层 JSON 和代码正文，复用已有阅读器。由对象生成的 JSON 标“重建”，不冒充网络原文。
4. **字段检视**由光标或明确点选驱动。先显示当前路径、值类型、作用与证据，再列可证去向。长字符串、数组、转义正文在本地按需解码。内层路径要保留外层字段。纯文本无法可靠识别结构时保留文本位置和查找，不硬套语义。

| 字段或位置 | 优先说明 | 下一跳 | 不可做的推断 |
|---|---|---|---|
| tool_call_id | 消费块指向哪次请求 | 发起响应块与实际执行两条独立链接 | 只凭供应方 ID 全局匹配 |
| sourceToolCallId | 哪次执行产生结果 | 对应工具回执 | 仅仅同名就跳转 |
| fullResult / content | 回执原文、摘录还是消息正文 | 解开字符串、查看代码或返回父级 | 将截断文本还原成未保存内容 |
| parametersJson | 当前工具声明的参数结构 | 打开对应声明和当时授予记录 | 声明存在就认定能执行 |
| expectedSha256 / beforeSha256 | 谁提出期望、谁观测实际值 | 查看同一写入的判断，资格满足后才出现 E01 | 从读取事件直接跳到任意同值写入 |
| handoffId / artifactId | 发送、接收、引用和注入各自的证据 | 选择实际接收尝试与版本 | 看到产物就断言模型读取 |
| 未登记字段 | 类型、完整路径、所属记录、长度和已知范围 | 返回上级或复制获准值 | 根据字段拼写编造业务用途 |

**字段点击与值追踪分离。** 任意获准字段可以查看。仅 PRD 白名单及可核验的内部引用可建立自动追踪。业务语义按记录类型、方向、schema 与路径模式共同确定，不能只用末级键名。模型文本或嵌套用户数据中出现同名字段，不得点亮平台关系或获得实验资格。当前 HTML 仅处理已知合成字段，不能直接移植其匹配方法。

### 5.2 返回协议

| 操作 | 入栈内容 | 退出与恢复 |
|---|---|---|
| 点同一屏另一个字段 | 局部替换选择，保留原动作和来源 | 关闭检视片回触发点，不逐个回放光标移动 |
| 明确追到另一记录或分支 | 原动作、尝试、记录版本、视图、字段和焦点 | 返回精确原记录。若现场已推进则停在原阅读位置 |
| 打开原文、解码、全屏对照 | 上级视图、展开项、查找范围、命中位置、滚动锚点 | 顺序退出。位置失效先找同字段，找不到说明版本变化，不猜相似字段 |
| 从字段进实验 | 保存实验来源、固定证据版本与原视图 | 预测和结果均属一层。退出直接返回来源，不把答案页留在返回链 |
| 从历史开待办 | 当前阅读点与待办对象分开存 | 提交、过期、取消后回阅读点。禁止再次提交上个决定 |
| 用户主动回现场 | 最近一次固定阅读位置 | 允许一次“返回刚才位置”，不形成原地循环 |
| 失权、账号更换、退出 | 清除受影响范围 | 清旧正文、检索和 Worker。迟到响应不能还原。刷新不恢复学习进度 |

浏览器返回、Esc 与可见返回按钮作用一致。Esc 优先关闭最内层菜单、查找或浮层，不得触发真实命令。锚点仅在当前页面会话内存存在。定位依次用稳定记录、版本、块、结构路径、同名序号、源片段定位。像素只用于微调。正式版以轻量引用和有界窗口恢复，禁止把几十 MB 正文复制进历史栈。

## 6. 主动引导与实验

### 6.1 一次只问一个与证据有关的问题

候选由当前模板、作用域、已证事实和未被跳过的提示键生成。排序为需要用户决定的真实风险优先，其次是阻碍理解的证据断点、首次关键变化、首次完整回填、可选设计取舍。真实待办显示在任务岛，暂停教学提示抢占。相同优先级按当前选中对象、距离和稳定键排序。任务结束时只保留与结论有关的问题。

| 触发 | 只问这一句 | “找依据”的落点 | 抑制条件 |
|---|---|---|---|
| 第一次工具请求 | 模型说要读，已经读到了吗？ | 本次请求块和执行状态 | 工具块不完整 |
| 第一次完整回填 | 哪个字段证明是这次读取？ | 真实消费块的执行或请求引用 | 关联歧义时改问“缺哪段记录” |
| 交接与装配同时可查 | 知道怎么改就有权改吗？ | 接收者的有效授权差集 | 无完整装配快照时不提示实验 |
| 实际发生卸载 | 模型还能看到原来的全部内容吗？ | 摘录与原文引用 | 仅统计水位，未发生卸载 |
| 前缀断层 | 为什么后面相同也不能继续累计？ | 首个不相同块和厂商用量 | 首轮或前轮缺失 |
| 写前比较 | 权限通过后为什么还要比版本？ | 实际比较操作数 | 路径不适用或未执行 |
| 有写入无测试 | 能证明功能已经正确吗？ | 写回执与验证缺口 | 已有对应有效行为测试时换实际结论 |

一次动作最多一个提示，默认只占一行或右侧一小段。“找依据”定位证据，不直接替用户完成解释。“跳过”按运行、尝试、提示键在页面会话内去重，允许主动重开。高速流不连发，固定阅读不注入别的步骤的问题。普通任务无内置题面。独立迁移练习第一次关闭所有定向提示、推荐高亮和标准答案，允许自主打开原文及核对事实。不得上传答题、查找词或学习进度。

### 6.2 实验状态机

```mermaid
stateDiagram-v2
  [*] --> Inspect
  Inspect --> Predict: 选择改变一项且条件完整
  Inspect --> Unavailable: 规则不符或缺证
  Predict --> Chosen: 单选或不确定
  Chosen --> Computing: 核对预测
  Predict --> Computing: 跳过预测
  Computing --> Compare: 基线一致且版本有效
  Computing --> Unavailable: 条件失效或基线漂移
  Compare --> Predict: 重新预测
  Compare --> Inspect: 恢复并返回来源
  Unavailable --> Inspect: 看已知事实
  Predict --> Inspect: 退出
```

各状态都允许安全退出。更改条件、退出、切运行使旧请求失效，等待中禁止重复提交。选择答案不请求后台，点击核对或跳过才发只读推演。前端保留预测，不发送用户答案。正式结果由后端实际规则返回，按返回原因与本次预测作解释。若基线复算失败、快照改变、规则不匹配或服务不可用，清空假设结果，只显示不可用原因。失权优先清空内容。

| 实验 | 本次只改什么 | 可选预测与反馈 | 不能由此推出 |
|---|---|---|---|
| E01 | 实际写前版本从匹配变成不同 | 仍能写、冲突停止、不确定。反馈指出哪两个值决定本关 | 后续工具是否执行、模型会否重读、假设写回执 |
| E02 | 当前装配所用写入授权 | 只失去写工具、信息也丢失、其他能力也受影响或装配被拒、不确定。以实际规则为准 | 模型具体会怎么回答、真实权限改变 |

选项要覆盖本次允许的结果空间。若规则可返回多种裁剪或装配拒绝，不能把题目写成只有两种可能。题面不提前显示假设结果。结果列出未变输入、变化条件、决定性规则、停止位置及不可推断项。答错只定位误解处，不罚分。Figma 演示点选后直接核对，浏览器实现选择后单独核对。正式产品采用后者。示例只覆盖固定输入，不是生产判定函数。

## 7. 交互与技术概要的接缝

本节补充 HLD §3、§7、§8、§10。沿用既有动作详情、关系、比较和实验查询能力。**研发前要补齐的契约**是实体引用与关系语义，不能让客户端从页面文案反推业务。

| 数据 | 最小内容 | 谁负责 | 失效行为 |
|---|---|---|---|
| ModuleOccurrence | occurrenceId、scope、actionId、moduleKey、role、reactionKey、inputRefs、decisionRefs、outputRefs、ruleVersion | 服务端只读投影 | 无 occurrence 仅给静态说明，禁止点亮本次参与 |
| FlowEdge | 起止 occurrence、关系枚举、basisRefs、可见性、缺口、顺序依据 | 服务端解析、客户端布局 | 缺终点只给断点。旁路不能变成主处理步骤 |
| FieldAnchor | recordId、revision、blockId、方向、源路径、重复键序号、获准范围、语义键 | 服务端提供结构，浏览器做词法定位 | 解析失败保留文本位置，来源不明禁追踪 |
| ChangeItem | 左右锚点、变化类型、依据、比较范围、覆盖状态、是否决定性 | 服务端判断，前端做筛选 | 不完整标未知，过滤不抹去缺口 |
| TeachingOpportunity | 适用模板、问题键、优先级、目标引用、实验资格与不可用原因 | 权威事实由后端给，前端按词典与会话策略显示 | 无目标不出题，不额外调用模型 |
| ReadingAnchor | 账号代次、运行、scope、动作、模块实例、证据、视图、来源与焦点 | 仅前端内存 | 恢复前重核权，不把原始内容放进路由 |
| ExperimentContext | sourceAnchor、actionRevision、ruleVersion、单一条件、requestGeneration | 浏览器绑定来源，后端只接受允许的条件与引用 | 返回版本或代次不符丢弃，不污染原记录 |

**示例**　以下是页面所需的一个关系片段，简写 ID 仅为演示。实际请求和回执归属仍按 HLD §5 校验。

```json
{
  "actionId": "model_02",
  "module": {
    "occurrenceId": "pack_02",
    "moduleKey": "messageAssembly",
    "inputRefs": ["execution_07_result"],
    "outputRefs": ["msg_239_block_0"]
  },
  "edge": {
    "from": "file_read_07",
    "to": "pack_02",
    "kind": "RESULT_INCLUDED",
    "basisRefs": ["exec_07", "msg_239_block_0"]
  },
  "focus": {
    "recordId": "input_02",
    "revision": 1,
    "blockId": "msg_239_block_0",
    "path": "/requestMessages/239/blocks/0/tool_call_id",
    "semanticKey": "providerToolCallId"
  }
}
```

**请求时序**　选择模块只读取当前已核权的轻量详情。打开字段才取正文窗口。所有数据响应携带身份和版本，查询代次只接受当前请求。提交实验前重核权和版本，不能调用完整生产工具后回滚。真实审批仍在独立命令入口，按待办与版本重新核对。阅读、索引和推演保持 N02。遗漏关联、降级、权限变化都不能触发自动重跑。

### 7.1 开发前必须想清楚的极端情况

| 条件 | 可见行为与恢复 | 必须禁止 |
|---|---|---|
| 同名工具并行逆序完成 | 分开两条来源，各看请求块和执行身份 | 用返回时间配对 |
| 重试产生相同供应方 ID | 保留不同尝试，无法消歧时断开 | 把上一尝试的结果画给当前动作 |
| 一次结果多轮重复保留 | 标首次可证出现与后续保留，可选轮次 | 把每次重复记成新执行 |
| 上下文卸载了正文 | 画原文到摘录或引用的转换，区分模型与读者可见范围 | 把可取回等同于已发送 |
| 旧消息拍平、正文截断、块引用独立完整 | 只保留该引用能证明的部分，标题标节选 | 从残文推出没有另一条结果 |
| 阅读时产生两项审批 | 顶部列两条真实对象，打开后不覆盖阅读。A 的决定不改变 B 的状态 | 历史按钮直接执行、自动批准 |
| 等待推演时任务结束 | 更新现场状态，按证据和规则有效性决定是否继续展示 | 把假设结果标在真实终态 |
| 断线后收到乱序或历史请求迟到 | 用权威版本纠正局部内容，保留旧锚点，需最新确认的命令暂禁 | 按最后到达者覆盖当前选择 |
| 角色失权或切账号 | 停止流、终止正文加载、清空搜索与返回记录 | 返回键泄露旧正文、候选或计数 |
| 任务失败或模型只有文字 | 可看真实已知事实，给停止原因和缺证 | 补齐理想步骤或填入虚构答案 |

## 8. 设计验收与实施顺序

### 8.1 研发走查脚本

| 编号 | 操作 | 预期 | 对应验收 |
|---|---|---|---|
| I01 | 从第 2 轮输入点消息装配，再点读取网关 | 分别看到加入结果的依据和本次读取范围，绝不出现写前 CAS | A03、A04、A11 |
| I02 | 选择结果块引用，追到执行、原始请求，再逐级返回 | 失去焦点前后仍是同一尝试与字段，动作目录、检视和正文一致 | A04、A13 |
| I03 | 对照新旧输入，切只看变化，再打开完整 JSON | 共同前文可达，新增数量可核对，缺证不算删除 | A03、A04 |
| I04 | 选写前实测值后才主动进入实验，先答错再答对 | 原值不变，解释指出决定性操作数，退出回原判断 | A06、A10 |
| I05 | 从工具声明核对授权，撤去写权限；换规则不匹配的旧运行 | 交接仍在。生产按快照返回真实裁剪或拒绝，规则不匹配时停止推演 | A05、A07 |
| I06 | 点现场、断线、补发、处理两个分支的决定之一 | 不跳未来结果，历史位置可返回，未决分支不被释放 | A08、A09 |
| I07 | 压力样例折叠、搜“条目 1855-9”、切记录再返回，随后撤权 | 授权有效时恢复路径，撤权后页面和缓存均不可读 | A10、A13、A14 |
| I08 | 独立做活动记录题 | 不展示预置答案、推荐路线或定向教学卡，按原迁移标准评分 | A16 |
| I09 | 手机触控、键盘和 200% 缩放下做一次完整回查 | 任何关键作用都不依赖悬停、颜色或动画。窄屏关闭后归还焦点 | A14 |
| I10 | 对照写入回执、回读与测试，查看上游结论 | 无有效测试时显示未验证，审批不能替代写回执 | A12 |

**先实施 I01–I03，再实施 I04–I05。** 第一批从一次实际调用贯通模块实例、字段引用、对照和恢复。第二批接入规则版本与实验。I06–I10 在相应首发能力开放前必须完成。原有 A01–A16 仍是放行条件。遇到错误因果、失权回显、阅读引发写入、审批误操作、实验和事实混淆，停止开放对应功能并保留已核权的原记录阅读。

### 8.2 已验证与未验证

- **Figma**　原文件 05 页新增 17 个状态，三种尺寸、浅暗共 102 张。调整原读取、装配、写前、现场、返回与预测跳转。总计 319 个顶层画板，按目标引用遍历全部可达，4,532 条显式目标导航，另有返回上一页动作。六套规格各查 16 组关键引用。结构检查不能替代逐点手测。
- **独立 HTML**　合成运费任务支持选择模块、输入处理输出、只看变化、提示跳过、缺证示意、格式化与嵌套 JSON、已登记字段的检视、关联回查、预测反馈及返回。压力样例 2,400 条、14,441 行。Playwright 在 Chromium 验证了两类预测、答案分支、从参数和写前字段进入再返回、切换旧记录与折叠搜索。390、759、760、1024、1366、1440 宽抽查主阅读区域无横向溢出。独立原型使用可滚动的单列紧凑布局验证小屏路径；最终分界、检视片和双语要求以主规范为准。
- **尚未证明**　真实模型的调用绑定与覆盖率、任意分支拓扑、生产通用字段语义、流式重排与失权清理、后端同源推演、完整双语无障碍、性能和初学者迁移均需实施后实测。HTML 题目按固定合成输入演示，未实现真实运行命令、通用规则计算或生产级脱敏。Figma 仅节选记录，浏览器原型承担全文操作，均不得成为产品离线标本。

### 8.3 画板索引

| 状态 | 1440 浅 | 1440 暗 | 1366 浅 | 1366 暗 | 390 浅 | 390 暗 |
|---|---|---|---|---|---|---|
| Flow · 模型怎样拿到文件内容？ | [61:2523](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2523) | [61:3410](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3410) | [61:4297](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4297) | [61:5184](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5184) | [61:6071](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6071) | [61:6737](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6737) |
| Read · 谁允许读取这个文件？ | [61:2578](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2578) | [61:3465](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3465) | [61:4352](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4352) | [61:5239](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5239) | [61:6113](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6113) | [61:6779](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6779) |
| Pack · 这一轮究竟加了什么？ | [61:2633](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2633) | [61:3520](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3520) | [61:4407](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4407) | [61:5294](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5294) | [61:6155](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6155) | [61:6821](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6821) |
| Field · 这个字段指向哪次请求？ | [61:2688](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2688) | [61:3575](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3575) | [61:4462](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4462) | [61:5349](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5349) | [61:6197](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6197) | [61:6863](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6863) |
| Grants · 拿到信息就能写入吗？ | [61:2743](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2743) | [61:3630](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3630) | [61:4517](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4517) | [61:5404](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5404) | [61:6239](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6239) | [61:6905](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6905) |
| Write · 模型提出了什么修改？ | [61:2797](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2797) | [61:3684](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3684) | [61:4571](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4571) | [61:5458](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5458) | [61:6280](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6280) | [61:6946](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6946) |
| Check · 写入前，文件变了吗？ | [61:2851](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2851) | [61:3738](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3738) | [61:4625](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4625) | [61:5512](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5512) | [61:6321](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6321) | [61:6987](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6987) |
| Gap · 这里还能连到上一步吗？ | [61:2905](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2905) | [61:3792](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3792) | [61:4679](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4679) | [61:5566](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5566) | [61:6362](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6362) | [61:7028](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7028) |
| Live · 现场正在审查修改结果 | [61:2954](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-2954) | [61:3841](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3841) | [61:4728](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4728) | [61:5615](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5615) | [61:6398](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6398) | [61:7064](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7064) |
| Guess · 移除写权限，什么会改变？ | [61:3008](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3008) | [61:3895](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3895) | [61:4782](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4782) | [61:5669](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5669) | [61:6439](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6439) | [61:7105](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7105) |
| GuessYes · 预测吻合，依据在哪里？ | [61:3059](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3059) | [61:3946](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3946) | [61:4833](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4833) | [61:5720](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5720) | [61:6477](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6477) | [61:7143](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7143) |
| GuessNo · 有一处和预测不同 | [61:3109](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3109) | [61:3996](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3996) | [61:4883](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4883) | [61:5770](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5770) | [61:6514](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6514) | [61:7180](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7180) |
| GuessSkip · 对照假设与原始条件 | [61:3159](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3159) | [61:4046](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4046) | [61:4933](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4933) | [61:5820](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5820) | [61:6551](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6551) | [61:7217](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7217) |
| Cas · 版本变了，会在哪里停？ | [61:3209](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3209) | [61:4096](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4096) | [61:4983](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4983) | [61:5870](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5870) | [61:6588](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6588) | [61:7254](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7254) |
| CasYes · 预测吻合，依据在哪里？ | [61:3260](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3260) | [61:4147](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4147) | [61:5034](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5034) | [61:5921](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5921) | [61:6626](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6626) | [61:7292](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7292) |
| CasNo · 有一处和预测不同 | [61:3310](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3310) | [61:4197](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4197) | [61:5084](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5084) | [61:5971](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5971) | [61:6663](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6663) | [61:7329](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7329) |
| CasSkip · 对照假设与原始条件 | [61:3360](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-3360) | [61:4247](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-4247) | [61:5134](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-5134) | [61:6021](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6021) | [61:6700](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-6700) | [61:7366](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=61-7366) |
