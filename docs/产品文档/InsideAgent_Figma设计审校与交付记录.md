# InsideAgent · Figma 全站设计审校与交付记录（v2.3 终审三项全闭环定稿）

> **关联需求基线**：[InsideAgent 全透明工作台与 Harness 平台 PRD v1.2](./InsideAgent_全透明工作台与Harness平台_PRD.md)  
> **关联设计规范**：[InsideAgent 交互与视觉设计文档 v1.3](./InsideAgent_交互与视觉设计文档.md)  
> **在线 Figma 文件**：https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq  
> **审校结论**：全站 **4 大主题页 / 53 个语义变量 / 9 套文字样式 / 4 套液态玻璃特效 / 6 套原子组件库 / 26 张高保真桌面与窄屏业务画板** 已 100% 构建并完成三轮独立视觉审校闭环；全部 **28/28 张原尺寸交付图（2 张设计系统板 + 26 张业务画板）** 均已入仓 `images/figma/` 并逐张目视核验，全站 8 门（`01–08`）+ 独立 `H1` Hook 编号、示例运行跨屏指标、A/B 多变量诚实归因与全部交互边界 100% 统一，几何裁切数 `0`。

---

## 一、Figma 资产与仓内 28/28 原尺寸交付图总清单

### Page 01 · `01 · Design System & Core Primitives`（2 张系统板）

| 资产名称 | Figma 直达链接 | 仓内原尺寸交付图 | 覆盖核心决策 |
| :--- | :--- | :--- | :--- |
| 封面与蓝图总览 (`4:2`) | [node 4:2](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=4-2) | — | 全站 4 页蓝图索引 |
| Foundations 双主题色板 (`4:21`) | [node 4:21](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=4-21) | [p1_foundations.png](images/figma/p1_foundations.png) | Porcelain Light（21）× Obsidian Dark（21）× Geometry（11）= 53 变量全绑定 `var(--ia-*)` |
| 核心复用组件库 (`4:93`) | [node 4:93](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=4-93) | [p1_components_v2.png](images/figma/p1_components_v2.png) | `StatusPill` / `GateBadge`（对齐 `02 路径沙箱` / `H1 安全 Hook` / `06 动态审批` / `08 落盘校验`）/ `AgentChip` (`L1+L2 -41%`) / `DynamicIsland`（硬拦统一「查看拦截证据」与前后快照一致）/ `TactilePill` / `FloatingDock` |

### Page 02 · `02 · Core Flows — Home, Runs & Microscope`（11 屏 · 11/11 已入仓）

| 编号 | 画板名称 | 主题 | Figma 直达链接 | 仓内交付图 | 覆盖核心决策 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `H1` | 首页冷启动（未配 BYOK） | 瓷白浅 | [node 9:5](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=9-5) | [h1_cold.png](images/figma/h1_cold.png) | 零假跑选项 · 3 张 0-Key 真实录制标本与内核解剖卡 · 统一分源拦截口径 |
| `H2` | 原地 30 秒接入模型浮层 | 瓷白浅 | [node 9:90](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=9-90) | [h2_popover_v2.png](images/figma/h2_popover_v2.png) | 云端 BYOK / 本地 Ollama 双切换 · 拆分「手动测试连接」「仅保存连接」「保存并运行」三意图 · 无兜底 Key |
| `H3` | 首页热态 + 可写警示 + 微调展开 | 瓷白浅 | [node 9:205](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=9-205) | [h3_warm_drawer.png](images/figma/h3_warm_drawer.png) | 琥珀色 `可写（仅 3 文件）` 警示 + 3 列等高完整展开的高级微调抽屉（模板/双模型、写集白名单、8 门与预算护栏） |
| `H4` | 首页暗色深空态 | 深空暗 | [node 9:310](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=9-310) | [h4_dark_home.png](images/figma/h4_dark_home.png) | Obsidian Dark 双主题一致性验证 · 最近运行行同步诚实安全口径 |
| `R1` | 运行收件箱 (`/runs`) | 瓷白浅 | [node 10:121](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=10-121) | [r1_runs_inbox.png](images/figma/r1_runs_inbox.png) | Linear 无框列表 · 区分实时/待审/Hook 硬拦/只读标本/历史只读归档 |
| `R2` | 运行已交付画册 (`/runs/:runId`) | 瓷白浅 | [node 10:261](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=10-261) | [r2_delivery.png](images/figma/r2_delivery.png) | 结果先行首屏 · 与 `W1` 共享同一 `sort.js` (`sha256: a91f8c3d`) 18 行样例 + `L19–L84` 折叠标记 |
| `R3` | 空间透视舞台 + 右侧浮空检视片 | 深空暗 | [node 10:388](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=10-388) | [r3_dark_stage.png](images/figma/r3_dark_stage.png) | 节点微信号 `L1+L2 -41%` · 完整展示 `01–08` 八门与独立 `H1 ✓`（`8/8 · H1 ✓`）· 展开只读小分队 · 永不掉底右侧检视片 |
| `R4` | 运行中生命感 + Hook 硬拦截 | 瓷白浅 | [node 10:540](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=10-540) | [r4_hook_blocked.png](images/figma/r4_hook_blocked.png) | 灵动岛展开 Hook 短路拦截处置条 · `01–02 通过 ✓ / H1 Hook × / 03–08 跳过` 与 `M1` 逐门一致 · 主动作「查看拦截证据」 |
| `M1` | 原语 P1：8 门安检 + Hook 对照 | 瓷白浅 | [node 14:237](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=14-237) | [m1_p1.png](images/figma/m1_p1.png) | 44px 磁吸返回轨 · `01 / 02 / H1 / 03 / 04 / 05 / 06–07 / 08` 完整瀑布流 · 分源证据与缺省「未记录」 |
| `M2` | 原语 P2 & P3：压缩与缓存双账单 | 深空暗 | [node 14:410](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=14-410) | [m2_v2.png](images/figma/m2_v2.png) | L0–L3 分级减负与只读文件柜 · KV Prefix 对齐光带 · 厂商实报 vs 本地估算诚实双账单 |
| `M3` | 原语 P4 & P5：记忆权限与子分队 | 瓷白浅 | [node 14:525](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=14-525) | [m3_p4p5.png](images/figma/m3_p4p5.png) | P4-A 冻结记忆 + P4-B Hybrid RAG RRF + P4-C 4 层中性灰最小权限漏斗 · P5 JIT Skill & 子分队双账本 |

### Page 03 · `03 · Workspaces, Create, Lab & System`（7 屏 · 7/7 已入仓）

| 编号 | 画板名称 | 主题 | Figma 直达链接 | 仓内交付图 | 覆盖核心决策 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `W1` | 工作区变更中心 (`/workspaces`) | 瓷白浅 | [node 16:5](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=16-5) | [w1_v2.png](images/figma/w1_v2.png) | 陈旧快照警示（`sha256: a91f8c3d`）· CM6 双栏 Diff 与 `R2` 100% 逐行一致且零横向溢出 · 仅本地 `git commit` |
| `C1` | Studio 满屏空间编排 (`/studio`) | 深空暗 | [node 16:111](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=16-111) | [c1_studio_dark.png](images/figma/c1_studio_dark.png) | 满屏点阵画布 · 显式连接锚点 · 画布底缘键盘无障碍连线胶囊 `(C)` · 右侧浮空配方片 |
| `C2` | Agent 工坊 (`/agents`) | 瓷白浅 | [node 16:212](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=16-212) | [c2_agent_foundry.png](images/figma/c2_agent_foundry.png) | 角色配方清单 + JIT Skills 挂载 + 最小权限漏斗实时预演 (`FunnelPreview` 18→11→6→4) |
| `L1` | 单 Agent 6 环节内核解剖 (`/architecture`) | 深空暗 | [node 17:91](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=17-91) | [l1_anatomy_loop.png](images/figma/l1_anatomy_loop.png) | 严格对齐 PRD 唯一 6 环节（`01 入场装配 → 02 记忆与检索 → 03 上下文减负 → 04 发送大模型 → 05 行动拦截 → 06 交付与演进`） |
| `L2` | 异常优先监控 + 诊断浮片 (`/monitoring`) | 瓷白浅 | [node 17:182](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=17-182) | [l2_anomaly_ops.png](images/figma/l2_anomaly_ops.png) | 异常运行置顶分诊 + 右侧 5 步根因诊断浮片（第 3 步统一执行前拦截 + 前后快照一致口径） |
| `L3` | A/B 评测中心四元归因 (`/evaluations`) | 瓷白浅 | [node 17:289](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=17-289) | [l3_ab_eval.png](images/figma/l3_ab_eval.png) | 6 轴评测摘要 · 通过率差标为 `+8.4 个百分点` · 双变化维度标「同时变化 · 贡献未分离」· 历史对照组 `eval_004` 标「未知 · 未记录」 |
| `S1` | 系统闭环、390×844 窄屏与 EN 校验板 | 瓷白浅 | [node 17:402](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=17-402) | [s1_system_mobile_en.png](images/figma/s1_system_mobile_en.png) | 纯 BYOK/Ollama 设置卡 · `⌘K` · 404 平静恢复 · 390px 底部抽屉与英文 5 标 · EN 模式零溢出校验 |

### Page 04 · `04 · Deep Flows, Human-in-the-Loop & Admin`（8 屏 · 8/8 已入仓）

| 编号 | 画板名称 | 主题 | Figma 直达链接 | 仓内交付图 | 覆盖核心决策与密度控制 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `H5` | 首页计划预览（V11 三防线）& 整理想法 | 瓷白浅 | [node 21:6](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=21-6) | [h5_plan_organize.png](images/figma/h5_plan_organize.png) | V11 三防线收拢为 1 行翡翠徽标条 · 「整理想法」默认本地 0 外呼 + 显式选 BYOK 且点「重新整理」才外呼 |
| `R5` | 琥珀色人工介入（Gate 5.5 改参放行） | 瓷白浅 | [node 21:144](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=21-144) | [r5_amber_approval.png](images/figma/r5_amber_approval.png) | 进入改参态后顶岛仅保留「放弃修改」与「复验并放行 ✓」（移除原参数放行歧义）· 蓝底项已修订 · Diff/Supplement/Handover 折叠 |
| `R6` | 原语 P6：7 泳道时间轨 + What-If 分叉 | 深空暗 | [node 21:271](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=21-271) | [r6_p6_timeline.png](images/figma/r6_p6_timeline.png) | 灵动岛第 3 拨片「时间轨」与原语 P6 · 独立基线 `run_74c` 对照 `run_84f`（`+47.7pp`）· 分叉预检 |
| `M4` | 原语 P5：交接 5 格 + 思考链 + 教学微台 | 瓷白浅 | [node 21:406](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=21-406) | [m4_v2.png](images/figma/m4_v2.png) | 原语 P5 单片细线 5 格交接解剖 · 7 对象全链含 `sha:3b7e` / `mem_104@v3` · 教学微台运行钻入默认收起 |
| `W2` | 工作区资料（记忆 + RAG X 光）& Git 步进 | 瓷白浅 | [node 22:97](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=22-97) | [w2_materials_git.png](images/figma/w2_materials_git.png) | 明确区分本页手动点击触发 Embedding（边打字 0 扣费）与运行期独立显式授权（默认关）+ 3 段式隔离提交 |
| `S2` | 登录门禁 (`AuthGate`) & 双区通知收件箱 | 浅暗双景 | [node 22:215](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=22-215) | [s2_auth_notif.png](images/figma/s2_auth_notif.png) | 极简居中玻璃登录 + 铃铛严格分列「审批/补充」与「任务提醒」双区 · `run_79b` 同步执行前拦截与前后快照一致口径 |
| `A1` | 管理员专属：监控趋势分析大盘 | 瓷白浅 | [node 22:288](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=22-288) | [a1_admin_trends.png](images/figma/a1_admin_trends.png) | 4 块呼吸感瓷白趋势图（缺失日留白不伪造 0）+ BYOK/Ollama 延迟 + 8 门分布（`USER` 不可见） |
| `A2` | 管理员专属：系统运维设置 | 瓷白浅 | [node 22:392](https://www.figma.com/design/Rm8typSbnLyaWTIF0BnJBq?node-id=22-392) | [a2_v2.png](images/figma/a2_v2.png) | macOS 分段设置 · STDIO MCP 仅管理员可见 · Embedding 触发策略与 `W2` 双模式完全对齐 · Dock 齿轮高亮 |

---

## 二、全量视觉审校与多轮闭环修复记录（共 21 项）

### 第一轮：初版构建后自检与 B1–B4 阻断修复（1–12）
1. **原子组件压边裁切（Page 01 `IA / AgentChip`）**：固定高度导致底部微信号压边 → 改为自适应高度与充足上下内边距。
2. **语义变量错绑与激活圆点拉伸（Page 01 `IA / TactilePill` & `IA / FloatingDock`）**：对齐 53 语义变量并锁定 `38×38` 正圆。
3. **待审批组件文案语义失真（Page 01 `IA / DynamicIsland`）**：修正为真实 `src/auth.ts` 审批文案（“请求写入 src/auth.ts 等待确认 · 尚未执行落盘”）。
4. **原地 30 秒接入浮层底部按钮裁切与意图混淆（Page 02 `H2`）**：分段 Tab 改自适应高度并拆清「手动测试连接」「仅保存连接」「保存并运行」三意图。
5. **空间舞台交接胶囊轻碰节点与单行代码溢出（Page 02 `R3`）**：精调胶囊至曲线中点 `(550, 304)` 并收紧代码摘要。
6. **显微镜顶栏 6 标签溢出与原语编号统一（`M1`–`M4` & `S1`）**：建立全站唯一 P1–P6 原语字典（P4 记忆与权限 / P5 拓扑交接 / P6 时间轨对照），将画板号 `M4` 与原语号 `P5` 彻底分离并同步英文短标 `P4 Mem/ACL`、`P5 Handoff`、`P6 Track`。
7. **Studio 写集胶囊与 Agent 提示词未折行（Page 03 `C1` / `C2`）**：开启自动折行并精简写集展示。
8. **跨页 Dock 图标描边对比度与激活态修正（Page 02–04）**：统一重写矢量描边并修正 `A2` 底部设置齿轮高亮。
9. **教学滑块与反例开关触感识别增强（Page 04 `M4`）**：增加白底描边圆钮与 macOS 胶囊开关，明确运行钻入默认收起规则。
10. **响应式断点与宽度表述统一（PRD & 设计文档 & `S1`）**：全站锁定 `<760px` 移动断点，补齐 `390px` 英文 5 标签底栏验证。
11. **路由守卫、7 对象链与竞态边界补齐（设计文档 §3.1/§4.3/§6/§7.2）**：补充 `RequireAdmin` 路由拦截与 `ADMIN→USER` 缓存清空、`artifactSha256`/`memoryId@v` 往返契约、`epoch` 失败验收例及边缘能力差量表。
12. **计划预览外呼触发边界明确（Page 04 `H5`）**：明示切换到 BYOK 连接本身不发请求，须点击「重新整理」或「生成计划」才发起外呼。

### 第二轮：全量 28 图跨屏一致性终审修复（13–18）
13. **同一 Hook 拦截安全结论与逐门顺序全站 100% 统一（Page 01 `4:93`、`H1`–`H4`、`R1`、`R4`、`M1`、`L2`、`S2`）**：以同一示例 `run_79b / call_482` 贯通全部 10 处界面——逐门顺序统一为 `01–02 通过 ✓ → H1 Hook 执行前短路拦截 × → 03–08 短路跳过/未执行`（`M1` 完整列明 `06–07 人工审批与原子写盘`）；彻底清除全 Figma 残余的「0 字节改动 / 磁盘零改动 / 零污染」表述，统一为分源事实「执行前拦截 · 拦截前后快照一致」；组件库与 `R4` 硬拦截主动作统一为「查看拦截证据」。
14. **`H3` 高级微调抽屉完整展开并刷新交付图（Page 02 `H3` · `h3_warm_drawer.png`）**：修复历史导出图滞后裁切问题，扩展 3 列等高参数卡片（协作模板与双模型连接、写集隔离与可写范围、安全门与预算护栏），与下方「最近运行」边界清晰留白、零裁切。
15. **`L1` 6 环节解剖顺序与 PRD 母本 100% 对齐（Page 03 `L1` · PRD §4.1/§6.5 · 设计文档 §4.6）**：锁定全站唯一执行时序 `01 入场装配 → 02 记忆与检索 → 03 上下文减负 → 04 发送大模型 → 05 行动拦截 → 06 交付与演进`，逐环写明人话名称、核心器官与点击后对应的显微镜原语落点。
16. **`R2` 与 `W1` 同一产物 `sort.js` (`sha256: a91f8c3d`) 100% 逐行一致与零溢出（Page 02 `R2` & Page 03 `W1`）**：统一采用同一 18 行正确录制样例（清晰写出 `if (swapped === false) break;` 与 `L19–L84 已折叠` 省略标记，同步 `W1` 顶部陈旧快照警示摘要为 `a91f8c3d`），并重分配 `W1` 左右 Diff 栏宽（`280px / 626px`），彻底消除横向溢出。
17. **`R5` 改参态消除双批准歧义并刷新交付图（Page 04 `R5` · `r5_amber_approval.png`）**：进入右侧改参态后顶部灵动岛移除「批准原参数放行」，仅保留中性「放弃修改」与主按钮「复验并放行 ✓」，并刷新右侧「蓝底项已修订」最新截图入仓。
18. **`W2` 与 `A2` Embedding 触发计费边界统一 + 补齐最后 5 张业务屏交付图（28/28 全覆盖）**：在 `W2`、`A2`、PRD 与设计文档同步区分「`W2` 手动点击触发（边打字 0 扣费）」与「任务运行期仅显式开启检索授权时按需调用（默认关闭）」；补齐 `H4`、`R1`、`C2`、`L2`、`L3` 全部 5 张原尺寸 PNG 入仓并修正 `L3` 轻微小笔误（`历史对照组 (eval_004)`）。

### 第三轮：终审三项跨屏数据、门号与因果归因精修（19–21）
19. **全站统一 8 门（`01–08`）+ 独立 `H1` Hook 编号与分母口径（Page 01 `4:93`、`R3`、`M1`、设计文档 §4.3）**：锁定 `01 角色 / 02 路径沙箱 / [独立] H1 安全 Hook / 03 写集契约 / 04 写入限额 / 05 CAS 防重 / 06 动态审批 / 07 原子落盘 / 08 落盘校验`；组件库 `IA / GateBadge` 修正为 `02 路径沙箱`、`H1 安全 Hook`、`06 动态审批`、`08 落盘校验`；`R3` 右侧检视片补全 `07 落盘 ✓` 与 `08 校验 ✓`，将 `H1` 独立计列为 `8/8 · H1 ✓` 并注明 `H1 安全 Hook (pre_tool_call) 已通过`；`M1` 标题同步为「8 道安检门 + H1 Hook 执行瀑布流」。
20. **跨屏示例运行指标与分级压缩口径 100% 对齐（Page 01 `4:93`、`H1`–`H4`、`R2`、`R3`、`R6`、`M2`、`M4`、`L2`、`A1`、`S1`）**：在 `M2` 明确区分 `L1 阶段 -28%（20,460 tok）` 与 `L1+L2 累计 -41.0%（16,756 tok）`，全站所有引用 `-41%` 处统一标明 `L1+L2` 累计口径（`R3` 缓存同步 `88.7%`）；将 `R6` 双跑对照中的优化前基线独立编号为 `run_74c`（`6.2s / 41.0% / $0.0089`，缓存差 `+47.7pp`），彻底消除与 `L2` 中 `run_81d`（提取公共玻璃样式变量：`3.9s / 91.2%`）的 ID 冲突。
21. **`L3` 区分观察差异（百分点）与因果归因（Page 03 `L3` · 设计文档 §4.6）**：批次 `eval_018` 顶部改为「A 组通过率 91.7%（+8.4 个百分点）」，由于「提示词与技能（JIT）」与「上下文与记忆（L1+L2 压缩冻结）」同时变化，两条维度统一以同款蓝色中性标签标为「同时变化 · 贡献未分离」，撤除证据不足的「主因贡献 (+8.4%)」标签。

---

## 三、工程衔接就绪结论

- **视觉与文档 100% 覆盖**：PRD v1.2 的 11 条路由、6 种透明原语（P1–P6）、6 环节解剖顺序、全生命周期人工介入、工作区深度资料、登录门禁、双区通知、管理员运维、390px 窄屏与 EN 双语防溢出均已形成 **28/28 仓内原尺寸 PNG + 在线 Figma 源 + 设计规范文档** 三位一体闭环。
- **独立复审零障碍**：全部 26 张业务屏与 2 张设计系统板均已本地入仓 `docs/产品文档/images/figma/`，独立审核 Agent 无需经浏览器打开 Figma 或过人机验证即可完成 100% 逐屏视觉与文档终审。
