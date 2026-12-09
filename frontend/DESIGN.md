# 前端工程与视觉设计红线（V9 · Phase 0 基线 + InsideAgent M1 演进）

> **文档定位**：`frontend/user-workbench` 的工程与视觉红线，是 [V9 概要设计](../docs/概要设计/V9_前端现代化体验重构与开源组件升级_概要设计.md) §1.4、§2.3 ~ §2.5、§3.2、§5.1 的可执行落地版本，并按 InsideAgent M1 封板结果增量演进（见第 8 章）。
> **强制力**：Phase 1 ~ Phase 4 的任何 AI 或人工改动都必须先满足本文；与本文冲突的实现方案一律不进入主干。
> **自动化**：本文第 4、5 章的核心红线由 [`src/test/frontendGuardrails.test.js`](user-workbench/src/test/frontendGuardrails.test.js) 静态守卫与五门禁强制校验，不依赖人工自觉。

---

## 1. 三层信息披露原则（L1 / L2 / L3）

所有面向用户的页面必须能说清自己属于哪一层，并遵守“默认收口、按需展开”的单一默认层规则。

| 层级 | 面向对象 | 默认状态 | 内容边界 | 明确禁止 |
|---|---|---|---|---|
| **L1 简洁使用** | 普通用户、高频日常 | 各页面唯一默认层 | 一句话发起、结果与交付、当前进度、失败人话诊断、主动作 | 原始 Prompt、JSON Schema、原始 Trace、断点、预算细项 |
| **L2 过程透视** | 进阶用户、过程核查 | 按需展开 | 流程图、思考折叠块、6 道安检门、权限漏斗、省 Token 摘要、交接对照 | 原始信封 JSON、完整 `fullResult`、毫秒级全量回放 |
| **L3 工程调试** | 开发者、架构师、评测 | 折叠或专题页 | 原始 `requestMessages`/工具 Schema、全量事件回放、断点、OTel/GlassBox、ECharts 大盘、检查点分叉 | 不得作为任何页面的默认视野 |

### 1.1 硬性规则

1. **不得删除既有能力**：L1/L2/L3 只是“默认收口”，任何玻璃盒透明能力与工程功能都必须保留可达路径，不得为了简化而删除。
2. **首页极速发起层常显工作区风险**：`/` 默认只呈现「一句话目标 + 场景/模型/工作区快捷入口 + 免密钥剧本 + 整理想法/开始运行」；**一旦选定工作区，必须常显「工作区名 + 当前有效读写模式（只读 / 可写）+ 授权范围摘要」**，不得把写权限与授权范围折叠进高级面板隐藏。
3. **高级参数默认折叠**：工作区细粒度目录/文件/排除授权、记忆细项、多维预算（轮次/工具/秒数/Token/费用/角色/节点）、约束与验收标准统一收口为默认折叠的「高级调整」面板，并显示“已改项数量”徽标。
4. **折叠不丢状态**：高级面板展开/收起不得丢失草稿或提交载荷；提交校验因细粒度授权不完整失败时，必须自动展开并聚焦对应字段。
5. **深链一次性切档**：通过既有深链（`?node=` / `?nodeId=` / `?glassbox=` 等）进入时，随该次导航一次性切到能呈现目标内容的档位并定位高亮；**不覆盖用户本地记忆偏好，不被后续 SSE 刷新夺回视角**。
6. **术语人话优先**：主界面一级文案使用人话（如「执行步骤图」「操作安全检查」「权限清单（允许/已禁止）」「步骤交接单」「长文自动瘦身」），专业术语保留在 Tooltip 或 L3 面板。

---

## 2. 反 AI 味与现代桌面审美红线

工作台是**高密度专业工具**，不是营销落地页。以下为否决项，出现即退回：

1. **严禁紫蓝渐变色**：不得把 `#6366F1 → #8B5CF6`、`#7C3AED → #3B82F6` 一类紫蓝渐变用于主按钮、标题、边框或背景装饰。
2. **严禁无意义发光与光晕**：不得使用大面积 `box-shadow` 霓虹光、玻璃拟态模糊背景、粒子/星云背景图制造“科技感”。
3. **严禁大留白营销式卡片**：不得使用巨大主标题 + 三列图标卖点 + 大面积空白的落地页结构；首要目标是桌面端一屏内完成主任务。
4. **严禁重复手搓已有开源轮子**：代码编辑器、语法高亮、Markdown 渲染、图表、虚拟列表、命令面板、可拖拽分屏、通知堆叠、弹簧动效、图标一律使用第 3 章指定开源组件。
5. **严禁 emoji 充当图标**、AI 生成插画占位、无意义装饰性手绘 SVG。

### 2.1 现代桌面审美基线

- **几何**：按钮/菜单项/Toggle 圆角 `8px`，卡片 `10px ~ 12px`，弹窗 `14px`；禁止全局 `borderRadius: 9999` 大胶囊。
- **层次**：优先 1px 语义边框 + 极浅背景分层，不靠重投影堆叠阴影。
- **数字**：耗时、Token、费用、百分比统一 `font-variant-numeric: tabular-nums`。
- **密度**：桌面端信息密度优先；窄屏（`< 1024px`）保持既有抽屉与焦点归还，不做两套交互语义。
- **图标**：新代码统一 `lucide-react`；既有页面渐进迁移，不强行全仓替换。

---

## 3. 第三方开源组件：优先复用 + 统一薄封装

### 3.1 封装边界（硬约束）

> **业务页禁止直接 `import` 第 3.2 节列出的底层库**。所有第三方交互库必须经 `src/components/` 薄封装后对外暴露；封装层负责主题令牌接入、`React.lazy` 动态导入、错误降级与可访问性契约。

### 3.2 准入清单（能力域 → 组件 → 封装入口）

| 能力域 | 选定开源组件 | 唯一封装入口 | 禁止事项 |
|---|---|---|---|
| 代码编辑 / 补丁 / Diff | CodeMirror 6（`@uiw/react-codemirror` + `@codemirror/merge`） | `src/components/CodeEditor.tsx`、`src/components/CodeDiffViewer.tsx` | 禁止在业务页直连 CM6 API；禁止远程加载语言包 |
| Markdown 渲染 | `react-markdown` + `remark-gfm` + 纯 React HAST 高亮 | `src/components/MarkdownView.tsx` | **禁止 `rehype-raw`**；禁止 HTML 字符串渲染 |
| 图表 / 雷达 / 甘特 | `echarts/core`（按需树摇） | `src/components/WorkbenchChart.tsx` | 禁止 HTML 字符串 `tooltip.formatter`；禁止外部图片资源 |
| 命令面板 | `cmdk` | `src/components/CommandPalette.tsx` | 禁止落盘业务正文；禁止跨账号残留缓存 |
| 微动效 | `motion`（`LazyMotion`） | `src/components/MotionProvider.tsx` + `motionPresets` | 禁止高频 SSE 文本区挂重动画 |
| 分屏 | `react-resizable-panels` | `src/components/SplitPane.tsx` | 禁止绕过窄屏抽屉回退 |
| 虚拟列表 | `@tanstack/react-virtual` | 仅 `src/components/VirtualList.*` 内部 | 禁止改变既有 `rowHeight` 调用契约 |
| 通知 | `sonner` | 仅 `src/components/ToastProvider.*` 内部 | 禁止改变 `useToast()` 对外签名 |

### 3.3 引入准入

1. **许可证**：优选 MIT / Apache-2.0；ISC / BSD-3-Clause 等同等宽松协议须在对应阶段逐包核验许可证正文与随包声明后登记；**严禁 GPL / AGPL / 商业受限许可**。
2. **版本**：引入前核验 React 19 peer 范围与实际安装版本，登记到阶段 LLD。
3. **打包**：全部资源本地打入 Vite `dist/`；`React.lazy` 动态导入 + 独立 chunk；首屏 `/` 不得加载 `editor` / `charts` chunk。
4. **禁止手搓清单**：上述能力禁止自行实现（含“轻量版”手写正则 Markdown、手写 SVG 图表、手写虚拟滚动、手写拖拽分屏）。

---

## 4. 不可信内容渲染与离线安全（B1）—— 零容忍

模型与工具输出、MCP 返回、文件内容、用户上传一律视为**不可信内容**。

### 4.1 HTML 注入

- **全仓严禁 `dangerouslySetInnerHTML`**，无任何例外（含“已清洗”场景）。
- **全仓严禁 `rehype-raw`** 或任何把 Markdown 原生 HTML 重新解析为 DOM 的等价路径。
- 语法高亮只允许“源码 → HAST → React 元素”链路，最终落地为真实 React 虚拟 DOM 节点。

### 4.2 严格区分「用户点击外链」与「自动子资源」

| 类型 | 规则 |
|---|---|
| **用户点击的外链（`<a>`）** | 仅允许 `http:` / `https:` / `mailto:` 与站内 `#/` 路由；统一 `rel="noopener noreferrer"` + `target="_blank"`；屏蔽 `javascript:` / `data:` / `vbscript:` |
| **Markdown 远程图片** | **默认不自动加载**，渲染安全占位与“点击后手动打开”提示；`data:` 图片同样不自动渲染 |
| **代码高亮语言/主题** | 仅使用本地打包的白名单语言与主题；未知语言或语言包异常一律**安全回退纯文本**并保留一键复制；禁止按未知语言名远程拉取语法或 WASM |
| **图表 Tooltip** | 强制 `tooltip.renderMode = 'richText'` 文本型 Tooltip；禁止 HTML 字符串 `formatter`；对不可信标签转义 `{...}` 富文本标记并禁用外部图片引用 |

**判定口径**：仅打开页面、仅展开输出、仅滚动浏览，**不得产生任何外域网络请求**；外域请求只允许由用户显式点击触发。

### 4.3 绝对零外网 CDN

- 编辑器、高亮语言包、图表引擎、图标、字体回退必须全部本地打包，**严禁运行时访问外网 CDN**。
- `index.html` 不得出现外网 CDN `<script>` / `<link>`；字体使用系统字体栈。
- 禁止通过 `@import url(https://...)`、`fetch`、动态 `<script>` 注入等方式绕过。

---

## 5. 编码、类型与主题规范

1. **类型**：新增独立文件一律使用 `.ts` / `.tsx` 的**函数组件**；禁止新增 class 组件。既有 `.jsx` 仅在小修时**不强制**整文件转 TS（避免无意义整文件 Diff）。
2. **色值**：
   - **严禁新增任何硬编码 `#xxxxxx` 十六进制色值**；必须使用主题语义令牌（`var(--wb-*)` / `googleTokens.*`）。
   - `src/theme/**` 是唯一允许定义具体色彩的地方；`src/theme/**` 之外的既有色值按守卫基线**只减不增**，Phase 3A 统一清零。
   - 禁止用 `rgb()` / `rgba()` / 具名色绕过十六进制守卫来表达静态品牌色；动态透明度请走主题令牌。
3. **国际化**：`zh-CN.json` 与 `en-US.json` 键集合必须严格 1:1；新增文案必须同时补齐两个键；禁止在可见文案里硬编码中文或英文（日志与内部错误信息除外）。
4. **动效**：统一响应 `prefers-reduced-motion`；尊重 `prefers-color-scheme`；禁止高频 SSE 流式文本逐字动画。
5. **可访问性**：所有交互必须键盘可达、关闭后焦点归还触发元素；Canvas 图表必须提供等价的键盘聚焦与节点定位入口。
6. **编码与路径**：文档与注释使用简体中文，UTF-8 无 BOM + LF；脚本与基线中的相对路径统一使用 `/` 正斜杠，保证 Windows 与 Linux 结果一致。
7. **机密**：严禁在源码、文档、测试夹具中写入任何密钥、令牌、用户隐私或本地运行数据。

---

## 6. 自动化守卫与门禁

### 6.1 守卫清单

守卫实现：[`src/test/frontendGuardrails.test.js`](user-workbench/src/test/frontendGuardrails.test.js)；色值基线：[`src/test/hardcodedColorBaseline.json`](user-workbench/src/test/hardcodedColorBaseline.json)。

| 守卫 | 扫描范围 | 断言 |
|---|---|---|
| 零 XSS 危险入口 | `src/**/*.{js,jsx,ts,tsx}`，排除 `*.test.*` 与 `src/test/**` | 0 处 `dangerouslySetInnerHTML`、0 处 `rehype-raw` |
| 零外网 CDN | 同上 + `index.html` | 0 处外网 CDN 硬编码 URL |
| 中英 i18n 1:1 | `src/i18n/locales/*.json` | 键集合完全一致 |
| 硬编码色值防反弹 | `src/**/*.{js,jsx,ts,tsx}`，排除 `src/theme/**`、`*.test.*`、`src/test/**` | ① 按文件计数只减不增，未登记新文件为 0；② 违规行指纹多重集（`file + 归一化行`）不超基线频次 |

### 6.2 违规处理流程

1. 守卫失败时**先改代码**，不允许通过放宽断言、扩大排除范围或注释掉用例来“通过”。
2. 硬编码色值只允许**向下收缩**基线（清理后重新生成基线）；如需新增基线条目，必须在评审中说明理由，且 Phase 3A 之后基线必须为 0。
3. 新增守卫规则必须同时提供**正反自测夹具**（合规输入通过 + 违规输入报错），防止守卫空转。

### 6.3 阶段门禁

在 `frontend/user-workbench` 下依次全绿：

```powershell
npm run format:check
npm run lint      # 必须真实覆盖 .ts/.tsx（含 react-hooks 与未用变量检查）
npm run typecheck
npm test
npm run build
```

---

## 7. 阶段边界（防越界）

- **Phase 0**：只落地本文档、静态守卫、TS/TSX Lint 覆盖与色值基线；**零后端改动、零数据库迁移、零 UI/布局/路由/业务逻辑改动**，不提前安装 Phase 2/3 业务依赖，不建空壳占位组件。
- **Phase 1 ~ Phase 3**：在本文约束内实施；引入任何第 3.2 节组件时必须先落封装层再改业务页。
- **Phase 3A 之后**：`src/theme/**` 之外的硬编码色值基线必须收缩为 0。

---

## 8. InsideAgent M1 液态玻璃演进（覆盖 §2、§1 的明确例外）

本节按 InsideAgent M1 封板结论**有条件覆盖**第 2 章的部分旧禁令；未列出的条款继续有效。

1. **允许的材料**：仅允许在**悬浮 Dock、灵动岛、右侧浮空检视片、轻浮层**四类容器上使用克制的 Apple Liquid Glass。**严禁**用于高频 SSE 流式正文区（该区域 `backdrop-filter` 恒为 `none`），严禁霓虹渐变、彩色光晕与粒子背景。
2. **唯一声明位置**：全部玻璃表面、高光、描边与模糊半径只能定义在 `src/theme/palettes.ts`（语义值）与 `src/theme/workbenchTheme.ts`（`.ia-glass` / `.ia-glass-subtle` 类）。业务组件**只允许**消费 `var(--ia-*)` / `var(--wb-*)`，不得内联 `rgba(...)`、`backdrop-filter` 数值或十六进制色值；`frontendGuardrails.test.js` 的「零硬编码色 + 零近白 `rgba`」守卫 100% 保留。
3. **双轨令牌**：`tokenDeclarations(mode)` 同时输出 `--wb-*` 与 `--ia-*`（Porcelain Light / Obsidian Dark），两套变量同源同值。新组件统一消费 `--ia-*`；旧页面继续消费 `--wb-*`，零破坏换肤。
4. **可访问性降级**：`MuiCssBaseline` 内必须声明 `@media (prefers-reduced-transparency: reduce)`，自动把玻璃底切为 `var(--ia-surface-glass-solid)` 并设置 `backdrop-filter: none`；同时尊重 `prefers-reduced-motion`。
5. **圆角层级**：灵动岛 `22px`、卡片 `16px`、晶片 `12px`、输入/次按钮 `10px`；仅筛选胶囊与 Dock 端点允许 `9999px`。
6. **响应式断点**：`>=760px` 左侧 `56px` 悬浮玻璃 Dock；`<=759px` 底部 `54px` 五标签玻璃栏；右侧检视片在桌面端恒定位、永不掉底。
7. **对比度**：正文 `>= 4.5:1`、图形/边框 `>= 3:1`，由 `src/theme/palettes.contrast.test.ts` 对双主题逐对断言，并新增 CTA/降级不透明底的 AA 断言。
