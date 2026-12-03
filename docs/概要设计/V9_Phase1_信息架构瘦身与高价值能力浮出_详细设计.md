# V9 Phase 1 · 信息架构瘦身与高价值能力浮出 · 详细设计（v1.2 定稿）

> **文档类型**：阶段详细设计（Low-Level Design，已通过独立静态评审并收口全部 3 项最终建议，**正式放行 Phase 1 编码实施**）  
> **上位设计**：[V9 前端现代化体验重构与开源组件升级 · 总概要设计（v1.4 定稿）](V9_前端现代化体验重构与开源组件升级_概要设计.md) §2.1、§2.2、§3.3  
> **强制红线**：[frontend/DESIGN.md](../../frontend/DESIGN.md)（由 `src/test/frontendGuardrails.test.js` 自动强制校验）  
> **代码基线**：`master @ 029f944`（2026-12-02，Phase 0 工程护栏与五门禁已全绿入库）  
> **核心边界**：**零后端 Java 改动、零数据库迁移、零新增第三方 npm 依赖（`package.json` 零变更）**。  
> **修订记录**：
> - `v1.1`：闭环首轮评审 B1/B2、Major 1–5 与 3 处 Minor；
> - `v1.2（定稿）`：吸收复审全部 3 项收口——① `AuthGate` 未初始化时不挂载运行页，无需改动 `AuthGate.jsx`，诊断权限直接按 `user?.role === 'ADMIN'` 判定；② 同 `runId` 无深链参数（不含 `nodeId`/`node`/`glassbox`）的新导航清除瞬态视角时同步校验 Tab 合法性、不合法回退 `flow`；③ 普通用户原因横幅严格复用既有 `workspaceDelivered` 与过滤后 `blocking`，已交付时不将历史 `view.reason` 误报为当前故障。

---

## 一、阶段目标、设计边界与实码核验校正

### 1.1 阶段目标

在不引入 Phase 2/3 重型第三方库、不修改后端代码的前提下，用最小回归成本解决工作台最显著的四大“偏专业 / 让人烦躁”体验痛点：
1. **导航减负与屏效释放**：左侧平铺 10 项收拢为 3 组（工程内核组可折叠）+ 侧栏 `240px ↔ 64px` 一键收起；
2. **单页心智分层**：首页极速发起与高级调整界限清晰且**常显实时工作区读写与范围摘要**；运行详情页引入显式 **「简洁使用（L1）/ 过程透视（L2）/ 工程调试（L3）」** 三档视角切换（含 L1 顶部线性运行摘要条），同时移除常驻整行的 `RunTraceActions` 顶栏叠罗汉；
3. **高价值已有能力浮到水面**：顶栏铃铛展示全部 7 态需关注任务直达清单、失败/阻塞运行顶部按会话权限直出诊断/原因横幅、离线 HTML 报告三版（`FULL`/`SUMMARY`/`REDACTED`）上提至顶部「导出与分享 ▾」、流程图边上增加显性「交接对照」胶囊按钮、节点检查器浮出长文瘦身累计省 Token 徽标；
4. **精准补全沉睡/半接入能力与既有深链缺陷**。

### 1.2 实码核验校正（开工前排雷，全部以实码为唯一事实）

| 项目 | 早期口径 | 实码核验真相 | Phase 1 精确处理方案 |
|---|---|---|---|
| **`GET /api/monitoring/runs/{id}/diagnostics` 权限（B1）** | 误以为只要通过控制器 `ownership.requireRun` 即可由普通运行所有者调用 | [AuthenticationFilter.java](../../backend/src/main/java/dev/workbench/auth/AuthenticationFilter.java) 第 27–30、56、78 行在初始化后把整个 `/api/monitoring` 前缀限定为 `ADMIN`（管理员放行后控制器再查 `ownership.requireRun`）；未初始化时前端 `AuthGate` 停留在初始化页，不挂载运行页 | **零后端改动、无需改 `AuthGate.jsx`**。运行页内按 `canUseDiagnostics = auth?.user?.role === 'ADMIN'` 判定：仅管理员会话调用诊断接口与展示排查抽屉；普通用户绝不发诊断请求，顶部横幅改消费已授权的 `workspaceDelivered`、`view.reason` 与过滤后 `blocking[]` |
| **蓝图历史版本快照结构（B2）** | 误写为 `snapshot.budgets` 且要求强行重复请求 `studioApi.version` | [studio.ts](../../frontend/user-workbench/src/types/studio.ts) 第 58、91–123 行与 `BlueprintService.java` 第 143 行确认：`snapshot` 为 `StudioDraft`，整图字段是 `maxAttempts`，逐节点预算是 `nodes[].budget.maxModelCalls / maxToolCalls`（无 `snapshot.budgets`），且 `studioApi.versions(id)` 列表行已携带完整 `snapshot` | 严格按真实 `BlueprintVersionView` 展示整图 `maxAttempts`、逐节点 `budget`（显式标注 `null` 继承值）、节点与边；**优先直接展开列表已加载的 `version.snapshot`**，仅在列表行缺省快照或用户点击刷新时按需调 `studioApi.version` |
| **`modelConnectionsApi.presets()`** | 早期标为未接入 | [ModelConnectionPanel.jsx](../../frontend/user-workbench/src/features/settings/ModelConnectionPanel.jsx) 第 245 行已通过 `GET /api/model-connections` 同帧回传 `query.data?.presets` 联动 `ModelConnectionDialog` | **不重复发 `/presets` 请求**，保持既有厂商切换自动填充 `defaultBaseUrl` 行为 |
| **`GET /api/eval-lab/hub/{packId}/samples`** | 早期标为下载前在线预览 | [BenchmarkHubPanel.jsx](../../frontend/user-workbench/src/features/evaluation/BenchmarkHubPanel.jsx) 第 68、401 行已接入 `evalLabApi.previewPack`，但仅对 `pack.previewOnly` 露出按钮；且后端仅读已下载/导入的本地样题文件 | 放开至**所有已下载或导入（`sampleCount > 0`）的公开题库**显示「预览样题」按钮；`sampleCount === 0` 时按钮置灰并提示「下载或导入本地样题后可预览」，保留既有忙态与文件失效报错 |
| **既有深链 Bug：`?glassbox=react`** | 假设 6 分区全通 | [NodeInspector.jsx](../../frontend/user-workbench/src/features/runs/NodeInspector.jsx) 第 156 行 `allowed` 漏了 `'react'`，导致 `?glassbox=react` 回退 `'result'` | 补齐 `allowed` 为全部 6 分区并加单测 |

### 1.3 Phase 1 严格工程红线

1. **新增独立文件一律 `.ts` / `.tsx` 函数组件**，通过 `npm run lint`（TS/TSX）与 `npm run typecheck`；
2. **零新增硬编码 `#xxxxxx` 色值**：所有新建文件与改动行严禁出现十六进制色值，一律走 MUI 主题语义色（`background.paper`、`background.default`、`text.primary`、`text.secondary`、`divider`、`primary.main`、`action.hover` 等）或既有 `googleTokens.*`，确保 Phase 0 `frontendGuardrails.test.js` 全绿；
3. **零 `dangerouslySetInnerHTML`、零外网 CDN、中英 i18n 严格 1:1**；
4. **不新增任何 npm 依赖**（`package.json` 零变更，不提前装 Phase 2/3 库）。

---

## 二、模块 1：左侧导航 3 分组收拢与可折叠迷你模式

### 2.1 改动文件清单

| 文件路径 | 类型 | 职责 |
|---|---|---|
| `src/layout/navPreferences.ts` | **新增** | 管理 `sidebarCollapsed` 与 `advancedGroupOpen` 的安全 `localStorage` 读写与异常值回退 |
| [src/layout/Sidebar.jsx](../../frontend/user-workbench/src/layout/Sidebar.jsx) | 修改 | 将平铺 8+2 菜单重组为 3 组 + 底部区，支持 `collapsed` 迷你模式（`64px`）与「内核与实验室」分组折叠 |
| [src/layout/WorkbenchShell.jsx](../../frontend/user-workbench/src/layout/WorkbenchShell.jsx) | 修改 | 持有 `collapsed` 状态并切换桌面侧栏宽度（`md+`：`240px ↔ 64px`；移动抽屉保持 `260px` 展开） |

### 2.2 分组结构与持久化规则（零路由变更）

| 分组 | i18n 组标题 | 默认展开 | 包含路由项（保持既有 `path` 与 `match` 规则不变） |
|---|---|---|---|
| **日常使用** | `nav.group.daily` | 始终展开 | 开始任务（`/`）、运行与交付（`/runs`）、项目空间（`/workspaces`） |
| **自定义 AI** | `nav.group.customize` | 始终展开 | 助手与工具（`/agents`）、工作流画布（`/studio`） |
| **内核与实验室** | `nav.group.lab` | **可折叠（默认收起；命中 `/monitoring`、`/evaluations`、`/architecture` 时强制自动展开）** | 运行监控（`/monitoring`）、评测实验室（`/evaluations`）、系统架构与图鉴（`/architecture`） |
| **底部常驻** | 无 | 始终展示 | 设置（`/settings`）、帮助文档（`/docs`）、本地状态点、桌面端展开/收起按钮（`aria-expanded={!collapsed}`） |

- 存储键：`wb.ui.sidebarCollapsed`（`'1' | '0'`，默认 `'0'`）、`wb.ui.navLabOpen`（`'1' | '0'`，默认 `'0'`）；全部 `localStorage` 访问包 `try/catch` 安全回退。
- 迷你模式（`64px`）：顶栏仅 `AppLogo`；新建任务为 `40×40` 图标按钮 + `Tooltip`；三组以 `Divider` 分隔、全部图标可见且自带右侧 `Tooltip` 与 `aria-label`/`aria-current="page"`；移动抽屉不展示迷你切换。

---

## 三、模块 2：顶栏「需关注的任务」7 态直达清单

### 3.1 改动文件清单

| 文件路径 | 类型 | 职责 |
|---|---|---|
| `src/layout/attentionTasks.ts` | **新增** | 纯函数：按既有 7 态过滤未归档任务、拆分为「待人工处理（4 态）」与「异常需关注（3 态）」、按时间倒序截取前 8 条并输出安全跳转路径 |
| [src/layout/TopBar.jsx](../../frontend/user-workbench/src/layout/TopBar.jsx) | 修改 | **沿用既有单次查询键 `['tasks', 'attention-count']`**（不重复发请求），在下拉菜单内渲染分组直达清单 |

### 3.2 精确规则（100% 覆盖既有 7 态，文案诚实）

1. **7 态分组（排除已归档 `!row.archived`）**：
   - **待人工处理（4 态，`actionRequired`）**：`WAITING_TOOL_APPROVAL`、`PAUSED`、`BLOCKED`、`AWAITING_REVIEW`；
   - **异常需关注（3 态，`abnormal`）**：`FAILED`、`LIMITED`、`INTERRUPTED`。
2. **计数与上限诚实展示**：
   - 红点与总数固定取 `totalCount = actionRequired.length + abnormal.length`；
   - 下拉列表按 `updatedAt || createdAt` 降序最多展示 **8 条**（优先分配给「待人工处理」组，余量分配给「异常需关注」组）；当 `totalCount > 8` 时明确提示「当前展示前 8 项，共 {totalCount} 项需关注」；
   - 底部按钮如实命名为 **「查看运行列表」** 跳转 `/runs`（与 [RunHistoryPage.jsx](../../frontend/user-workbench/src/features/runs/RunHistoryPage.jsx) 默认展示全部未归档运行的实际行为完全一致）。
3. **安全跳转**：单条存在有效 `row.runId` 跳 `/runs/${row.runId}`，缺失 `runId` 优雅回退 `/runs`，绝不拼 `/runs/undefined`。

---

## 四、模块 3：首页极速发起与高级调整分层（从真实提交值推导授权摘要）

### 4.1 改动文件清单

| 文件路径 | 类型 | 职责 |
|---|---|---|
| `src/features/tasks/composerSummary.ts` | **新增** | 纯函数：`summarizeWorkspaceScope(draft, workspace)`（**严格基于实际提交值 `Boolean(draft.workspaceId && draft.writeEnabled)` 与 `scopePayload(draft)` 推导**）与 `countCustomizedAdvancedFields(draft)` |
| [src/features/tasks/HomePage.jsx](../../frontend/user-workbench/src/features/tasks/HomePage.jsx) | 修改 | 刷新首页主/副标题与定位文案（双语 1:1），优化视觉层次 |
| [src/features/tasks/TaskComposer.jsx](../../frontend/user-workbench/src/features/tasks/TaskComposer.jsx) | 修改 | 受控管理 `advancedOpen`；提交遇目录/文件授权不完整时自动聚焦对应输入；传入常显摘要与已调整计数 |
| [src/features/tasks/WorkspaceAuthorizationBar.jsx](../../frontend/user-workbench/src/features/tasks/WorkspaceAuthorizationBar.jsx) | 修改 | 保持原有控件与 `TaskComposer.test.jsx` 全部可访问名兼容；顶部增加由 `summarizeWorkspaceScope` 驱动的**常显有效边界摘要条** |
| [src/features/tasks/AdvancedRunConfig.jsx](../../frontend/user-workbench/src/features/tasks/AdvancedRunConfig.jsx) | 修改 | 支持受控 `expanded` / `onExpandedChange`（默认 `false`），标题旁展示「已调整 N 项」计数徽标（`N > 0` 显示） |

### 4.2 授权摘要单一事实源与防漏规则（Major 3 闭环）

1. **禁止按 `entryKind` 写死固定文案**：`summarizeWorkspaceScope(draft, workspace)` 必须直接复用：
   - 有效写权限：`effectiveWrite = Boolean(draft.workspaceId && draft.writeEnabled)`（与 `TaskComposer.jsx:238` 提交载荷一致，无论用户是从 `CODE` 默认可写手动关掉，还是在 `GENERAL`/`TEST` 手动打开，摘要实时同步）；
   - 有效范围：直接调用导出的 `scopePayload(draft)`（与 `TaskComposer.jsx:90` 提交归一化逻辑同源），清晰呈现：
     - `WORKSPACE` → 「整个工作区」；
     - `DIRECTORY` → 有效目录数 + 排除项数（如「2 个指定目录，排除 1 项」；若目录为空标「待填写授权目录」）；
     - `FILES` → 有效文件数（如「3 个指定文件」；若为空标「待选择授权文件」）。
2. **折叠不丢状态与提交校验聚焦**：`draft` 唯一存于 `TaskComposer` 顶层 reducer，折叠/展开绝不改变提交体；选 `DIRECTORY`/`FILES` 未填路径提交失败时，自动聚焦对应输入（`directoriesRef` / `fileScopesRef`）并标红提示。

---

## 五、模块 4：运行详情页三档视角、L1 摘要、顶栏瘦身、分权横幅与显性交接

### 5.1 改动文件清单

| 文件路径 | 类型 | 职责 |
|---|---|---|
| `src/features/runs/runViewMode.ts` | **新增** | 三档视角（`simple` / `inspect` / `debug`）常量、可见 Tab 集合、升/降档合法 Tab 解析、本地记忆读写、深链一次性切档纯函数、以及**双入口统一断点判定函数 `resolveBreakpointPolicy`** |
| `src/features/runs/RunSimpleSummaryBar.tsx` | **新增** | L1（`simple`）首屏轻量线性运行摘要条（无需读 DAG 图即可看懂步骤进度、当前活跃行动、待处理状态与直达交付） |
| `src/features/runs/RunShareMenu.tsx` | **新增** | 「导出与分享 ▾」下拉菜单 + 沉淀评测用例预览弹窗（完整承接原 `RunTraceActions.jsx` 的预览→确认→写库与失败报错语义，并置顶三版离线 HTML 报告） |
| `src/features/runs/RunDiagnosticsBanner.tsx` | **新增** | 失败/阻塞运行顶部原因/诊断横幅（**严格按会话权限分流**：有权会话调诊断 API，普通用户仅消费 `view.reason` / `blocking`） |
| `src/features/runs/HandoffLabeledEdge.tsx` | **新增** | 基于 `@xyflow/react` `<BaseEdge>` + `<EdgeLabelRenderer>` 的依赖边，渲染可键盘激活的「交接」胶囊并与边线点击完全隔离 |
| [src/features/runs/RunDetailPage.jsx](../../frontend/user-workbench/src/features/runs/RunDetailPage.jsx) | 修改 | 接入完整三档视角状态机（含升/降档与跨运行重置）、撤掉常驻 `RunTraceActions`、挂载 `RunDiagnosticsBanner` 与 L1 `RunSimpleSummaryBar`、统一断点回调透传与抽屉焦点归还 |
| [src/features/runs/RunHeader.jsx](../../frontend/user-workbench/src/features/runs/RunHeader.jsx) | 修改 | 集成三档视角分段切换器、按视角过滤 Tab、提炼最多 1 个主行动按钮 + 溢出菜单、右侧嵌入 `RunShareMenu`、按权限隐藏诊断抽屉按钮 |
| [src/features/workflows/RunFlowGraph.jsx](../../frontend/user-workbench/src/features/workflows/RunFlowGraph.jsx) | 修改 | 依赖边注册 `HandoffLabeledEdge`（按 `showHandoffCapsule` 显隐胶囊，边线单击与反思回边原交互不变） |
| [src/features/runs/NodeInspector.jsx](../../frontend/user-workbench/src/features/runs/NodeInspector.jsx) | 修改 | ① 修复第 156 行 `allowed` 补齐 `'react'`；② 与 `NodeGlassboxDialog` 共用 `resolveBreakpointPolicy`；③ 展示累计省 Token 徽标 |
| [src/features/runs/NodeGlassboxDialog.jsx](../../frontend/user-workbench/src/features/runs/NodeGlassboxDialog.jsx) | 修改 | 接收经 `resolveBreakpointPolicy` 约束的断点状态与回调（低档位未设断点节点隐藏断点按钮，已有断点仅允许取消，杜绝从弹窗绕过档位新增断点） |
| [src/features/runs/RunTraceActions.jsx](../../frontend/user-workbench/src/features/runs/RunTraceActions.jsx) | **移除** | 全部能力与断言迁入 `RunShareMenu.tsx` 及 `RunShareMenu.test.tsx`，不留死代码与冗余顶栏 |

### 5.2 三档视角精确定义、L1 摘要与统一断点规则（Major 2 闭环）

> **用户偏好存储键**：`wb.ui.runViewMode`（合法值 `'simple' | 'inspect' | 'debug'`，默认 `'simple'`；非法值回退 `'simple'`）。

| 维度 | `simple`（L1 · 简洁使用） | `inspect`（L2 · 过程透视） | `debug`（L3 · 工程调试） |
|---|---|---|---|
| **主 Tab 可见集合** | `flow`、`output` | `flow`、`output`、`compare` | 全部 6 项：`flow`、`replay`、`timeline`、`compare`、`output`、`list` |
| **L1 线性运行摘要条** | **展示**（线性步骤进度 `X/Y` + 可点击步骤胶囊 + 当前活跃行动 + 待处理事项提醒 + 直达交付按钮） | 隐藏（画布为主） | 隐藏（画布为主） |
| **流程图与交接入口** | 保留精简 `RunFlowGraph`（兼容既有交互），隐藏右上边清单与边胶囊减噪 | **显示边中点「交接」胶囊 + 右上边清单** | **显示边中点「交接」胶囊 + 右上边清单** |
| **右侧检查器自动展开** | 默认收起，单击节点或步骤胶囊打开 | 运行中自动选中活跃节点并展开 | 运行中自动选中活跃节点并展开 |
| **双入口断点规则**（`NodeInspector` & `NodeGlassboxDialog` 共享） | **仅当 `hasBreakpoint === true` 时可见且只允许取消**；未设断点节点两处均隐藏、不可新增 | 同左（已有断点仅允许取消，不可新增） | 两处均始终可见，允许自由新增/取消 |

**统一断点纯函数契约（`resolveBreakpointPolicy(effectiveMode, hasBreakpoint)`）**：
- `debug` → `{ visible: true, canAdd: true, canRemove: true }`
- `simple` / `inspect` 且 `hasBreakpoint === true` → `{ visible: true, canAdd: false, canRemove: true }`（点击触发取消断点，绝不新增）
- `simple` / `inspect` 且 `hasBreakpoint === false` → `{ visible: false, canAdd: false, canRemove: false }`（`RunDetailPage` 不向检查器与弹窗传递可新增断点的回调）

### 5.3 三档视角状态机完整转换规则（升档、降档、跨运行重置，Major 1 闭环）

```text
effectiveMode = deepLinkOverrideMode ?? preferredMode
```

1. **手动切换档位（含降档安全收敛）**：
   - 用户点击分段切换器选择 `nextMode`：
     1. 写入 `preferredMode = nextMode` 并持久化至 `localStorage`；
     2. 立即清空 `deepLinkOverrideMode = null`；
     3. **降档 Tab 收敛**：检查当前 `tab` 是否属于 `visibleTabsForMode(nextMode)`；若仍合法则保留（如从 L3 `output` 降到 L1 保持 `output`），**若不再合法（如从 L3 `timeline`/`replay`/`list` 或 L2 `compare` 降到 L1）则立即同步切回 `'flow'`**，避免 MUI `<Tabs>` 出现非法 value 告警或空白面板。
2. **跨运行与无深链新导航重置（同步收敛 Tab）**：
   - `runId` 变化时，重置 `deepLinkOverrideMode = null`、`tab = 'flow'`、`consumedQueryRequest.current = ''` 及节点/边/抽屉选中态；
   - 同 `runId` 发生不含深链参数（不含 `nodeId`、`node`、`glassbox`，允许保留其他无关查询参数）的新导航（`location.key` 变化）时，清除旧 `deepLinkOverrideMode = null`，**同时复用同一个 `ensureValidTab(tab, preferredMode)` 判断，若当前 `tab` 不在 `preferredMode` 可见集内则同步回退 `'flow'`**。
3. **深链一次性消费与升档**：
   - 继续遵循既有 `RunDetailPage.jsx:181` 逻辑：**等待目标节点真实出现在 `view.nodes` 后**，才按 `requestKey = `${location.key}|${requestedNodeId}|${requestedGlassbox || ''}`` 消费一次；
   - 升档仅写内存态 `deepLinkOverrideMode`（`react/result/handoff` 或仅 `nodeId` → 至少 `'inspect'`；`llm/gateway/assembly` → `'debug'`；未知 `glassbox` 回退 `'result'` → 至少 `'inspect'`），**绝不覆盖 `localStorage` 中的 `preferredMode`**；
   - 同一 `location.key` 下后续 SSE 推送刷新 `view` 时 `consumedQueryRequest.current === requestKey` 直接跳过，**绝不重开已关闭的玻璃盒弹窗，也不夺回用户手动降档后的视角**。
4. **页内跨 Tab 快捷跳转**：
   - 当页内按钮（如「与上一轮对照」切 `'compare'` 或时间轴/回放按钮）调用 `handleTabChange(nextTab)` 且 `nextTab` 不在当前 `effectiveMode` 可见集合中时，自动将瞬态 `deepLinkOverrideMode` 提升至包含该 Tab 的最低档位（`'compare'` → `'inspect'`；`'timeline'|'replay'|'list'` → `'debug'`），同时不覆盖用户持久化偏好。

### 5.4 「导出与分享 ▾」菜单（`RunShareMenu.tsx`）与主行动按钮收敛

1. **「导出与分享 ▾」菜单分组（完整保留原写确认边界与角色权限）**：
   - **分组 1 · 离线 HTML 报告**：
     - `完整报告（本地留档）` → `reportUrl(runId)`（`FULL`）
     - `精简摘要报告` → `reportUrl(runId, 'SUMMARY')`
     - `脱敏分享版（对外推荐）` → `reportUrl(runId, 'REDACTED')`（明确醒目标注）
   - **分组 2 · 工程导出与评测**：
     - `导出 OpenTelemetry Trace`（`data-testid="export-otel"`，`window.open(traceExportUrl(runId, 'otel'), '_blank', 'noopener')`）
     - `导出 Glass-Box Trace`（`data-testid="export-glassbox"`，`window.open(traceExportUrl(runId, 'glassbox'), '_blank', 'noopener')`）
     - `沉淀为评测用例`（`data-testid="distill-eval-case"`，打开脱敏预览弹窗 → 用户点 `data-testid="distill-eval-confirm"` 后才调 `exportEvalCase` 写库 → 失败如实显示错误，绝不假装成功）
     - **仅当 `user?.role === 'ADMIN'` 时渲染**：`查看本任务监控`（`data-testid="open-task-monitoring"`，**缺 `taskId` 时保持禁用并带 tooltip**，点击跳 `/monitoring?taskId=...`）
2. **主行动按钮收敛**：从 `view.availableActions`（剔除 `SUBMIT_SUPPLEMENT`）中按优先级 `APPROVE_PLAN > RETURN_HANDOVER > RESUME > PAUSE > TAKE_OVER > RECOVER` 提炼最多 1 个 `enabled === true` 的主行动按钮直出，其余动作（含 `CANCEL` 及不可用项的 `disabledReason`）收入「更多操作 ▾」溢出菜单。

### 5.5 顶部原因与故障诊断横幅（`RunDiagnosticsBanner.tsx`，B1 闭环）

严格对齐 [AuthenticationFilter.java](../../backend/src/main/java/dev/workbench/auth/AuthenticationFilter.java) 与 [AuthGate.jsx](../../frontend/user-workbench/src/features/auth/AuthGate.jsx) 真实鉴权链路（未初始化时前端停留在初始化页不挂载运行页；初始化后 `/api/monitoring/**` 仅 `ADMIN` 可访问，通过后再由 `MonitoringDashboardController` 校验 `ownership.requireRun(runId)`）：

1. **权限判定**：
   ```ts
   const canUseMonitoringDiagnostics = auth?.user?.role === 'ADMIN';
   ```
   - 同时将 `RunHeader` 上的「快速排查」抽屉入口 `diagnoseVisible` 收敛为 `canUseMonitoringDiagnostics && isAbnormalOrBlocked`，防止普通用户点开必吃 403 的抽屉。
2. **分流展示规则（复用 `RunDetailPage` 既有 `workspaceDelivered` 与已过滤的 `blocking`，绝不同页自相矛盾）**：
   - **当 `workspaceDelivered === true` 时**：沿用 [RunDetailPage.jsx](../../frontend/user-workbench/src/features/runs/RunDetailPage.jsx) 第 351–357、536–548 行的既有“已交付”语义（过滤冗余 `RUN_BLOCKED`、将历史 `view.reason` 替换为交付说明，**绝不把已交付运行的历史 `view.reason` 当成当前故障告警突出展示**）；
   - **仅当未交付且处于异常/阻塞态（`['FAILED', 'BLOCKED', 'LIMITED', 'INTERRUPTED'].includes(view.runStatus) || blocking.length > 0`）时**：
     - **分支 A · 管理员会话（`canUseMonitoringDiagnostics === true`）**：
       - 启用 `useRunDiagnostics(runId, true)`；
       - 成功拿到 `data.primaryIssue` 时：按 `data.healthLevel`（`CRITICAL`/`WARNING`）展示一句话核心定位 + 首个 `ISSUE_FOUND`（其次 `CHECK_RECOMMENDED`）步骤的 `actionLabel` 直达按钮（`targetRoute`）+ 「展开 5 步排查」按钮打开 `RunDiagnosticsDrawer`；
       - 若后端归属检查失败（403/404）或网络异常：不报未捕获错误，**优雅降级至分支 B 展示已授权的 `view.reason` / 过滤后 `blocking`**。
     - **分支 B · 普通用户会话（`canUseMonitoringDiagnostics === false`）**：
       - **严禁发送 `/api/monitoring/runs/{runId}/diagnostics` 请求**；
       - 直接基于已获授权的 `view.reason` 与过滤后 `blocking[]` 渲染顶部紧凑原因横幅（展示 `view.reason` 或首条阻塞原因，若 `blocking[0].nodeId` 存在则提供「定位阻塞步骤」按钮选中该节点）；
       - 若 `view.reason` 与过滤后 `blocking` 均为空，**不渲染横幅，绝不无依据伪造诊断结论**。

### 5.6 流程图显性交接胶囊（`HandoffLabeledEdge.tsx`）与节点省 Token 徽标

1. **显性交接胶囊与焦点闭环（Major 5 闭环）**：
   - 依赖边使用 `type: 'handoff'`（`HandoffLabeledEdge`），反思回边维持 `type: 'default'` 不变；
   - `showHandoffCapsule` 为 `true`（L2/L3）时在 `(labelX, labelY)` 渲染 `<button>` 胶囊（`data-testid="edge-handoff-capsule-${from}:${to}"`），支持鼠标点击与键盘 `Enter`/`Space` 激活，激活时 `event.stopPropagation()` 只触发一次 `onOpenHandoff(edge)`，**绝不触发外层依赖边的 `onSelectEdge`**；
   - 依赖边线单击仍定位下游节点、双击仍打开交接抽屉、反思回边仍进反思详情；
   - **抽屉关闭焦点归还**：打开 `HandoffEdgeDrawer` 时记录触发按钮引用；抽屉关闭后若原按钮仍在 DOM 中（`isConnected`）则 `focus()` 归还；若因用户切档（如切到 L1 隐藏了胶囊）导致原按钮已卸载，则回退聚焦到画布稳定容器（`canvasFocusRef`），绝不丢失键盘焦点。
2. **节点省 Token 徽标（`NodeInspector.jsx`）**：
   - 遍历 `models` 累加 `Number(call?.payload?.context?.savedTokens) || 0`，并取单次最大 `Number(call?.payload?.context?.savedPercent) || 0`；
   - 仅当累计 `totalSavedTokens > 0` 时展示徽标，文案明确表述为 **「长文瘦身 · 各次调用累计节省 {tokens} Token（单次最高 {percent}%）」**（点击直达 `openGlassbox('llm')`），避免被误读成节点整体压缩率；无压缩记录时不显示。

---

## 六、模块 5：高价值沉睡/半接入能力精准补全（3 项）

### 6.1 任务入口路由决策回看（`GET /api/tasks/{taskId}/entry-route`）

- **API 封装**（[src/api/tasks.js](../../frontend/user-workbench/src/api/tasks.js)）：
  ```js
  entryRoute: async taskId => {
    const raw = await get(`/tasks/${encodeURIComponent(taskId)}/entry-route`);
    // 后端 EntryRouteService.find 对早期无记录任务返回 null，client.js 对 200 空体解析为 {}；
    // 非 2xx HTTP 错误已由 client.js 抛出 ApiError，此处只归一化 200 空对象。
    if (!raw || typeof raw !== 'object' || !raw.TASK_ID) return null;
    return raw;
  }
  ```
- **新增组件**：`src/features/runs/TaskEntryRouteCard.tsx`（挂载在 [RunOutputsPanel.jsx](../../frontend/user-workbench/src/features/runs/RunOutputsPanel.jsx) 右栏底部，默认折叠，用户点击展开时才触发 `useQuery` 按需拉取）；
- 展示 `REQUESTED_KIND` → `ROUTED_KIND`、`TEMPLATE_ID`（及 `TEMPLATE_VERSION`）、`RULE_CODE`、`CREATED_AT`，用 `parseJson(raw.EXPLANATION_JSON, null)` 安全解析 `reasons[]`/`warnings[]`；返回 `null` 时显示「早期任务未记录路由决策」，403/404/请求失败显示错误 `Alert`。

### 6.2 蓝图历史版本完整只读快照预览（`VersionListDialog.tsx`，B2 闭环）

- **改动文件**：[src/features/studio/VersionListDialog.tsx](../../frontend/user-workbench/src/features/studio/VersionListDialog.tsx)（严格对齐 [studio.ts](../../frontend/user-workbench/src/types/studio.ts) 真实 `BlueprintVersionView` 与 `StudioDraft` 强类型）；
- **数据源策略（消除冗余请求）**：
  - 后端 `BlueprintService.versions(id)` 已使用与 `version(id, v)` 相同的 `versionView` 投影，列表每条 `BlueprintVersionView` 均已自带完整只读 `snapshot: StudioDraft`；
  - 点击版本行的「查看快照 / 收起快照」时，**优先直接展开已加载的 `version.snapshot`**（零额外请求、秒开）；仅当列表行缺省 `snapshot` 或用户主动点「重新拉取此版本」时才按需调用 `studioApi.version(blueprintId, version.version)`；
- **真实字段只读展示**：
  - **整图概览**：`requiredScope`、整图尝试上限 `snapshot.maxAttempts ?? version.maxAttempts`（为 `null` 时显式标注「继承系统默认」）、`graphSha256`；
  - **节点清单（`snapshot.nodes`）**：逐节点展示 `label`/`key`、`semanticRole`、`agentKind`、读写模式数量、断点标志，以及**逐节点预算 `node.budget?.maxModelCalls` / `node.budget?.maxToolCalls`**（为 `null` 或 `budget == null` 时显式标明「继承默认上限」，绝不误显为 0）；
  - **连线清单**：正常依赖边 `snapshot.edges`（`from → to` 及是否含 `handoffContract`）与反思回边 `snapshot.revisionEdges`（`reviewer → target · maxRevisions`）；
  - 纯只读查看，绝不修改 `StudioPage` 草稿状态；按需拉取报错时就地渲染 `Alert`。

### 6.3 公开题库样题预览放开至全部已下载/导入题库

- **改动文件**：[src/features/evaluation/BenchmarkHubPanel.jsx](../../frontend/user-workbench/src/features/evaluation/BenchmarkHubPanel.jsx) 第 401–419 行；
- 取消 `pack.previewOnly` 限制，对所有公开题库统一渲染「预览样题」按钮（可运行题库同时保留「开始评测」按钮）；`pack.sampleCount > 0` 可点开预览弹窗（保留既有 `busy === pack.packId` 忙态与本地样题文件失效错误提示），`pack.sampleCount === 0` 时按钮禁用并带 Tooltip **「下载或导入本地样题后可预览」**。

---

## 七、中英 i18n 文案与术语人话化约定

严格保持 `zh-CN.json` 与 `en-US.json` 键集合 1:1 对齐（由 Phase 0 `frontendGuardrails.test.js` 校验），新增命名空间涵盖：
- `nav.group.*`、`nav.collapseSidebar` / `nav.expandSidebar`
- `topbar.attention.*`（含 `showingTop` 与「查看运行列表」文案）
- `composer.scopeSummary.*`、`advanced.customizedCount`
- `run.viewMode.*`、`run.simpleSummary.*`、`run.share.*`、`run.diagnosticsBanner.*`、`run.entryRoute.*`
- `handoff.edgeCapsule`、`inspector.compactionSaved`（明确“各次调用累计节省、单次最高比例”）
- `studio.versions.viewSnapshot` / `hideSnapshot` / `snapshotNodes` / `snapshotEdges` / `budgetInherit`、`evalLab.hub.previewRequiresLocal`

---

## 八、受影响既有单测、行为验收矩阵与退出门禁

### 8.1 受影响既有单测清单（完整覆盖，无遗漏）

| 既有单测文件 | 受影响点 | 处理方案 |
|---|---|---|
| [RunTraceActions.test.jsx](../../frontend/user-workbench/src/features/runs/RunTraceActions.test.jsx) | 直接导入并测试退役的 `RunTraceActions`（含先预览→确认写库、写失败报错、管理员直达监控与缺 `taskId` 禁用） | **将全部行为断言迁移并扩展至 `RunShareMenu.test.tsx`**，随后移除退役的 `RunTraceActions.jsx` 与旧测试文件，确保新菜单 100% 守住写确认边界与权限边界 |
| [RunDetailPage.revisionEdge.test.jsx](../../frontend/user-workbench/src/features/runs/RunDetailPage.revisionEdge.test.jsx) | mock 了 `RunTraceActions` 与 `RunHeader`，测反思回边与跨 Tab 切换 | 移除 `RunTraceActions` mock；验证默认 L1 仍可看 `RunFlowGraph` 与反思回边、切 `timeline` 自动升档不告警 |
| [RunDetailPage.rounds.test.jsx](../../frontend/user-workbench/src/features/runs/RunDetailPage.rounds.test.jsx) | mock 了 `RunTraceActions` | 移除 `RunTraceActions` mock，保持多轮切换断言全绿 |
| [TaskComposer.test.jsx](../../frontend/user-workbench/src/features/tasks/TaskComposer.test.jsx) | 断言高级配置默认收起与工作区授权条 | 保持原有可访问名零破坏通过，就地增量扩展授权摘要与折叠载荷一致性用例 |
| [RunFlowGraph.test.jsx](../../frontend/user-workbench/src/features/workflows/RunFlowGraph.test.jsx) | 测 `edgeSelection` 与双击提示 | 保留既有断言，就地扩展交接胶囊、依赖边与反思回边交互隔离用例 |

### 8.2 重点行为验收矩阵（优先复用与扩展现有行为测试）

1. **真实权限与降级验收（B1）**：
   - 管理员会话（`role: 'ADMIN'`）打开异常/阻塞运行：正常发 `/api/monitoring/runs/{id}/diagnostics` 请求并展示真实 `primaryIssue` 与 `actionLabel`/`targetRoute`；归属失败（403/404）或报错时平滑降级展示 `view.reason` / 过滤后 `blocking`；
   - 普通用户会话（`role: 'USER'`）打开异常/阻塞运行：**断言不发起诊断请求**、无诊断抽屉按钮、顶部正常展示已授权的 `view.reason` / 过滤后 `blocking`（两者皆空时不伪造横幅）；**且补验「已交付（`workspaceDelivered: true`）但仍有历史 `view.reason`」时不把历史原因突出为当前故障**；
   - 未初始化会话（`initialized: false`）：停留在 `AuthGate` 初始化页，不挂载运行页且不发诊断请求；
   - `RunShareMenu.test.tsx`：验证三版报告清晰区分、沉淀评测先预览确认后才调 `exportEvalCase`、失败如实报错、**仅任务监控受 `isAdmin` 控制且缺 `taskId` 时禁用**。
2. **真实 DTO 验收（B2 + 补全接口）**：
   - `VersionListDialog.test.tsx`：按真实 `BlueprintVersionView`（`maxAttempts` + `nodes[].budget.{maxModelCalls,maxToolCalls}`，含 `null` 继承值）验证优先展开已加载 `version.snapshot` 展示节点/边/预算且不改草稿；按需刷新报错就地告警；
   - `TaskEntryRouteCard.test.tsx`：`tasksApi.entryRoute` 将 200 空体 `{}` 归一为 `null` 显示早期无记录提示，正常解析 `EXPLANATION_JSON`（含非法 JSON 容错），HTTP 错误走 `ApiError` 错误提示；
   - `BenchmarkHubPanel`：验证非 `previewOnly` 且 `sampleCount > 0` 题库可预览样题，`sampleCount === 0` 禁用并提示「下载或导入本地样题后可预览」。
3. **跨视角状态机、L1 摘要与双入口断点验收（Major 1 & 2）**：
   - 单条端到端连续场景覆盖：**L1 偏好 → 打开深链（等待节点出现、一次性升档定位 6 分区含修复后的 `react` 及未知值回退）→ 手动降档到 L1（验证原 `timeline`/`compare` 自动回退 `flow`）→ SSE 刷新（不重开弹窗、不夺回视角）→ 同 `runId` 无深链新导航（含无关参数仍清除瞬态覆写且同步收敛非法 Tab 至 `flow`）→ 跳到另一运行（清除旧覆写、恢复 L1 偏好且 `localStorage` 未被深链篡改）**；覆盖真实 `#/`、历史 `?node=`、`/workspaces?id=`、`/monitoring?taskId=`、`/architecture?mode=...` 及 `/workspace` 兼容跳转；
   - L1 顶部 `RunSimpleSummaryBar` 无需读图即可观察步骤进度、当前行动、待处理提示并跳转节点/交付；
   - 双入口断点：`NodeInspector` 与 `NodeGlassboxDialog` 在 L1/L2 下对未设断点节点均隐藏不可新增，对已有断点节点均可看到并取消。
4. **首页授权一致性与交接胶囊隔离验收（Major 3 & 5）**：
   - 首页逐项核对 **“CODE 默认可写后手关” / “其他入口默认只读后手开” / “目录含排除项后改选文件”** 与最终 `POST /api/tasks` 提交体 100% 一致，高级面板折叠前后载荷一致，漏填路径提交失败自动聚焦；
   - 流程图真实交互覆盖：胶囊鼠标/键盘激活仅开一次交接抽屉不触发 `onSelectEdge`、单击依赖线选中下游、双击依赖线原入口、反思回边进自己详情、抽屉关闭还焦原按钮（切档卸载时还焦稳定画布容器）；
   - 侧栏 3 分组折叠/自动展开/迷你 `64px` 持久化回退 + 顶栏 7 态计数一致、超 8 条诚实提示与缺 `runId` 兜底。

### 8.3 Phase 1 强制退出门禁

1. `frontend/user-workbench` 串行全绿通过五门禁：`npm run format:check`、`npm run lint`（覆盖全部 `.ts/.tsx`）、`npm run typecheck`、`npm test`（全部既有与新增行为单测全绿）、`npm run build`；
2. Phase 0 静态防退化守卫（`frontendGuardrails.test.js`）100% 绿灯：零 `dangerouslySetInnerHTML`、零 `rehype-raw`、零外网 CDN、中英 i18n 严格 1:1、**硬编码色值未新增 1 处（总计 ≤ 806）**；
3. `package.json` 与后端 `backend/` 零改动；同步更新 `docs/开发记录/开发记录.md`。
