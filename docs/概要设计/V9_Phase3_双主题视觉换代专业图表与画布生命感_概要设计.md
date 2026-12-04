# V9 Phase 3 · 双主题视觉换代、专业图表重构、画布生命感与全局待办收件箱 · 概要设计（v1.2 定稿）

> **文档类型**：阶段概要设计（Phase 3 High-Level Design，承接 [V9 前端总概要设计](V9_前端现代化体验重构与开源组件升级_概要设计.md) §3.5，统筹指导 **3A / 3B / 3C / 3D** 四个子阶段的逐阶段细化（LLD）与分批交付）  
> **适用范围**：
> - **3A / 3B / 3C**：仅限 `frontend/user-workbench`（**零后端改动、零数据库迁移**）；
> - **3D**（已确定纳入 Phase 3 统筹交付）：在 `backend` 新增 1 个只读聚合接口 `GET /api/inbox` 并升级前端顶栏通知清单（**零数据库迁表、零改动既有表结构与写接口**）。  
> **代码基线**：`master @ 07cccca`（已完成 Phase 0、Phase 1 与 Phase 2 全部 `2A → 2B → 2C → 2D` 封板；实测 88 测试文件 / 608 用例全绿、构建 8.97s、中英 i18n `2,431 : 2,431`、静态守卫 6 位硬编码色值 `765 处 / 73 文件`）  
> **修订记录**：
> - `v1.0`：基于 `master @ 07cccca` 全量前后端实码盘点，统筹起草 Phase 3 全部四子阶段（`3A → 3B → 3C → 3D`）架构、安全防线、防造假数据源边界、兼容契约与独立退出门禁；
> - `v1.1`：关闭首轮独立评审全部 2 项 Blocker、4 项 Major 与 2 项 Minor（B1 水位、B2 `CHECK_FAILED`、M1 运行时图元白名单与真浏览器观测、M2 安检原序/未记录/断线清 `gate`、M3 节点渲染隔离、M4 三源 `Instant` 排序与静态快照分页、Minor 1 浅底 `rgba` 守卫、Minor 2 `COMPLETED/REUSED` 策略）；
> - `v1.2（定稿）`：关闭二轮复审最后 2 处精准收口项（B1：移除 `freshView.lastEventSeq ?? 0` 缺值兜底，严格区分后端显式返回非负整数 `0` 与字段缺失/非法，并补充对应正反门禁用例；M1：统一 3B B1 安全断言口径，允许纯文本槽安全展示字面 URL/尖括号文本，强制校验富文本控制符转义、图元树无 `image`、资源加载位置零外域 URL 与 Tooltip `richText` 模式），经终审通过正式定稿封板，放行 Step 3A LLD。  
> **上位红线**：
> - [V9 前端现代化体验重构与开源组件升级 · 总概要设计（v1.4 定稿）](V9_前端现代化体验重构与开源组件升级_概要设计.md)
> - [V9 Phase 2 · 核心交互与开源专业组件换血 · 概要设计（v1.1 定稿）](V9_Phase2_核心交互与开源专业组件换血_概要设计.md)
> - [前端工程与视觉设计红线（DESIGN.md）](../../frontend/DESIGN.md)
> - [代码开发规范](../开发规范/代码开发规范.md)

---

## 一、定位、目标与严格边界

### 1.1 阶段目标

Phase 0 已立起静态防退化守卫与 TS/TSX Lint，Phase 1 已完成三层信息架构瘦身与高价值能力浮出，Phase 2 已用 CodeMirror 6、安全 Markdown/HAST、可拖拽分屏、`Ctrl+K` 命令面板、`sonner`、`LazyMotion` 与 TanStack Virtual 完成核心基础交互组件换血。**Phase 3 的核心目标是统筹完成视觉系统的现代桌面换代、专业图表统一替换、运行画布实时生命感升级与跨运行全局待办收件箱**：

1. **3A · 双主题设计系统与硬编码色彻底清零**：基于 `@mui/material@9.5.0` 原生 CSS Variables + `colorSchemes` 落地 **Light / Dark / System（跟随 Windows）** 三态主题，收紧全局大胶囊几何气质与等宽数字规范，全链路同步 CodeMirror 6 / Markdown 高亮 / Sonner / React Flow / V8 架构图谱主题，彻底清零 `src/theme/**` 之外全部硬编码色（含 765 处 6 位 `#xxxxxx`、实码检出的 8 处 3 位 `#fff` 与浅色硬编码 `rgba(...)`），并将静态守卫棘轮收紧至 **0**；
2. **3B · 统一专业图表引擎（`echarts/core` 按需树摇）**：新增薄封装 `src/components/WorkbenchChart.tsx`（`React.lazy` + 独立 `charts` chunk + B1 `richText` 文本型 Tooltip 安全防线），按图种依次迁移监控看板（`MonitoringCharts`）、评测六维雷达（`EvalRadarChart`）与可缩放甘特时间轴（`ExecutionTimelinePanel`，含等价键盘聚焦与节点定位）；
3. **3C · 运行画布交接动效与实时生命感升级**：在不改后端、不造假、不扇出 N+1、不触发全图重排的前提下，落地严格消歧的交接边单次光点脉冲、基于权威 `gatewayChecks` 与单条实时 `TOOL_GATE_PROGRESS` 分离呈现的 6 道安检门状态灯条、不抢权可重开的「跟随执行」画布视角，以及修复现存轮询触发 Dagre 全图重排的性能隐患；
4. **3D · 跨运行全局「待我确认」收件箱（`GET /api/inbox`）**：正式纳入 Phase 3 收官子阶段，零迁表新增 1 个只读聚合接口，严格落实 B2 异构归属双路径鉴权（运行/任务归属 vs 工作区归属）、先过滤后计数分页与最小白名单摘要，并将顶栏通知平滑升级为「待我确认 + 需关注的任务」双区协同清单。

### 1.2 实码基线诊断（`master @ 07cccca` 量化事实）

在起草本设计前已对 `frontend/user-workbench` 与 `backend/src/main/java` 做全量实码核验，锁定以下关键工程事实（消除后续实施盲区）：

| 核验维度 | 实码量化事实 | 对 Phase 3 设计的直接约束 |
|---|---|---|
| **6 位硬编码色基线** | `hardcodedColorBaseline.json` 当前 **765 处 / 73 文件**（较总纲立项时 672 处多出主要源于 V8 架构图谱落地；Phase 0 峰值 796/76，Phase 1~2 已净降 31 处）。分布：`architecture/` 323 处（42.2%）、`runs/` 201 处、`evaluation/` 49 处、`tasks/` 29 处、`workflows/` 25 处、`checkpoints/` 20 处、其余 10 目录 118 处 | 3A 必须按模块分批清零并将 `architecture/` 与图表色板统一收口至 `src/theme/palettes.ts`；V8 漂移守卫 `builtInInventoryDrift.test.js` 校验 Java `sourcePath`、表名、`ToolKind`、9 条 ArchUnit 规则与图谱锚点，**3A 仅翻色令牌化，绝不改动目录数据语义** |
| **漏网白块隐患（非 6 位色）** | 原 6 位正则 `#[0-9A-Fa-f]{6}\b` 之外，实码另检出 **8 处 3 位 `#fff`**（`BenchmarkHubPanel.jsx` 2、`EvalAbComparePanel.jsx` 2、`EvalRadarChart.jsx` 1、`EvalRunsPanel.jsx` 3）与 **40 处 `rgb()/rgba()`**（含 `HandoffEdgePanel.tsx:44` `rgba(255,255,255,.96)`、`RunFlowGraph.jsx:471` `rgba(255,255,255,0.88)`、`RunDetailPage.jsx:744` `rgba(232,240,254,.94)` 及架构图 SVG 半透明浅底） | 若不清零这 8 处 `#fff` 与浅底 `rgba(...)`，暗色模式将直接出现刺眼白块或雾白蒙层；3A 同步清零并扩展色值守卫覆盖 3/6/8 位十六进制与静态浅底 `rgba(...)` 防反弹 |
| **`googleTokens` 与 `alpha()` 兼容面** | 全仓 84 文件引用 `googleTokens`，但 **`googleTokens.*` 拼接十六进制透明度 = 0 处**、**`alpha(googleTokens.*)` = 0 处**；业务源码调用 MUI `alpha(theme.palette.*)` 仅 **3 处文件**：`editorSetup.ts`（9 处）、`CommandPalette.tsx`（1 处）、`SplitPane.tsx`（1 处） | `googleTokens.*` 可安全平滑映射至 `var(--wb-...)`；同时必须重点处理上述 3 个文件（尤其是 CodeMirror `Compartment` 主题热切换与 Canvas 2D 解析色值），防止 MUI CSS Variables 模式下 `alpha()` 报错或切暗色不响应 |
| **Phase 2 已预留的 3A 钩子** | ① `googleTheme.js` 已注入 `--wb-syn-*` 与 `.wb-tok-*`；② `ToastProvider.tsx` 已预留 `theme?: 'light' \| 'dark' \| 'system'`；③ `CommandPalette.tsx` 刻意未注册主题假命令 | 3A 直接接通这些既有接口，零返工 |
| **3B 图表既有导出与调用方** | `MonitoringCharts.jsx` 导出 `CHART_COLORS`、`DONUT_PALETTE`、`GaugeArc`、`TrendChart`、`DonutChart`（`MonitoringPanel.jsx` 有 5 处直接使用 `CHART_COLORS.*`）；`EvalRadarChart.jsx` 被 `EvalRunsPanel` 与 `EvalAbComparePanel` 引用；`ExecutionTimelinePanel.jsx` 导出 `timelineWindow(spans)` 与默认组件（保留 `timeline-span-${kind}` / `data-span-id`） | 3B 必须 100% 保留既有导出签名与无 `nodeId` 事件处理，并确保 Canvas 图标/甘特具备真实浏览器渲染验收与键盘等价入口 |
| **3C 后端真实事件与视图边界** | ① `RunEvent.java` 仅含 `nodeId`，**无 `fromNodeId`/`toNodeId`**；`WorkflowNodeClaimer` 在下游节点发 `HANDOFF_ACCEPTED`；`RunStreamBroker.subscribe()` 先注册订阅再按 200 条分页回放历史事件；② `ExecutionViewService.NodeView` **不含 `gatewayChecks`**，仅单节点 `useNodeDetail` 返回 `attempts[].tools[].trace.gatewayChecks`；③ `ControlledAgentRuntime` 的 `TOOL_GATE_PROGRESS` **无 `toolCallId`**；④ `ToolGateway.java` 实码中 `RISK_ASSESSMENT`/`DYNAMIC_APPROVAL` 在 `CANCEL_STATE` 之前且拒审提前返回，其中 `DYNAMIC_APPROVAL` 为**裁决后写入**；⑤ `RunFlowGraph.jsx:294` 的 `positions` 依赖整个 `nodes` 数组引用，且 `RunDetailPage.jsx:682` 传入内联 `onSelectNode` 击穿 `FlowNode` memo | 3C 严格执行：连接代际 + `onopen` 新鲜视图水位 + `pulsedRunSeqs` 去重 + 仅 `COMPLETED`（非 `REUSED`）上游单入边消歧；画布零 N+1 并在断线时撤下瞬态 `gate`；概要槽缺失标「未记录」、逐调用面板保留后端原序；`topologyKey` 防重排 + 稳定回调与 `FlowNode` 比较器防无关节点重绘 |
| **3D 后端实体与鉴权现状** | ① `tool_approval_requests`（`runId`、`status`、`requestedAt`、`expiresAt`）、`run_supplements`（`runId`、`status`、`createdAt`，写接口要求 `OPEN && BLOCKED && StopCause.CHECK_FAILED`）、`git_delivery_requests`（仅存 `workspaceId`、`status`、`createdAt`）三表均已存在；② `OwnershipService` 已有 `readableTaskIds()`，**尚无对称的 `readableWorkspaceIds()`** | 3D 零迁表，补齐对称 `readableWorkspaceIds()` 与空集短路，严格分路先过滤再计数排序分页，补充单校验 `OPEN && BLOCKED && CHECK_FAILED`，`expiresAt` 与三源时间统一经 `Instant.parse` 精确判定与排序 |

### 1.3 不可逾越的红线与「明确不做」清单

| 维度 | Phase 3 强制红线 | 明确不做（留给 Phase 4 或独立决策，严禁越界） |
|---|---|---|
| **前后端边界** | **3A / 3B / 3C 坚持零后端改动、零数据库迁移**；**3D 仅允许新增 1 个只读接口 `GET /api/inbox` 及配套只读仓储/鉴权方法，严禁新增/修改数据库表或迁移脚本** | 不改动 `LocalOriginFilter.java`；不修改任何既有写接口状态机；不启动 Phase 4A Tauri 桌面壳 |
| **安全红线（B1 / B2）** | 零 `dangerouslySetInnerHTML`、零 `rehype-raw`、零外网 CDN URL；`<WorkbenchChart />` 强制 `tooltip.renderMode = 'richText'` 并转义富文本控制符、禁外部图片；**3D 必须严格先鉴权过滤再计数分页且仅返回白名单摘要** | 不允许业务页绕过 `WorkbenchChart.tsx` 直接 `import echarts`；不允许前端为聚合收件箱向全部运行/工作区扇出 N+1 请求 |
| **视觉与反 AI 味** | 严禁紫蓝渐变、霓虹发光与大留白营销卡片；暗色模式采用低饱和深炭灰工作台色阶并满足 WCAG AA 对比度；3A 完成后 `src/theme/**` 外硬编码十六进制色值严格为 **0** | 不借 3A 推倒重写 V8 架构图谱交互逻辑或目录数据结构；不修改 `builtInInventoryDrift.test.js` 的守卫断言 |
| **防造假与数据保真** | 雷达图缺失维度按 0 灰显不插值；甘特图缺 `startMs` 不参与窗口拉伸；交接边光点无法消歧或重连时不播；6 道安检门严禁跨调用拼装瞬态帧，待审批严禁由 `DYNAMIC_APPROVAL` 触发 | 不对非选中节点扇出 N+1 `node-detail` 查询；不向未交接边或反思回边播放虚假脉冲 |
| **性能与包体积** | `charts` chunk 必须经 `React.lazy` + `manualChunks` 独立拆分，**首页 `/` 与 `index` 入口静态闭包及冷加载网络中零引用 `charts`、`editor`、`markdown`**；`RunFlowGraph` 文本增量与单节点状态刷新 **0 次重算 Dagre** | 不引入全量 `echarts`（必须 `echarts/core` 按需树摇）或不兼容 React 19 的社区重封装 |
| **工程纪律与代码范围** | 新增独立文件一律 `.ts`/`.tsx` 函数组件；中英 `zh-CN.json` / `en-US.json` 严格 1:1；所有动效（含 ECharts、SVG 光点、`setCenter`/`fitView`、闪烁点）严格响应 `prefers-reduced-motion` | 不借 Phase 3 对 `RunDetailPage.jsx` / `NodeInspector.jsx` / `MonitoringPanel.jsx` 做大拆重构（留 Phase 4B） |

### 1.4 分批实施路线与独立封板顺序

Phase 3 覆盖主题引擎底层切换、全仓 73 文件翻色、ECharts 图表引擎迁移、SSE 画布交互与跨运行全局待办聚合接口，若混批实施将导致暗色回归、图表/画布问题与后端联调互相干扰。**本设计锁定按 `3A → 3B → 3C → 3D` 顺序逐子阶段独立立项（LLD）、实施、门禁验收与评审封板**（前 3 步锁死纯前端零后端改动，第 4 步专注全栈 B2 闭环）：

```mermaid
flowchart LR
    P3A["Step 3A · 双主题与色值清零\nMUI v9 CssVars + ThemeModeProvider\n全链路同步 + 765色值清零至 0"]
    P3B["Step 3B · 专业图表引擎迁移\necharts/core + WorkbenchChart(B1)\n监控 → 雷达 → 可缩放甘特(含键盘)"]
    P3C["Step 3C · 运行画布生命感\n严格消歧交接脉冲 + 6道安检灯条\n不抢权跟随 + 拓扑防重排"]
    P3D["Step 3D · 全局待办收件箱\nGET /api/inbox (B2 双路鉴权)\n先过滤后计数分页 + 顶栏双区升级"]

    P3A --> P3B --> P3C --> P3D
```

> **为什么必须先 3A 再 3B / 3C？**
> 1. 3A 先确立 `src/theme/palettes.ts`（含 Light/Dark 解析色板）与 `ThemeModeProvider`（`resolvedMode`）后，3B 的 `WorkbenchChart` 与 3 个图表迁移天然直接支持双主题与零硬编码色，无需先写浅色再返工翻色；
> 2. 3A 清零全仓既有硬编码色并将色值守卫棘轮锁死在 `0` 后，3B 与 3C 新增/改动的全部代码从第一天就运行在“零硬编码色”严格约束下；
> 3. 3C 的画布高亮、节点微状态与安检灯条直接消费 3A 的语义色令牌与 `resolvedMode`，保证深浅模式同步美观。

---

## 二、子阶段 3A · 双主题设计系统（Light / Dark / System）与硬编码色清零

### 2.1 MUI v9 CSS Variables 双主题架构与零闪白初始化

经核查当前已安装的 `@mui/material@9.5.0`（`styles/ThemeProviderWithVars.d.ts`），MUI v9 已将 CSS Variables 能力直接合入 `createTheme()` 与 `<ThemeProvider>`（旧版 `CssVarsProvider` / `extendTheme` 已废弃）。本阶段采用 MUI v9 官方标准路线：

1. **核心主题模块划分（色彩唯一真理源：`src/theme/**`）**：
   - **`src/theme/workbenchTheme.ts`**（新建）：
     - 使用 `createTheme({ cssVariables: { colorSchemeSelector: 'data-wb-theme', cssVarPrefix: 'wb-mui' }, colorSchemes: { light: ..., dark: ... }, ... })` 构建双色方案；
     - 在 `MuiCssBaseline.styleOverrides` 中为 `:root, [data-wb-theme="light"]` 与 `[data-wb-theme="dark"]` 分别注入统一自定义 CSS 变量族：
       - **表面与层级**：`--wb-canvas`、`--wb-sidebar`、`--wb-surface`、`--wb-surface-subtle`、`--wb-surface-elevated`、`--wb-overlay-bg`（替代散落的 `rgba(255,255,255,0.88~0.96)` 半透明白底）、`--wb-hover`、`--wb-selected`；
       - **边框与阴影**：`--wb-outline`、`--wb-outline-strong`、`--wb-shadow-sm`、`--wb-shadow-md`、`--wb-shadow-focus`（替代硬编码 `rgba(60,64,67,...)` 阴影）；
       - **文字与语义状态**：`--wb-text`、`--wb-text-secondary`、`--wb-text-disabled`、`--wb-primary` / `Hover` / `Soft` / `Softer` / `Text`、`--wb-success/warning/error/info/neutral` 的 `Bg` / `Fg` / `Border`；
       - **语法高亮与代码补丁**：`--wb-syn-*`（覆盖 2B 既有的 15 个 token 变量在 Light/Dark 下的高对比色值）与 `--wb-diff-add-bg` / `--wb-diff-del-bg` / `--wb-diff-hunk-bg`；
       - **画布与图谱**：`--wb-grid-dot`、`--wb-edge-default`、`--wb-edge-muted`、`--wb-edge-active`、`--wb-edge-revision`、`--wb-scrim`（模态遮罩）。
   - **`src/theme/palettes.ts`**（新建，位于 `src/theme/**` 内）：
     - 集中定义 **Light / Dark 双态真实色值表**（`getResolvedTokens(mode)`、`getChartPalette(mode)`、`getDiagramPalette(mode)`、`getTimelinePalette(mode)`），专供需要真实非 `var()` 色值的场景（如 3B ECharts Canvas、CodeMirror 主题对象）以及需要语义色组的架构图谱、监控、评测、时间轴、工作流画布复用；
     - 所有色板在 3A LLD 中完成 **WCAG AA 对比度校核**（正文与标签 `≥ 4.5:1`，边框/状态图标/图表主色 `≥ 3:1`），杜绝暗色模式高饱和刺眼色或灰底灰字。
   - **`src/theme/ThemeModeProvider.tsx`**（新建）：
     - 统一管理外观模式 `mode: 'light' | 'dark' | 'system'`（默认 `'system'`，跟随 Windows 系统偏好 `prefers-color-scheme`）与解析后的实际模式 `resolvedMode: 'light' | 'dark'`；
     - **单一存储键零分裂**：向 MUI v9 `<ThemeProvider theme={workbenchTheme} defaultMode="system" modeStorageKey="wb.ui.themeMode" noSsr disableTransitionOnChange storageManager={safeStorageManager}>` 统一注入持久化键 `wb.ui.themeMode` 与安全容错 `storageManager`（`localStorage` 读写加 `try/catch` 与非法值安全回退 `'system'`），避免 MUI 默认 `mui-mode` 与业务键双份漂移，并由 `disableTransitionOnChange` 消除切主题瞬间全站过渡闪烁；
     - 同步设置 `<html data-wb-theme={resolvedMode}>`、`document.documentElement.style.colorScheme = resolvedMode` 与 `<meta name="theme-color">` 的 `content` 属性；当 `mode === 'system'` 时实时响应 `window.matchMedia('(prefers-color-scheme: dark)')` 变化事件（卸载自动清理监听）；
     - 对外暴露 `useThemeMode(): { mode, resolvedMode, setMode, cycleMode }`。
   - **`src/theme/googleTheme.js`**（保留路径与导出 100% 兼容）：
     - 保持 `export const googleTokens`、`export const syntaxTokens` 与 `export default theme` 全部既有导出，避免一次性改写全仓 84 个文件的导入语句；
     - 将 `googleTokens` 的所有颜色属性映射为 `var(--wb-...)` CSS 变量（字体 `font` / `mono` 保持原值），使全站消费 `googleTokens.*` 的 84 个组件自动具备深浅双主题响应能力。
2. **首屏防闪白（Anti-FOUC）与 CSP 友好**：
   - 在 `frontend/user-workbench/public/theme-init.js` 提供极小无依赖同源初始化脚本（并在 `index.html` `<head>` 以相对路径 `<script src="./theme-init.js"></script>` 同步引入），首屏 React 挂载前即从 `localStorage['wb.ui.themeMode']` + `matchMedia` 写入 `data-wb-theme` 与 `color-scheme`，消除暗色用户刷新页面时的首帧白屏闪动；
   - 不使用 inline `<script>`、不引入外网资源，天然兼容未来严格 `script-src 'self'` CSP。

### 2.2 现代桌面几何气质重塑与等宽数字规范

依据 `DESIGN.md §2.1`，在 `src/theme/workbenchTheme.ts` 集中收口旧版大胶囊风格（一次性全站生效，同时核验既有单测零回归）：

| 控件类别 | 现状（`googleTheme.js`） | 3A 目标规范 | 说明 |
|---|---|---|---|
| **主/次按钮（`MuiButton`）** | `borderRadius: 9999` | **`8px`** | 告别大胶囊表单感，贴近现代桌面工作台 |
| **图标按钮（`MuiIconButton`）** | `borderRadius: 9999` | **`8px`**（圆形头像按钮保留局部圆形） | 工具栏与顶栏控件视觉统一 |
| **分段开关（`MuiToggleButtonGroup`）** | `borderRadius: 9999` + 内部硬编码 `#FFFFFF` | **`8px` 外框 + `6px` 滑块**，选中底色走 `var(--wb-surface)` | 适配 RunHeader L1/L2/L3 与各类筛选切换 |
| **列表项按钮（`MuiListItemButton`）** | `borderRadius: 9999` | **`8px`**；侧边栏选中态配柔和底色 + 精细左边界指示条 | 提升侧栏层级辨识度 |
| **卡片 / 纸面 / 手风琴 / 输入框 / 菜单** | `16px / 12px` + 局部写死 `#FFFFFF` | 卡片 **`10px~12px`**、输入框/菜单 **`8px~10px`**、弹窗 **`14px`**，底色全部走语义表面令牌 | 1px 语义边框 + 低对比分层，不靠重阴影 |
| **徽章标签（`MuiChip`）** | `borderRadius: 9999` | 紧凑状态标签 **`6px~8px`**（或小圆角标签），文字对比符合 AA | 与按钮区分视觉层级 |
| **等宽数字（`tabular-nums`）** | 未统一约束 | 在 `global.css` / 主题数字展示位置（计时器、耗时、Token、费用、百分比、统计 KPI）统一施加 `font-variant-numeric: tabular-nums` | 防止实时跳数导致布局横向抖动 |

### 2.3 全链路第三方与既成封装双主题联动矩阵

| 子系统 / 组件 | 现状痛点 | 3A 联动方案与防坑不变量 |
|---|---|---|
| **CodeMirror 6**（`editorSetup.ts` / `CodeEditorImpl.tsx` / `CodeDiffViewerImpl.tsx`） | 当前用 `EditorView.theme(...)` 静态读取 `theme.palette.*` 并调用 9 处 `alpha(palette.*, ...)`，切换深色时存在：① `alpha('var(--...)')` 运行时报错风险；② 切换主题未 `reconfigure` 导致编辑器保持浅色或错误重建丢失草稿与撤销栈 | ① 新增独立 `themeCompartment = new Compartment()`；② 通过 `getResolvedTokens(resolvedMode)` 传入**真实解析色值**构建 `EditorView.theme(..., { dark: resolvedMode === 'dark' })`、`HighlightStyle` 与 `patchTheme`；③ 监听 `resolvedMode` 变化时仅执行 `view.dispatch({ effects: themeCompartment.reconfigure(...) })` 热更新样式，**绝不销毁重建 `EditorView`，100% 保留未保存草稿、选区、滚动位置与撤销栈** |
| **Markdown 高亮**（`MarkdownView.tsx`） | 2B 已使用 `.wb-tok-*` → `var(--wb-syn-*)` | 在 `workbenchTheme.ts` 补齐 `[data-wb-theme="dark"]` 下 15 个 `--wb-syn-*` 高对比暗色值，自动瞬切零改动业务代码 |
| **通知通道**（`ToastProvider.tsx`） | 2C 已预留 `theme?: 'light' \| 'dark' \| 'system'`（默认 `'light'`） | 在 `App.jsx` 将 `useThemeMode().resolvedMode` 透传给 `<ToastProvider theme={resolvedMode}>` |
| **命令面板与分屏**（`CommandPalette.tsx` / `SplitPane.tsx`） | 各含 1 处 `alpha(theme.palette.*, ...)`；命令面板尚未注册主题命令 | ① 将 2 处 `alpha(...)` 改用解析色或 `var(--wb-scrim)` / `var(--wb-primary-softer)` 令牌，消除 CSS 变量模式兼容隐患；② 在 `CommandPalette.tsx` 正式注册可执行命令：**「切换浅色主题」「切换深色主题」「主题跟随系统」**（切换主题属于非导航动作，执行关闭后焦点精确归还触发元素）；③ 顶栏 `TopBar.jsx` 新增无障碍三态主题切换按钮（图标采用 `lucide-react` `Sun` / `Moon` / `Monitor`） |
| **React Flow 画布**（`RunFlowGraph.jsx`、`StudioCanvas.tsx`、`PlanComposerCanvas.jsx`、`ArchitectureCanvas.jsx`） | 背景写死 `#D5DBE3`、`#FFFFFF`、`rgba(255,255,255,0.88)` 等 | 透传 `colorMode={resolvedMode}`（`@xyflow/react v13` 原生支持），网格 `<Background color="var(--wb-grid-dot)" />`、节点与浮层底色全部令牌化 |
| **V8 架构图谱与内置图鉴**（`src/features/architecture/**`，323 处色值） | 静态 SVG 含大量 `#xxxxxx` 与 `rgba(255,255,255,0.55)` 浅底 | 提取语义角色映射至 `src/theme/palettes.ts` 的 `diagramTokens`（CSS 变量驱动 SVG `fill`/`stroke`，Light/Dark 自动高对比翻转），**零改动 `architectureCatalog` / `safetyArchitectureCatalog` / `builtInInventoryCatalog` 数据结构，确保 `builtInInventoryDrift.test.js` 零变动全绿** |

### 2.4 硬编码色清零分批执行与静态守卫棘轮收紧

为避免一次性改动 73 个文件造成不可控冲突，3A 内部按模块分 4 组清零（均在同一 3A 批次内收口至 0）：
1. **底座与壳层组**：`src/layout/**`（8）、`src/components/**`（13）、`src/constants/labels.js`（12）、`src/features/auth/AuthGate.jsx`（含径向渐变）；
2. **运行与画布组**：`src/features/runs/**`（201）、`src/features/workflows/**`（25）、`src/features/checkpoints/**`（20）、`src/features/tasks/**`（29）；
3. **工坊、空间、评测与其余功能组**：`src/features/evaluation/**`（49 + 8 处 3 位 `#fff`）、`studio/`（19）、`workspaces/`（16）、`agents/`（15）、`memory/`（15）、`settings/`（11）、`docs/`（5）、`bug/`（4）；
4. **V8 架构图谱专题组**：`src/features/architecture/**`（323 处 + SVG 半透明浅底）。

**静态守卫升级（`src/test/frontendGuardrails.test.js` + `hardcodedColorBaseline.json`）**：
- `hardcodedColorBaseline.json` 收紧至 **`totalCount: 0, fileCount: 0, files: {}`**；
- 扩展十六进制色值扫描正则，从仅匹配 6 位扩展为同时拦截 **3 位 / 6 位 / 8 位十六进制色值**（如匹配 `/(?<![A-Za-z0-9_-])#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})\b/g`，排除 URL Hash `#/` 与合法非色值引用，附完整正反自测夹具验证 `#fff`、`#1A73E8`、`#1A73E880` 均被拦截而 `#/runs` 放行），彻底堵住用短写 `#fff` 绕过守卫的漏洞；
- **浅色 `rgba(...)` 白块防反弹守卫（闭环 Minor 1）**：清零非 `src/theme/**` 中全部已盘点的静态浅底/亮底 `rgba(...)`（如 `rgba(255, 255, 255, ...)`、`rgba(232, 240, 254, ...)`、`rgba(243, 232, 253, ...)`、`rgba(230, 244, 234, ...)`、`rgba(254, 247, 224, ...)`），并在 `frontendGuardrails.test.js` 中新增静态拦截规则与正反自测夹具（拦截静态浅底硬编码 `rgba(...)`，同时放行基于主题变量的透明语法如 `rgba(var(--wb-...) / ...)` 与 `color-mix(...)`）。

### 2.5 3A 独立退出门禁

- **主题与持久化单测**：覆盖 Light / Dark / System 三态切换、`localStorage['wb.ui.themeMode']` 持久化与损坏值安全回退、系统 `matchMedia('(prefers-color-scheme: dark)')` 动态变更响应、`<html data-wb-theme>` 与 `<meta name="theme-color">` 同步；
- **全链路联动真实渲染回归**：
  - `CommandPalette` 正式包含主题切换命令且关闭后焦点精确归还；
  - `CodeEditor` / `CodeDiffViewer` 在编辑草稿状态下切换 Light ↔ Dark，**主题即时变化且未保存草稿、光标与撤销栈不丢失**；
  - `ToastProvider` 正确透传主题模式；`MarkdownView` 代码高亮变量随暗色模式生效；
- **静态守卫零基线**：`hardcodedColorBaseline.json` 为 `0 / 0`，扩展后的 3/6/8 位十六进制色值守卫与静态浅底 `rgba(...)` 防反弹守卫（均含正反夹具）以及原样保留的 `builtInInventoryDrift.test.js` 全绿；
- **真浏览器双主题全路由视觉走查**：在真实浏览器中对全部 **11 个主路由**（`/`、`/runs`、`/runs/:runId`、`/workspaces`、`/agents`、`/studio`、`/monitoring`、`/evaluations`、`/architecture`、`/settings`、`/docs`）完成 Light / Dark 双态巡检，确认零刺眼白块、零低对比不可读文字、零首次加载暗色闪白；
- 前端五门禁（`format:check`、`lint`、`typecheck`、`test`、`build`）全绿，首屏 `/` 静态闭包不退化。

---

## 三、子阶段 3B · 统一专业可视化图表引擎（`echarts/core`，按图种分批迁移）

### 3.1 开源依赖治理与独立 `charts` 分包架构

1. **依赖选型与准入核验（3B LLD 锁定精确版本）**：
   - 仅引入 **`echarts`**（Apache-2.0，不引入 `echarts-for-react` 等第三方社区包装层，避免 React 19 peer 冲突与冗余封装）；
   - 3B LLD 装包前逐项核验 `echarts` 及其传递依赖 `zrender`（BSD-3-Clause）的许可证正文、随包声明、零外网 CDN 资产与安装零 peer 报错。
2. **严格树摇按需导入（`src/components/charts/echartsRegistry.ts`）**：
   - 仅从 `echarts/core`、`echarts/charts`、`echarts/components`、`echarts/renderers` 按需注册本项目实际使用的最小集合：
     - Charts：`BarChart`、`LineChart`、`PieChart`、`GaugeChart`、`RadarChart`、`CustomChart`；
     - Components：`GridComponent`、`TooltipComponent`、`LegendComponent`、`DataZoomComponent`、`TitleComponent`；
     - Renderer：`CanvasRenderer`；
   - **严禁全量 `import * as echarts from 'echarts'`**，并通过测试或静态规则防止业务页直接引用 `echarts` 或 `echarts/*`。
3. **动态导入 + 独立 `charts` chunk 双保险**：
   - 唯一对外封装入口：`src/components/WorkbenchChart.tsx`（仅包含轻量 Props 类型、加载骨架占位、异常回退边界与 `React.lazy(() => import('./charts/WorkbenchChartImpl'))`）；
   - `vite.config.js` 的 `manualChunks` 新增 `charts` 分组归拢 `echarts` 与 `zrender`；
   - **硬门禁**：`index` 与 `HomePage` 静态依赖图及首屏 `/` 网络请求中 **`charts` chunk 出现次数为 0**。

### 3.2 薄封装 `<WorkbenchChart />` 与 B1 图表安全防线

```ts
export interface WorkbenchChartProps {
  /** ECharts 配置项；严禁传入 HTML 字符串 tooltip.formatter 或外部图片 URL。 */
  option: EChartsCoreOption;
  height: number | string;
  minHeight?: number;
  ariaLabel: string;
  testId?: string;
  /** 点击/悬停图元回调（用于甘特图点选 Span、环形图图例联动等）。 */
  onChartClick?: (params: unknown) => void;
  onMouseOver?: (params: unknown) => void;
  onMouseOut?: (params: unknown) => void;
  /** 外部高亮联动指令（如键盘聚焦或图例悬停驱动 Canvas 高亮）。 */
  highlightAction?: { seriesIndex?: number; dataIndex?: number } | null;
}
```

**强制内建的五大工程与安全护栏**：

1. **B1 不可信标签防注入护栏（静态 + 运行时双防线，闭环 M1）**：
   - 提供并强制在所有受控图表 builder 中使用纯函数 **`escapeEchartsRichText(value: unknown): string`**：对所有来自后端、模型、工具、工作区或用户输入的动态文本（节点名、工具名、分支名、分类名、状态标签、时间桶标签）转义 `{`、`}` 与控制字符，防止通过 `{img|}` / `{danger|...}` 触发 ECharts 富文本样式伪造或注入；
   - **受控 builder 与运行时图元白名单（消除动态回调盲区）**：
     - 静态递归清洗无法覆盖 `tooltip.formatter` 函数返回值与 `CustomChart` `renderItem` 运行时产出的图元，因此明确约束：**所有 `tooltip.formatter` 与甘特图 `renderItem` 仅允许由本项目受控的图表 builder 模块提供**（严禁接受外部或不可信配置对象注入任意回调）；
     - 甘特图 `renderItem` 严格限定仅产出纯几何/受控文本图元白名单（`rect`、`polygon`、`line`、`text`、`group`），**严禁生成 `image` 图元**；所有不可信数据只能进入数值坐标或经 `escapeEchartsRichText` 清洗后的纯文本槽位；
     - 所有 `tooltip.formatter`（文本型 `richText`）严禁拼接 HTML 标签字符串，所有动态字段统一经 `escapeEchartsRichText` 清洗后再输出；
   - `<WorkbenchChart />` 在把 `option` 交给 `chart.setOption(...)` 之前额外执行兜底 **`sanitizeChartOption(option)`**：
     - 若配置包含 `tooltip`（单个或数组），**强制覆写 `renderMode: 'richText'`** 并清空 `extraCssText` 危险注入点；若未显式声明 `renderMode`，自动补齐 `'richText'`；
     - 递归校验并剥离静态配置中任何指向外域（`http:`/`https:`/`//`）或 `data:` 的图片背景引用（如 `rich.*.backgroundColor.image`、`graphic.*.style.image`、`symbol: 'image://...'`），配合上述运行时 builder 白名单与真浏览器网络观测，共同保障图表打开、悬停、缩放全程 **0 外域静默请求**。
2. **Canvas 解析色值与双主题同步**：
   - **关键防坑**：Canvas 2D 上下文不识别 `var(--wb-...)` CSS 变量！所有传给 `WorkbenchChart` 的颜色必须通过 3A 的 `getChartPalette(resolvedMode)` / `getResolvedTokens(resolvedMode)` 获取**真实解析后的十六进制/RGB 色值**；
   - `WorkbenchChartImpl` 订阅 `useThemeMode().resolvedMode`，在主题切换时同步以最新色板更新坐标轴、网格、文字、Tooltip 底色与系列色，做到无白框、无低对比文字。
3. **容器缩放与隐藏面板自愈**：
   - 使用 `ResizeObserver` 监听容器尺寸，结合 `requestAnimationFrame` 合并高频 resize；
   - **隐藏 Tab / 折叠面板切回重绘**：若挂载瞬间容器 `clientWidth === 0 || clientHeight === 0`（如隐藏的 Tab 或未展开面板），暂缓 `echarts.init` 或延迟至首次观测到宽高 `> 0` 时再初始化并调用 `setOption` + `resize()`，杜绝切回 Tab 后图表缩成 0 像素。
4. **减弱动效降级与内存清理**：
   - 监听 `prefers-reduced-motion: reduce`，开启时强制注入 `animation: false`（关闭入场、更新与缩放过渡动画）；
   - 组件卸载时确保 `ResizeObserver.disconnect()`、`cancelAnimationFrame` 与 `chart.dispose()` 同步执行，防止 Canvas 句柄与监听器泄漏。
5. **降级与容错**：
   - 异步 chunk 加载失败或 WebGL/Canvas 环境异常时，通过局部边界展示清晰文本降级提示，不影响页面其他区域。

### 3.3 按图种依次迁移方案与存量契约保留

三类图表在 3B 内按「监控 → 雷达 → 甘特」依次实施、每类独立构建纯函数 option builder 与专项测试：

#### 图种 1 · 监控大盘图表（`src/features/evaluation/monitoring/MonitoringCharts.jsx`）
- **存量导出 100% 兼容**：必须保留 `CHART_COLORS`（指向 3A 主题语义色）、`DONUT_PALETTE`、`GaugeArc`、`TrendChart`、`DonutChart` 全部导出与 Props 契约，确保 `MonitoringPanel.jsx`（含 5 处 `CHART_COLORS.*` 引用）零破坏；
- **`GaugeArc({ value, label, color })`**：迁移为 ECharts `GaugeChart` 半圆弧表盘（`startAngle: 180, endAngle: 0`），保持 `0–100` 边界收敛、三段阈值着色（`≥80` 成功 / `≥50` 警告 / `<50` 错误）与无 `NaN`/`Infinity`；同步在 DOM 中提供屏幕阅读器可读的百分比文本摘要（保障无障碍与文案可达）；
- **`TrendChart({ points, metric, title })`**：迁移为 ECharts `BarChart` / `LineChart`：
  - `metric="runs"`：成功 / 失败 / 其他三色堆叠柱状图；
  - `metric="duration"`：平均耗时折线图，**保留 `avgDurationMs == null` 的自然断点（`connectNulls: false`），绝不伪造插值**；
  - `metric="tokens"`：Token 消耗面积折线图；
  - 空数据（`points.length === 0`）保持既有空态提示（并收口进 i18n）；支持紧凑横轴自动防重叠标签与 `richText` Tooltip；
- **`DonutChart({ slices, totalLabel, valueSuffix })`**：迁移为 ECharts `PieChart` 环形图（左侧 Canvas）+ 右侧保留结构化 DOM 图例清单（展示名称、数值与百分比，支持鼠标悬停与键盘聚焦时双向联动高亮 Canvas 对应扇区），空分布保持原空态提示。

#### 图种 2 · 评测六维能力雷达（`src/features/evaluation/EvalRadarChart.jsx`）
- **存量契约保留**：保持 `{ categories = [], series = [], ariaLabel, size }` 入参兼容 `EvalRunsPanel.jsx` 与 `EvalAbComparePanel.jsx`；
- **评测科学口径硬不变量**：
  - 所有维度分数收敛至 `[0, 100]`，非法值回退 `0`，零 `NaN`/`Infinity`；
  - **缺失或未测维度（`values[code] == null`）按 `0` 绘制并在维度轴名/图例/Tooltip 中显式标明「未测 / —」及虚线描边区分，严禁插值、严禁补分**；
  - 支持单批次与 A/B 双图层半透明叠加，底部保留可访问系列图例与各维度样本数/得分可访问摘要（弥补 Canvas 不可直接被辅助技术逐项朗读的短板）。

#### 图种 3 · 可缩放甘特时间轴（`src/features/checkpoints/ExecutionTimelinePanel.jsx`）
- **存量契约 100% 保留**：
  - 保持 `export function timelineWindow(spans)` 纯函数语义（仅按 `Number.isFinite(span.startMs)` 真实记录计算起止窗口，缺起点 Span 不参与拉伸）；
  - 保留顶部 5 个汇总 Chip（节点 / 模型 / 工具 / Token / 总耗时）、`data-testid="execution-timeline"`、`data-testid="timeline-empty"`、`window == null` 时的 `timeline.noClock` 提示以及 `timeline.data.limitations` 诚实说明；
  - 保留全部 **7 条泳道**（`NODE` / `ATTEMPT` / `MODEL` / `TOOL` / `APPROVAL` / `COMPACTION` / `CHECKPOINT`，仅展示含真实 Span 的泳道），色板取自 3A `getTimelinePalette(resolvedMode)`。
- **ECharts `CustomChart` + `DataZoom` 交互升级**：
  - 渲染每条真实 Span（`endMs` 缺失或 `endMs === startMs` 时绘制明确可见的最小宽/菱形瞬时标记，绝不猜测结束时间）；
  - 配置横向 `inside`（滚轮/触控板缩放 + 拖拽平移）与 `slider`（底部缩略条）双 `dataZoom`，并配备「放大 / 缩小 / 复位视图」按钮（支持鼠标与键盘操作）；
  - 点击 Canvas 中的 Span：同步更新 `focus` 高亮；**仅当 `span.nodeId` 存在时调用 `onOpenNode(span.nodeId)`**，无 `nodeId` 事件（如运行级检查点/压缩事件）仅聚焦选中并展示详情，不误调 `onOpenNode`。
- **等价键盘可访问入口（硬性红线）**：
  - Canvas 本身无法原生按 Tab 遍历每个 Span；因此在甘特图正下方提供同步联动的**键盘可访问 Span 聚焦索引条 / 分泳道导航列表**（支持按泳道筛选，大量 Span 时配合 Phase 2D 的 `VirtualList` 保持 DOM 轻量）：
    - 保留 `role="button"`、`tabIndex={0}`、`data-testid="timeline-span-${span.kind}"`、`data-span-id={span.id}`，支持 `Enter` / `Space` 激活（与点击 Canvas 完全等价：选中高亮、若 `span.nodeId` 存在则触发 `onOpenNode(span.nodeId)`、无 `nodeId` 事件仅聚焦展示详情），并与 Canvas 选中态双向同步；
    - 兼顾无障碍合规与既有 `ExecutionTimelinePanel.test.jsx` 全量兼容。

### 3.4 3B 独立退出门禁（明确区分 jsdom 契约与真浏览器 Canvas 实测）

- **装包与分包门禁**：登记 `echarts` 与 `zrender` 精确锁定版本与许可证；验证构建产物 `index` / `HomePage` 静态闭包及首屏 `/` 网络请求 **0 次加载 `charts` chunk**，记录 `charts` chunk 实测 gzip 体积；
- **B1 图表安全专项单测（静态配置 + 受控 builder 运行时产物）**：
  - 注入含 `<img src=x onerror=alert(1)>`、`{evil|injected}`、以及外部图片 URL（`https://evil.example/p.png` / `image://https://...`）的恶意分类/节点/Span 名称，按实际安全边界验证：① `sanitizeChartOption` 后 `tooltip.renderMode === 'richText'` 且资源加载位置（`backgroundColor.image`、`graphic.*.style.image`、`symbol: 'image://...'` 等）零外域/`data:` 引用；② 实际调用受控 `tooltip.formatter` 与甘特图 `renderItem` 函数：纯文本槽允许如实展示字面 URL 或尖括号文本，但**富文本控制符（`{`/`}` 及控制字符）必须已妥善转义，图元树绝不产生 `type: 'image'` 图元，且任何资源加载属性绝不引用外域 URL**；
- **三图种契约与可访问性单测（jsdom，明确标注覆盖契约与纯函数/DOM 交互，不冒充真实 Canvas 像素验收）**：
  - `MonitoringCharts`：边界值收敛、空数据、null 耗时断点、`CHART_COLORS` 兼容、图例联动；
  - `EvalRadarChart`：单批次与 A/B 双图层、缺失维度按 0 灰显不补分、样本数与百分比摘要；
  - `ExecutionTimelinePanel`：7 泳道、缺 `startMs` 与无 `endMs` 瞬时标记、无 `nodeId` 事件聚焦不误调 `onOpenNode`、键盘 `Enter`/`Space` 等价激活与聚焦同步；
- **真实浏览器 Canvas 渲染与零外域请求验收（硬性要求，不可省略）**：
  - 在真实浏览器中验证监控看板、评测 A/B 雷达、以及代表性 Span 规模（**≥ 200 Spans**，涵盖 7 泳道与瞬时标记）的甘特时间轴：缩放平移流畅性、容器 resize 与隐藏 Tab 切回重绘、Light/Dark 双主题瞬切无残影、键盘定位节点与聚焦高亮一致；
  - **网络观测零外域请求（闭环 M1）**：在含恶意标签/图片 URL 文本的图表初始化、鼠标悬停触发 Tooltip 以及缩放/平移全过程中观测浏览器网络面板，断言外域图片与外域子资源请求数为 **0**；
- 前端五门禁与 0 硬编码色守卫全绿。

---

## 四、子阶段 3C · 运行画布交接动效与实时生命感升级（零后端改动）

### 4.1 四大实码边界与防造假架构设计

基于对 `RunFlowGraph.jsx`、`HandoffLabeledEdge.tsx`、`useRunExecution.js`、`RunDetailPage.jsx`、`NodeInspector.jsx`、`GatePipeline.jsx` 及后端 `RunEvent.java`、`ToolGateway.java`、`ControlledAgentRuntime.java`、`ExecutionViewService.java`、`RunStreamBroker.java` 的逐行核验，3C 围绕四大核心体验逐一收口：

#### 1. 显性「交接」胶囊增强与严格消歧的单次光点脉冲
- **既有基座**：Phase 1 已在 `HandoffLabeledEdge.tsx` 落地 `<EdgeLabelRenderer>` 键盘可达「交接」胶囊按钮（L2/L3 显示，单击直开 `HandoffEdgeDrawer`，关闭后焦点归还触发胶囊或画布容器）；
- **实时光点脉冲严格分界与消歧协议（`src/features/workflows/handoffPulse.ts`，闭环 B1 与 Minor 2）**：
  - **连接代际 + `onopen` 后新鲜视图水位协议（彻底隔离多页回放与重连重叠，零客户端时钟依赖）**：
    - 实码核验 [RunStreamBroker.java](../../backend/src/main/java/dev/workbench/observability/RunStreamBroker.java#L59-L80) 与 [useRunExecution.js](../../backend/src/hooks/useRunExecution.js#L246)：broker 先注册订阅再按每页 200 条分页回放历史 `RUN_EVENT`（回放结束无客户端可见边界帧，且实时事件会向同一订阅交错发送），同时前端断线后会新建 `EventSource`；因此**严禁沿用旧 REST 缓存的 `view.lastEventSeq`，严禁依赖固定静默时间窗，也严禁将客户端 `Date.now()` 与服务端 `occurredAt` 相减**；
    - 改为以下确定性状态机：
      1. 每次进入运行或断线新建 `EventSource` 时递增连接代际 `connectionEpoch`，并立即将本连接脉冲水位 `pulseBaselineSeq` 复位为 `null`（**取得水位前到达的一切 `RUN_EVENT` 一律静默，绝不触发脉冲**）；
      2. 在本次连接触发 `onopen` 后，直接调用 `runsApi.executionView(runId)` 拉取一次**绕过 React Query 旧缓存的新鲜同运行视图**（依托 [ExecutionGraphProjector.java](../../backend/src/main/java/dev/workbench/delivery/ExecutionGraphProjector.java#L83-L86) 同一只读事务内返回一致的图状态与 `lastEventSeq` 的既有后端契约）；
      3. 仅当返回时仍处于同一 `connectionEpoch`、连接仍活跃、`freshView.runId === runId` **且 `freshView.lastEventSeq` 为有效的非负整数（`typeof seq === 'number' && Number.isInteger(seq) && seq >= 0`，严禁使用 `?? 0` 对缺失或非法值兜底）**时，将本连接水位锁定为 `pulseBaselineSeq = Math.max(freshView.lastEventSeq, maxSeqObservedBeforeReady)`；显式返回 `0`（尚无已提交事件的新运行）可正常启用脉冲，而字段缺失、非法、拉取失败或已被新连接取代时，必须保持 `pulseBaselineSeq = null`（本连接全程静默，绝不借缺失值或旧快照冒险播放脉冲）；
      4. 水位锁定后，仅消费满足 **`event.runSeq > pulseBaselineSeq`** 且未存在于本运行已处理去重集合 `pulsedRunSeqs` 的实时 `HANDOFF_ACCEPTED` 事件（既拦住迟到的历史分页回放，也拦住订阅注册与回放交错产生的同 `runSeq` 重复帧），确保新交接最多只播 1 次脉冲；
  - **入度唯一消歧算法与 `PlanNodeStatus` 精确语义（宁缺毋滥，绝不误播）**：
    - 当通过上述水位校验收到实时 `HANDOFF_ACCEPTED` 且 `event.nodeId` 非空时：
      1. 在当前 `view.edges` 中查找全部满足 `edge.toNodeId === event.nodeId` 的直接上游依赖边集合 `incoming`；
      2. **仅当 `incoming.length === 1`（唯一直接上游边）** 且该上游节点状态为真实枚举 [PlanNodeStatus.java](../../backend/src/main/java/dev/workbench/framework/workflow/plan/PlanNodeStatus.java#L11-L14) 中的 **`COMPLETED`**（本轮实际执行完成）时，精确返回该条边 ID `${fromNodeId}:${toNodeId}`；
      3. **明确 `REUSED` 上游策略**：[PlanStateRepository.java](../../backend/src/main/java/dev/workbench/persistence/repository/PlanStateRepository.java#L16-L17) 将 `COMPLETED` 与 `REUSED` 同列为可就绪前置，但 `REUSED` 表示从历史检查点复用结果、本轮并未重新执行上游节点；因此当唯一直接上游为 `REUSED` 时，**不播放“本轮上游向下游流转”光点脉冲**，避免误导用户以为复用节点被重跑（静态依赖边与可点击「交接」胶囊仍正常提供完整复用证据查看）；
      4. **一上游多下游（如 A → B 与 A → C）**：B 收到实时 `HANDOFF_ACCEPTED` 时仅 B 的唯一入边 `A:B` 播放一次脉冲，绝不误播 `A:C`；若仅收到无目标边的 `HANDOFF` 事件或上游完成事件，无法消歧则**返回空集合，不播动画**；
      5. **多上游汇入（`incoming.length > 1`）**：因后端 `RunEvent` 不携带 `fromNodeId`，无法证明单条 `HANDOFF_ACCEPTED` 对应哪一条具体入边，**宁缺毋滥，不盲播光点**，保持静态边与可点击「交接」胶囊；
  - **动效表现与降级**：
    - 脉冲命中边在 `HandoffLabeledEdge.tsx` 上沿 `edgePath` 播放**一次性克制 SVG 光点**（单次行程约 `750ms`，播放结束自动清理状态，绝不无限循环闪烁），同时轻微强化边描边；
    - 反思回边（`revisionEdges`）完全保持既有虚线、标签与单击定位语义，绝不混入交接胶囊或光点；
    - `prefers-reduced-motion: reduce` 时跳过光点位移动画，保持静态语义边。

#### 2. 6 道安检门状态灯条（真实字段 `gatewayChecks` 与实时单条提示严格分离，闭环 M2）
- **零 N+1 分层落位**：
  - `ExecutionView.nodes[]` 不含 `gatewayChecks`，绝不允许对画布全量节点扇出 N+1 次 `node-detail` 请求；
  - **画布节点卡片（`FlowNode`）**：仅渲染已有零额外请求的微状态——实时流式状态、运行中来自 `streamsByNode[nodeId].gate` 的**单条最近安检提示徽标**（工具名 + 关卡名 + 状态），以及来自真实 `pendingApprovals`（`runsApi.toolApprovals(runId)` 中 `status === 'PENDING'`）与 `node.status === 'WAITING_TOOL_APPROVAL'` 的待审批高亮提示；
  - **节点透视面板（`NodeInspector.jsx` 概要区）+ 玻璃盒（`GatePipeline.jsx` / `ToolGatewayPanel.jsx`）**：针对当前选中节点已拉取的 `nodeDetail`，新增统一封装组件 **`src/components/GatewayLightsBar.tsx`**（并协同升级 `GatePipeline.jsx`）：
    - **概要槽位 vs 逐调用原序证据面板严格分工（严禁篡改时序或把“未记录”画成 `SKIP`）**：
      - 实码核验 [ToolGateway.java](../../backend/src/main/java/dev/workbench/framework/tool/ToolGateway.java#L400-L430)：`RISK_ASSESSMENT` 与 `DYNAMIC_APPROVAL` 实际执行在 `CANCEL_STATE` 之前，且审批拒绝时直接提前返回，本次调用**不会写入 `CANCEL_STATE` 记录**；
      - **① `NodeInspector` 概要区（`GatewayLightsBar`）**：以 6 盏核心主关概览槽位（`OWNERSHIP_AND_SCOPE` / `TOOL_REGISTRY_GRANT` / `BUDGET_AND_LOOP` / `ARGUMENT_SCHEMA` / `PATH_WHITELIST` / `CANCEL_STATE`）+ 按实际落库出现的附加关标签（`RISK_ASSESSMENT` / `DYNAMIC_APPROVAL` / `EDITED_ARGS_REVALIDATION` / `VERSION_GUARD` / `EXECUTION_GUARD`）供快速扫视；**核心红线：槽位中凡是后端本次 `gatewayChecks` 数组未包含该关记录的（如前置拒审提前返回导致无 `CANCEL_STATE`），必须清晰渲染为中性「未记录 / 未执行」态，严禁渲染为后端明确写入的 `SKIP`**；
      - **② 逐调用权威证据面板（`GatePipeline.jsx` / `ToolGatewayPanel.jsx` / `ReActSwimlane.jsx`）**：**100% 严格保留后端 `gatewayChecks` 数组的原始写入顺序**（绝不按静态表重排时序，如实还原 `PATH_WHITELIST → RISK_ASSESSMENT → DYNAMIC_APPROVAL → CANCEL_STATE` 的真实执行先后），并同步在 `checkExplanations.js` 补齐 `RISK_ASSESSMENT` / `DYNAMIC_APPROVAL` / `EDITED_ARGS_REVALIDATION` 的中英文教学解释；
      - 清晰区分 **`PASS`**（通过）、**`DENY`**（拦截）、**`SKIP`**（后端明确跳过，如无路径工具的 `PATH_WHITELIST`）、**风险分级 `LOW` / `MEDIUM` / `HIGH`**（独立风险语义，不混同 PASS/DENY）、**`未记录`**（提前终止未执行到该槽）以及**无工具调用/无证据中性态**；
      - **同节点多次/连续同名工具调用严格按 `call.id` 隔离**：`NodeInspector` 概要区默认展示最新一次已落库调用的灯条，并提供紧凑调用序号标识（如 `#2 / 共 2 次 · workspace_write`）与一键直达 `NodeGlassboxDialog` `gateway` 面板查看全部逐次调用，**绝不跨两次调用合并 `gatewayChecks`**；
    - **实时单条提示态与断线清理契约（严格隔离）**：
      - `useRunExecution.js` 中 `streamsByNode[nodeId].gate` 仅记录最近一次 `TOOL_GATE_PROGRESS` 帧（`{ gate, label, status, detail, tool }`），**严禁在前端把多条瞬态帧跨调用拼装成虚假的 6 关数组**；
      - 当 `RUN_EVENT` 收到该节点的 `TOOL_FINISHED` / `TOOL_REJECTED` / `MODEL_STARTED` / 运行终态事件时立即清理该节点的瞬态 `gate`；
      - **SSE 断线同步清理瞬态 `gate`（补齐既有 `stopTiming()` 盲区）**：`useRunExecution.js:175-187` 现有 `stopTiming()` 仅清理思考计时并保留了 `bucket.gate`；3C 明确要求在 SSE `onerror` 断线时**同步将各在途桶的 `gate` 置为 `null`（撤下失去时效的瞬态安检提示）**，避免断线期间陈旧瞬态提示长期钉死在画布与侧栏上，重连或轮询刷新统一交回落库 `gatewayChecks`；
    - **待审批卡片唯一权威源**：待审批提示条与 `ToolApprovalDrawer` 仅由 `['tool-approvals', runId]` 中 `status === 'PENDING'` 的真实记录驱动；裁决完成（`APPROVED` / `APPROVED_WITH_EDITED_ARGS` / `REJECTED` / `EXPIRED`）后立即退出待审态，**绝不以 `DYNAMIC_APPROVAL` 实时帧或落库检查作为“待审批”触发器**；
    - 灯条状态切换使用 `motion`（`m.*`）克制过渡，严格受根部 `<MotionConfig reducedMotion="user">` 管控。

#### 3. 可选不抢权「画布跟随执行」视角（`RunFlowGraph.jsx`）
- **交互控制**：在流程图画布工具条提供明确的开关按钮 **「跟随执行」**（`type="button"`、`aria-pressed={followActive}`、`data-testid="flow-follow-toggle"`），**解除后始终保持可点击重新开启，绝不置灰禁用**；
- **人机控制权边界（防误解除）**：
  - 仅在用户主动操作画布（React Flow `onMoveStart(event)` 且 **`event != null`**，即真实鼠标拖拽、滚轮缩放或触控手势；辅以 `programmaticMoveRef` 标记双保险）时自动解除跟随（`setFollowActive(false)`）；
  - **程序化 `fitView()` 与自动 `setCenter()` 绝不得误判为用户拖拽而解除跟随**；
- **克制触发时机（零抖动）**：
  - 仅当 `followActive === true` 且活跃目标节点 ID（按 `view.focus?.active?.[0]?.nodeId ?? runningNodeId` 派生）发生**真实节点切换**，或用户主动点击重新开启「跟随执行」时，调用一次 `setCenter(nodeCenterX, nodeCenterY, { zoom: currentZoom, duration })`（保留用户习惯的缩放倍率或在合理下限内微调，不强行重置整图视野）；
  - **单节点高频 `MODEL_DELTA` / `MODEL_REASONING_DELTA` / `TOOL_GATE_PROGRESS` 绝不触发 `setCenter` 或 `fitView`**；
- **减弱动效降级**：监听 `prefers-reduced-motion: reduce`，开启时 `fitView` 与 `setCenter` 强制 `duration: 0`。

#### 4. 双层性能优化：拓扑缓存防重排 + 节点级渲染隔离（闭环 M3）
严格拆清「布局不重算」与「无关节点不重绘」两项独立契约（二者不可混为一谈）：
- **布局层（修复 `RunFlowGraph.jsx:294` 轮询重排隐患）**：
  - 将 `positions = useMemo(...)` 的依赖从整个 `nodes`/`edges` 数组改为稳定**拓扑签名 `topologyKey`**（节点 ID 序列 + 有效边 `fromNodeId:toNodeId` 序列 + `width` + `height` + `gap`）；**只要拓扑不变，轮询状态刷新、计时推进、文本 delta 与安检进度期间 `dagre.layout` 调用次数 0 新增**；
- **节点组件层（修复 `RunDetailPage.jsx:682` 内联回调与 `FlowNode` 比较器缺口）**：
  - ① **稳定回调引用**：`RunDetailPage.jsx` 传给 `RunFlowGraph` 的 `onSelectNode`（以及 `RunFlowGraph` 内部 `handleSelect`）必须通过 `useCallback` / ref 保持恒定引用，绝不因父页面状态刷新传入新的内联函数而击穿 `FlowNode` 的 `React.memo`；
  - ② **精确比较新增微状态**：`FlowNode` 的 `React.memo` 显式比较器（`RunFlowGraph.jsx:205`）必须显式纳入新增的 **`liveGate`（比较 `gate / status / tool` 字段或保持按节点稳定引用）** 与 **`pendingApproval` 布尔态**，确保当且仅当受影响节点的 `liveGate` / `streaming` / 节点数据变化时**目标节点即时更新，而所有无关兄弟节点零重绘**；
  - 将 `FlowNode` 内蓝点脉冲与 `ReActSwimlane` 闪烁光标纳入 `@media (prefers-reduced-motion: reduce)` 停止动画规则。

### 4.2 3C 独立退出门禁

- **安检门 5 类必测情形（真实渲染回归）**：
  1. 同节点连续两次同名工具调用（如两次 `workspace_write`）：按各自 `call.id` 隔离展示，不跨调用混拼 `gatewayChecks`；
  2. 断线重连/刷新后仅靠落库 `nodeDetail.attempts[].tools[].trace.gatewayChecks` 完整还原安检状态，且 **SSE 断线瞬间撤下在途瞬态 `gate` 不残留**；
  3. **审批拒绝提前返回真实形状**（含 `PATH_WHITELIST=PASS → RISK_ASSESSMENT=HIGH → DYNAMIC_APPROVAL=DENY`，不含 `CANCEL_STATE`）：验证概要灯条将缺失槽位标为「未记录」而非显式 `SKIP`，且逐调用 `GatePipeline` 严格保持后端数组原序不重排；
  4. 明确 `SKIP`（无路径工具的 `PATH_WHITELIST`）与风险等级（`LOW`/`MEDIUM`/`HIGH`）及无证据中性态清晰区分，不误判为 `PASS`/`DENY`；
  5. 待审批（`PENDING`）转为已裁决（`APPROVED`/`REJECTED`）后待审提示立即退出，且收到 `DYNAMIC_APPROVAL` 实时帧或落库记录时绝不误触发“待审批”；
- **交接脉冲与双层性能 5 类必测情形**：
  1. 单入边且唯一上游为 **`COMPLETED`** 的实时 `HANDOFF_ACCEPTED` 触发对应边单次脉冲；一上游多下游（A→B / A→C）仅播目标边，绝不误播兄弟边；多上游汇入或无目标 `HANDOFF` 无法消歧时不播脉冲；**唯一上游为 `REUSED` 时收到下游实时 `HANDOFF_ACCEPTED` 不播脉冲（静态边与交接胶囊仍可用）**；
  2. **可靠水位分界专项回归（闭环 B1）**：构造「旧 REST 缓存（低 `lastEventSeq`）+ 多页（>200 条）延迟回放 + 实时帧交错 + 断线重建 `EventSource` + 取新鲜水位失败降级静默」，并**补充一对水位正反例（后端显式返回 `lastEventSeq: 0` 可正常启用脉冲；响应缺失或非法 `lastEventSeq` 后收到迟到历史交接仍播放 0 次）**，验证历史回放 0 次误播、同 `runSeq` 重叠帧不重播、新实时交接恰播 1 次；反思回边保持既有样式与点击行为；
  3. **真实接线双层性能回归（闭环 M3）**：通过 `RunDetailPage` → `RunFlowGraph` **真实接线**连续推送单节点 `TOOL_GATE_PROGRESS` 与 `MODEL_DELTA`，同时断言：① 目标节点及时渲染最新 `liveGate` 与流式态；② 无关兄弟 `FlowNode` 渲染计数 **0 新增**；③ `dagre.layout` 调用次数 **0 新增**；
  4. 程序化 `fitView()` / 自动 `setCenter()` 不误解除「跟随执行」；用户真实拖拽/缩放立即解除，且按钮保持可用并可一键重新开启；
  5. **`prefers-reduced-motion` 全链路降级**：覆盖 SVG 光点、`fitView`/`setCenter`（`duration: 0`）、安检灯条过渡与脉冲闪烁点；
- 前端五门禁与 0 硬编码色守卫全绿。

---

## 五、子阶段 3D · 跨运行全局「待我确认」只读聚合接口 `GET /api/inbox`

> **统筹定位**：3D 作为 Phase 3 收官子阶段（排在纯前端 `3A → 3B → 3C` 封板之后独立实施与验收），**零数据库迁表、零改动既有表结构与写接口**，一次性打通跨运行高危工具审批、运行信息补充与跨工作区 Git 交付审批的全局待办聚合，杜绝前端 N+1 扇出查询。

### 5.1 后端契约设计（零数据库迁表，严格闭环 B2）

1. **接口定义与认证边界**：
   - `GET /api/inbox?limit=20&offset=0`：只读 `GET`；经实码核查 [AuthenticationFilter.java](../../backend/src/main/java/dev/workbench/auth/AuthenticationFilter.java) 第 55–87 行，`/api/inbox` 既不在 `PUBLIC` 白名单也不在 `ADMIN_ONLY` 前缀，**天然受服务端会话强制认证且普通用户与管理员均可访问各自有权待办**（未登录返回 401 `AUTH_REQUIRED`，单机未初始化沿用本地模式）；
   - 分页参数：`limit` 默认 `20`、硬上限 `50`（`1..50`）；`offset ≥ 0`；非法参数返回 400；
   - 响应头附 `Cache-Control: no-store`，防止待办摘要被浏览器/代理缓存跨账号复用。
2. **B2 异构归属双路径鉴权与先过滤后计数架构**：
   ```mermaid
   flowchart TD
       REQ["GET /api/inbox (当前会话主体)"] --> A["路径 A · 任务/运行归属\nOwnershipService.readableTaskIds()\n空集短路 → 关联可见 runIds"]
       REQ --> B["路径 B · 工作区归属\nOwnershipService.readableWorkspaceIds()\n(对称实现 + canReadLegacy，空集短路)"]

       A --> Q1["tool_approval_requests\nrunId IN 可见 runIds\nAND status = PENDING\nAND run.status IN (PENDING, RUNNING, PAUSED)\nAND Java 精确判定 Instant.parse(expiresAt) > now"]
       A --> Q2["run_supplements\nrunId IN 可见 runIds\nAND status = OPEN\nAND run.status = BLOCKED\nAND run.stopCause = CHECK_FAILED"]
       B --> Q3["git_delivery_requests\nworkspaceId IN 可见 workspaceIds\nAND status = PENDING"]

       Q1 --> MERGE["合并已鉴权集合（零越权记录进入内存）\n统一映射时间源为 Instant"]
       Q2 --> MERGE
       Q3 --> MERGE
       MERGE --> COUNT["计算 totalCount 与 countsByType\n按 (Instant DESC, itemTypeRank ASC, id DESC) 排序\n截取 [offset, offset + limit]"]
       COUNT --> DTO["投影最小白名单 DTO 返回"]
   ```
   - **`OwnershipService.readableWorkspaceIds()` 对称补齐与空集短路**：完全复用 `readableTaskIds()` 的安全范式（单机未初始化时全部可见；初始化后仅返回 `canRead(ownerScopeKey)` 为真的工作区，以及 `auth.canReadLegacy()` 为真时的无归属历史工作区），在 `WorkspaceRepository` 补充对应只读查询方法，**不拉全表绕过归属**；当 `readableTaskIds()`、可见 `runIds` 或 `readableWorkspaceIds()` 为空列表时，**必须立即短路跳过对应 JPA `IN (:ids)` 查询**，防止 H2/PostgreSQL 空 `IN ()` SQL 语法异常；
   - **已处理 / 已过期 / 终态运行自动退出（对齐实码 `RunStatus`、`StopCause` 与 `TaskSupplementService` 契约，闭环 B2）**：
     - `TOOL_APPROVAL`：严格校验 `status == PENDING`、关联运行处于可交互活跃态（`RunStatus.canCancel()`，即 `PENDING` / `RUNNING` / `PAUSED`），**并在 Java 层用 `Instant.parse(expiresAt).isAfter(now)` 做精确时间过滤**（`expires_at` 为 `VARCHAR(40)` 存储的 `Instant.toString()`，整秒省略 `.000` 而 ASCII `'.'` < `'Z'`，严禁在 SQL 层直接做字符串大小比较，防止整秒边界误判）；
     - `SUPPLEMENT`：严格对齐 [TaskSupplementService.java](../../backend/src/main/java/dev/workbench/orchestration/TaskSupplementService.java#L112-L118) 写接口前置条件，在计数与分页之前同时要求 **`status == OPEN` 且 `run.status == RunStatus.BLOCKED` 且 `run.stopCause == StopCause.CHECK_FAILED`**（其他阻塞原因或终态运行的遗留 `OPEN` 行均不得进入列表与计数；提交时的 `taskVersion`、工作区授权与安全边界继续由原写接口独立复核）；
     - `GIT_DELIVERY`：严格筛选 `status == PENDING`（待人工审批；`APPROVED`/`REJECTED`/`STARTED`/`CONFIRMED`/`CONFLICT`/`UNKNOWN` 等已裁决或已进入执行阶段的记录立即退出待确认清单）。
   - **跨来源时间字段映射、精确排序与分页边界（闭环 M4）**：
     - 三类来源实体字段到 DTO `createdAt` 的精确映射：`TOOL_APPROVAL` 取 `ToolApprovalRequestEntity.requestedAt`，`SUPPLEMENT` 取 `RunSupplementEntity.createdAt`，`GIT_DELIVERY` 取 `GitDeliveryRequestEntity.createdAt`；
     - 归并排序**严禁直接按字符串字典序比较 ISO-8601 时间**，必须统一在 Java 层经 `Instant.parse(...)` 解析为精确时间戳后降序排列；当两条记录解析后的 `Instant` 完全相等时，按确定性跨类型顺序打破并列：**`itemTypeRank ASC`（`TOOL_APPROVAL → SUPPLEMENT → GIT_DELIVERY`）再按 `id DESC`**；
     - 采用 `offset / limit` 偏移分页（`limit` 默认 20、硬上限 50；`offset ≥ 0`），**“跨页不漏不重”的语义严格限定于底层数据集不变的静态快照下**（若两次分页请求间隙发生新审批入队或旧审批被裁决移除，窗口随最新活跃集自然刷新）。
3. **最小白名单响应 DTO（零敏感正文泄露）**：
   ```json
   {
     "schemaVersion": 1,
     "totalCount": 3,
     "countsByType": {
       "TOOL_APPROVAL": 1,
       "SUPPLEMENT": 1,
       "GIT_DELIVERY": 1
     },
     "limit": 20,
     "offset": 0,
     "hasMore": false,
     "items": [
       {
         "id": "uuid",
         "itemType": "TOOL_APPROVAL | SUPPLEMENT | GIT_DELIVERY",
         "resourceId": "uuid",
         "titleSummary": "脱敏截断后的简短标题摘要（≤ 120 字）",
         "status": "PENDING | OPEN",
         "riskLevel": "HIGH | MEDIUM | null",
         "createdAt": "2026-12-04T06:00:00Z",
         "expiresAt": "2026-12-04T06:05:00Z",
         "targetType": "RUN | WORKSPACE",
         "targetId": "runId | workspaceId",
         "targetRoute": "/runs/{runId} | /workspaces?id={workspaceId}"
       }
     ]
   }
   ```
   - **绝对禁止返回的字段**：`originalArgsJson`、`editedArgsJson`、`decisionReason`、补充答复正文/路径（`answerPath`）、完整敏感提问正文、Git `note` / `resultDetail` / `remoteUrl`，以及任何 5 类机密；
   - `titleSummary` 仅由服务端从白名单元数据组装（工具审批取「任务短标题 · 工具名」、补充取「任务短标题 · 原因码/脱敏摘要」、Git 交付取「工作区名 · `kind` → `target`」）并经过 `SensitiveDataMasker.mask(...)` 与长度截断；
   - 目标详情页与原有写接口继续独立执行完整鉴权、乐观锁与状态机复核，绝不信任收件箱跳链参数。

### 5.2 前端顶栏平滑升级与旧前端兼容

- 新增 `src/api/inbox.ts` 与 `['inbox']` React Query 查询（仅在已登录且标签页可见时按 `60s` 低频刷新，复用 `AuthGate` 既有的登出/换号清空全部非 `auth` 缓存机制，杜绝跨账号残留）；
- **`TopBar.jsx` 通知下拉双区协同与不重复计数规则**：
  - 下拉菜单清晰划分为独立双区：**区块 1 ·「待我确认」**（来自 `GET /api/inbox`，逐条展示高危工具审批 / 信息补充 / Git 交付审批，按 `inbox.totalCount` 展示本区总数）与 **区块 2 ·「需关注的任务」**（沿用既有 `attentionTasks.ts` 7 态任务分组与 8 条截断规则，按 `attention.totalCount` 展示本区总数）；
  - **绝不做跨粒度重复硬加**：同一阻塞运行既可能在区块 1 有具体审批/补充单、又可能在区块 2 处于待处理任务态，因此菜单头部如实分项展示两区计数（区块 1 为空时自动保持既有任务级文案兼容 `TopBar.test.tsx`），顶栏红点显隐口径为 `inboxTotal > 0 || attentionTotal > 0`；
  - 点击条目直达对应 `targetRoute`（`/runs/{runId}` 或 `/workspaces?id={workspaceId}`）；当 `/api/inbox` 请求失败时静默降级为纯任务级「需关注的任务」，不制造假告警；
- 后端保留 `/api/tasks` 等所有旧接口 100% 不变，未升级的旧前端完全兼容。

### 5.3 3D 独立退出门禁（前后端双门禁）

- **后端集成测试（必过）**：
  1. 双账号严格隔离：账号 A 的工具审批/补充/Git 交付对账号 B 返回 `totalCount = 0, items = []`，零计数侧信道；
  2. 历史 `LOCAL` 与无归属记录：未领取前普通用户与未领取管理员均不可见；管理员领取后仅领取管理员可见、普通用户仍不可见；
  3. 异构归属交叉场景：用户拥有任务 A 但无权访问工作区 B（或反之），只返回各自有权的条目；
  4. 生命周期退出与 `CHECK_FAILED` 正反例（闭环 B2）：
     - 审批批准/拒绝/自然过期（`expiresAt <= now`）、补充已应用或运行已取消、Git 交付批准/拒绝后，条目立即自动退出 `/api/inbox`；
     - **仅改变 `run.stopCause` 正反例**：构造两条 `status = OPEN` 且 `run.status = BLOCKED` 的补充记录，一条 `stopCause = CHECK_FAILED`、一条 `stopCause != CHECK_FAILED`（如 `HUMAN_REVIEW_REQUIRED` 或 `null`），同时断言 `items`、`countsByType.SUPPLEMENT` 与 `totalCount` 仅计入前者；
  5. 白名单字段脱敏校验：响应体绝不含 `originalArgsJson`、`editedArgsJson`、Git `note` 或敏感令牌原文；
  6. 确定性排序与静态快照分页边界（闭环 M4）：覆盖整秒（`...00Z`）与小数秒（`...00.500Z`）混排、相同 `Instant` 下三类条目按 `TOOL_APPROVAL → SUPPLEMENT → GIT_DELIVERY` 确定性并列排序、`limit` 上限收敛、非法参数 400、以及**数据集不变下的跨页不漏不重**；
- **前端回归与兼容**：顶栏角标与列表计数一致、换号清空 `['inbox']` 缓存、`/api/inbox` 失败时优雅降级不误报假告警；后端 Maven 测试与前端五门禁全绿。

---

## 六、主要风险台账与下一步 LLD 细化清单

### 6.1 风险台账与前置缓解

| 风险项 | 影响子阶段 | 实码证据与缓解措施 |
|---|---|---|
| **MUI CSS Variables 与 `alpha()` / CodeMirror 冲突** | 3A | `editorSetup.ts`（9 处）、`CommandPalette.tsx`（1 处）、`SplitPane.tsx`（1 处）存在 `alpha(theme.palette.*)`；3A 通过 `getResolvedTokens(resolvedMode)` 提供真实解析色 + CodeMirror `Compartment` 热切换，确保不报错且切主题不丢草稿与撤销栈 |
| **漏网 3 位 `#fff` 与浅底 `rgba(...)` 导致暗色白块** | 3A | 实码已检出 8 处 `#fff` 与 40 处 `rgb()/rgba()`；3A 同步清零并扩展静态守卫覆盖 3/6/8 位十六进制色，配合 11 路由真浏览器双主题走查 |
| **V8 架构图谱 323 处翻色误伤漂移守卫** | 3A | `builtInInventoryDrift.test.js` 校验源码路径、表名、`ToolKind`、ArchUnit 与图谱锚点；3A 严格仅替换视觉色值至 `src/theme/palettes.ts` 变量，零改动目录业务数据 |
| **Canvas 不识别 `var(--wb-*)` 导致图表变黑/无色** | 3B | ECharts Canvas `ctx.fillStyle` 无法解析 CSS 变量；3B 统一从 `getChartPalette(resolvedMode)` 读取解析后的真实色值并监听 `resolvedMode` 刷新 |
| **隐藏 Tab 初始化图表缩为 0×0 像素** | 3B | 运行页 `timeline` Tab 或监控切换存在初始隐藏挂载；`WorkbenchChartImpl` 在尺寸 `> 0` 后初始化并经 `ResizeObserver` 自动 `resize()`，真浏览器验收覆盖切回重绘 |
| **甘特图迁移 Canvas 后丢失键盘无障碍与单测句柄** | 3B | 同步提供与 Canvas 双向联动的键盘可访问 Span 聚焦列表（保留 `timeline-span-${kind}` / `data-span-id` / `Enter`/`Space`），兼容既有单测与无 `nodeId` 事件 |
| **后端 `RunEvent` 无 `fromNodeId` 与分页回放引发交接脉冲误播** | 3C | 采用「`connectionEpoch` + `onopen` 后拉取同运行新鲜 `executionView` 建立水位 + `pulsedRunSeqs` 去重 + 入度唯一且上游 `COMPLETED` 消歧」；屏蔽多页延迟回放、重连重叠与 `REUSED` 复用上游 |
| **画布 6 道安检门诱发 N+1、重排原序或断线残留瞬态 `gate`** | 3C | 画布节点零新增 API 请求；`NodeInspector` 概要槽缺失显示「未记录」不伪造 `SKIP`，逐调用 `GatePipeline` 保留后端原序；SSE 断线同步撤下瞬态 `gate`；稳定 `onSelectNode` + `FlowNode` 比较器纳入 `liveGate` 确保无关节点零重绘 |
| **3D 异构归属鉴权疏漏、非 `CHECK_FAILED` 误计或字符串时间错排** | 3D | 补齐 `OwnershipService.readableWorkspaceIds()` 与空集短路，两路先过滤再计数分页；补充单严格要求 `OPEN && BLOCKED && CHECK_FAILED`；`expiresAt` 与三源 `requestedAt`/`createdAt` 全部按 `Instant.parse` 精确判定与排序 |

### 6.2 各子阶段 LLD 开工前待锁定明细

本概要设计评审定稿后，按以下顺序逐子阶段编写 LLD、实施与独立封板：

1. **Step 3A LLD**：锁定 Light / Dark 完整色阶表与 WCAG AA 对比度校核表、全部 `--wb-*` CSS 变量清单、73 文件 4 组清零排期、CodeMirror `Compartment` 热切换与 `public/theme-init.js` 防闪白细节、以及扩展后的 3/6/8 位十六进制与静态浅底 `rgba(...)` 防反弹守卫正则与正反夹具；
2. **Step 3B LLD**：锁定 `echarts` 及 `zrender` 精确版本与许可证正文核验、按需注册组件清单、`charts` chunk 体积预算、受控 builder 与甘特 `renderItem` 图元白名单、`escapeEchartsRichText` / `sanitizeChartOption` 规则、三类图表逐项 option 映射与甘特图键盘可访问索引交互细节，以及真浏览器 200+ Span 与零外域网络请求验收方案；
3. **Step 3C LLD**：锁定 `connectionEpoch` + `onopen` 新鲜水位与 `pulsedRunSeqs` 去重状态机、`resolvePulseEdgeIds`（仅上游 `COMPLETED`、排除 `REUSED`）消歧规则、`GatewayLightsBar` 概要槽（「未记录」vs 显式 `SKIP`）与 `GatePipeline` 后端原序规范、`checkExplanations.js` 补全词条、SSE 断线清理瞬态 `gate`、不抢权「跟随执行」事件判定，以及 `topologyKey` + 稳定回调 + `FlowNode` 比较器隔离实现细节；
4. **Step 3D LLD**：锁定 `GET /api/inbox` 精确仓储查询方法（含空集短路与 H2/PostgreSQL 兼容性）、三类条目的活跃状态谓词（含 `OPEN && BLOCKED && CHECK_FAILED` 与 `Instant.parse(expiresAt)`）、三源时间映射与 `Instant` 并列排序、脱敏摘要模板、静态快照分页边界以及顶栏双区（`待我确认` + `需关注的任务`）不重复计数展示契约。
