# V9 Phase 2 · 核心交互与开源专业组件换血 · 概要设计（v1.1 定稿）

> **文档类型**：阶段概要设计（Phase 2 High-Level Design，承接 [V9 前端总概要设计](V9_前端现代化体验重构与开源组件升级_概要设计.md) §3.4，指导 2A / 2B / 2C / 2D 四个子阶段的逐阶段细化（LLD）与分批交付）  
> **适用范围**：`frontend/user-workbench`（**零后端改动、零数据库迁移**）  
> **代码基线**：`master @ 029f944` + 已终审通过待封板的 Phase 1 工作区（74 测试文件 / 420 用例全绿、构建 7.92s、i18n `2351 : 2351`、硬编码色值 `798 处 / 76 文件`）  
> **修订记录**：
> - `v1.0`：基于全量前后端实码盘点起草 Phase 2 四子阶段架构、封装边界与退出门禁；
> - `v1.1`：关闭首轮评审 B1 + M1~M5 + 2 项 Minor（修正 `WorkspaceService.FileContent` 真实 DTO 无 `path` 的存量缺陷并按请求绑定 `workspaceId + path` 快照；补齐交付撤权 403 与摘要变化双失败路径及合法空文件；改写 CommonMark 行级围栏判定与高亮断言口径；限定命令面板管理员命令可见性、保活 `client.js` 瞬态 401 恢复并先清旧缓存再发布新身份；收口思考时长/手动偏好证据边界与整份载荷截断文案；明确 `RunReplayPanel` 动态行高去定高与 `getKey` 跟踪；统一四批顺序口径、`/?new=1` 复用与 `main#workspace` `tabIndex={-1}`）。
> **上位红线**：
> - [V9 前端现代化体验重构与开源组件升级 · 总概要设计（v1.4 定稿）](V9_前端现代化体验重构与开源组件升级_概要设计.md)
> - [前端工程与视觉设计红线（DESIGN.md）](../../frontend/DESIGN.md)
> - [代码开发规范](../开发规范/代码开发规范.md)

---

## 一、定位、目标与严格边界

### 1.1 阶段目标

Phase 0 已落齐静态防退化守卫与 TS/TSX Lint，Phase 1 已完成导航重组、首页分层、运行页三档视角（L1/L2/L3）与高价值能力浮出。**Phase 2 的核心任务是用成熟的宽松协议开源组件，系统替换工作台内 5 处手搓基础轮子，并补齐现代桌面工作台交互体验**：

1. **2A · 代码编辑与差异阅读**：用 CodeMirror 6（`@uiw/react-codemirror` + `@codemirror/merge`）替换原生 `<TextField multiline>`、纯文本 `<pre>` 补丁展示与纯文本交付文件预览弹窗；
2. **2B · 安全现代 Markdown**：用 `react-markdown` + `remark-gfm` + 纯 React HAST 高亮替换 316 行手写正则 `MarkdownView.jsx`，彻底闭环 B1 不可信内容安全与零外域静默请求；
3. **2C · 桌面级工作台交互套件**：落地 `react-resizable-panels` 可拖拽分屏、`cmdk` 全局命令面板、`sonner` 阻尼堆叠通知、`motion`（`LazyMotion`）克制动效（三档视角/Tab 滑动指示条 + AI 思考折叠块）与 `lucide-react` 增量细线条图标；
4. **2D · 动态行高虚拟列表**：用 `@tanstack/react-virtual` 升级 `VirtualList`，在 100% 兼容固定行高调用方的前提下支持动态行高展开与稳定滚动。

### 1.2 不可逾越的红线与「明确不做」清单

| 维度 | Phase 2 强制红线 | 明确不做（留给后续阶段，严禁越界） |
|---|---|---|
| **前后端边界** | **零后端改动、零数据库迁移**；100% 复用既有 REST API 与 SSE 协议 | 不新增 `GET /api/inbox`（留 Phase 3D）；不新增文件双版本后端接口 |
| **安全红线（B1 / B2）** | 生产源码零 `dangerouslySetInnerHTML`、零 `rehype-raw`、零外网 CDN URL；Markdown 远程图片零自动加载；命令面板严禁落盘业务正文、严禁暴露 5 类机密，并补齐 401/换号清缓存 | 不实现后端级收件箱鉴权（留 Phase 3D） |
| **视觉与色值** | 新增与重写文件**零硬编码 `#xxxxxx` 色值**，全部使用 MUI 主题语义色或 `googleTokens.*`；既有多重集守卫只减不增 | 不在 Phase 2 引入 Dark/Light 双主题切换器或清零存量 798 处色值（留 Phase 3A）；`CommandPalette` 不提前挂「切换深浅主题」假命令 |
| **图表与画布** | 不引入 ECharts；不改写 `RunFlowGraph` 的 Dagre 布局或安检灯条/交接光点 | 监控/雷达/甘特图表迁移留 Phase 3B；画布 6 道安检门状态灯条、交接边光点与智能跟随留 Phase 3C |
| **封装与类型** | 第三方交互库**全部经 `src/components/` 薄封装暴露**，业务页禁止直连底层库；所有新增及原地演进文件一律 `.ts`/`.tsx` 函数组件；中英 i18n 严格 1:1 | 不借机把 `RunDetailPage.jsx` / `NodeInspector.jsx` 整文件强转 TS 或大拆结构（留 Phase 4B） |
| **首屏性能** | 通过 `React.lazy` + `vite.config.js` `manualChunks` 拆分 `editor` / `markdown` 独立 chunk，**首屏 `/` 不拉取 `editor` chunk** | 不引入 Monaco Editor 或重型 WASM 语法高亮运行时 |

### 1.3 推荐分批实施路线（4 个独立可封板子阶段）

Phase 2 涉及 8~10 个新增 npm 生产依赖与 15+ 处核心交互改造，若合并为单一超大批次，极易产生 React 19 peer 冲突、jsdom 兼容排查困难与回归面膨胀。**本设计明确将 Phase 2 拆分为 4 个顺序衔接、各自独立过五门禁与评审的子阶段**：

```mermaid
flowchart LR
    P2A["Step 2A · 代码编辑与三态差异\nCodeMirror 6 + MergeView\n独立 editor chunk + 3 处业务入口"]
    P2B["Step 2B · 安全现代 Markdown\nreact-markdown + refractor HAST\n闭环 B1 零外域静默请求"]
    P2C["Step 2C · 桌面级交互套件\nSplitPane + CommandPalette + sonner\n+ LazyMotion 指示条 & AI 思考折叠块"]
    P2D["Step 2D · 动态行高虚拟列表\n@tanstack/react-virtual\n兼容固定行高 + 动态展开稳定滚动"]

    P2A --> P2B --> P2C --> P2D
```

> **统一发布口径**：Phase 2 严格按 **`2A → 2B → 2C → 2D` 顺序逐子阶段立项（LLD）、装包、编码与五门禁封板**，无跨阶段反向依赖：
> ① `2A` 先把 `WorkspaceFileEditor` 升级为代码编辑器并接入只读候选列表，`2C` 再以 `SplitPane` 为 `RunDetailPage` 与 `WorkspaceFileEditor` 叠加可拖拽分屏，零返工；
> ② `2B` 独立闭环 B1 不可信渲染与流式围栏退化，并为 `2C` 实时/落库文本展示打底；
> ③ `2D` 最后独立收口动态行高虚拟列表与真实回放行改写。

---

## 二、开源依赖治理、薄封装边界与分包架构

### 2.1 候选开源依赖与封装入口总表

依据 `DESIGN.md §3`，依赖引入严格区分 **「装包前准入核验（LLD）」** 与 **「装包后实测门禁（子阶段封板）」**：
- **装包前核验（进入编码前必须完成）**：① 逐包及传递依赖许可证为宽松协议（优选 MIT / Apache-2.0；ISC / BSD-3-Clause 须核验正文登记，严禁 GPL/AGPL/受限协议）；② 核对 `React 19.1` peer 依赖范围（无强制 `--legacy-peer-deps` 隐患）；
- **装包后实测门禁（纳入各子阶段退出门禁）**：① 全部资源本地打入 Vite `dist/`，零外网 CDN 与零运行时远程拉取语言/WASM；② 真实组件挂载、jsdom 单测稳定性、独立 chunk 实测 gzip 体积与最终入口依赖图/浏览器网络记录核验。

| 子阶段 | 候选 npm 包（LLD 装包时锁定精确版本） | 预期协议 | 唯一薄封装入口（`src/components/`） | 业务页调用约束 |
|---|---|---|---|---|
| **2A** | `@uiw/react-codemirror`、`@codemirror/view`、`@codemirror/state`、`@codemirror/language`、`@codemirror/merge`、本地精简语言包（如 `lang-javascript`/`lang-java`/`lang-python`/`lang-json`/`lang-markdown`/`lang-html`/`lang-css`/`lang-sql`/`lang-yaml`/`lang-xml`） | MIT | `CodeEditor.tsx`、`CodeDiffViewer.tsx` | 业务页只传 `value/path/readOnly/onChange` 或 `patch` / `original+modified`，禁止直接 `import` `@codemirror/*` |
| **2B** | `react-markdown`、`remark-gfm`、`refractor`（零 WASM 纯 JS）、`hast-util-to-jsx-runtime` | MIT | `MarkdownView.tsx`（原地升级 `MarkdownView.jsx`） | 100% 保持 `text / maxHeight / dense` 既有契约，新增可选 `streaming` |
| **2C** | `react-resizable-panels` | MIT | `SplitPane.tsx` | 业务页不直连 panel 底层状态，统一走持久化 key 与越界回退 |
| **2C** | `cmdk` | MIT | `CommandPalette.tsx` | 挂载于 `WorkbenchShell`，禁止业务页私建命令弹窗 |
| **2C** | `sonner` | MIT | `ToastProvider.tsx`（原地升级 `ToastProvider.jsx`） | `useToast()` 与 `useToastMessage.ts` 签名零变更 |
| **2C** | `motion`、`lucide-react` | MIT / ISC | `MotionProvider.tsx`、`motionPresets.ts`、`ReasoningCollapsible.tsx` | 根部统一 `LazyMotion(domAnimation, strict)` + `<MotionConfig reducedMotion="user">`；业务页禁止直连全量 `motion` |
| **2D** | `@tanstack/react-virtual` | MIT | `VirtualList.tsx`（原地升级 `VirtualList.jsx`） | 100% 保持固定行高既有 Props 与 ARIA/测试属性兼容 |

### 2.2 动态导入与 Vite 分包架构

`vite.config.js` 现有 `manualChunks` 包含 `react`、`mui`、`flow`、`query` 四组。Phase 2 必须坚持 **「动态导入保障按需加载 + `manualChunks` 保障产物归组」** 双约束：

1. **`editor` 独立 chunk（2A）**：
   - `CodeEditor.tsx` 与 `CodeDiffViewer.tsx` 内部通过 `React.lazy(() => import('./CodeEditorImpl'))` / `React.lazy(() => import('./CodeDiffViewerImpl'))` 异步加载 CodeMirror 6 与本地语言包，配合轻骨架加载占位与错误回退（加载失败时退化为等宽 `<pre>` / 只读文本并给出提示）；
   - `vite.config.js` 新增 `editor` 手动分包，归拢 `@uiw/react-codemirror` 与 `@codemirror/*`；
   - **硬验收**：访问首页 `/` 时，首屏网络请求与 `index` 入口静态依赖图中**不得出现 `editor` chunk**。
2. **`markdown` 独立 chunk（2B）**：
   - 经 `vite.config.js` 归拢 `react-markdown`、`remark-gfm`、`refractor` 及相关 `unist/mdast/hast` 依赖至独立 `markdown` chunk；
   - 当前静态分析 `HomePage` 未直接引用 `MarkdownView`（4 处生产调用均位于运行页子组件），但是否彻底不随首页入口加载，**不以静态推断代替验收，最终统一以 Vite 构建产物入口依赖图及首页实测网络记录为准**（确保 `/` 首屏不拉取 `editor` 与 `markdown` chunk）。
3. **测试环境 jsdom 兼容基座（`src/test/setup.js`）**：
   - 现有 `setup.js` 仅提供最小 `ResizeObserver` stub；
   - Phase 2 按子阶段按需补充最小浏览器 API 兜底（严禁侵入生产代码）：
     - 2A：如 CodeMirror 6 在 jsdom 中调用 `Range.prototype.getClientRects` / `getBoundingClientRect` 报错，在 `setup.js` 补最小无害回退并在 2A LLD 记录实测结论；
     - 2C：`sonner` 与 `motion` 依赖 `window.matchMedia`，在 `setup.js` 补可控的 `matchMedia` stub（便于单测切换 `prefers-reduced-motion: reduce` 验证动效降级）；
     - 2D：`@tanstack/react-virtual` 在 jsdom 容器尺寸为 0 时通过 `initialRect` 回退至 `height` prop，确保滚动窗口测试稳定。

---

## 三、子阶段 2A · 代码编辑、补丁展示与并排 Diff（CodeMirror 6）

### 3.1 实码盘点与后端契约核验

经核查后端与前端实码，2A 全部依赖以下**已存在的真实接口与字段**（零后端改动）：

| 业务入口 | 真实 API / 数据源 | 真实返回契约与安全约束 |
|---|---|---|
| **工作区文件候选** | `GET /api/workspaces/{id}/files?keyword=`（`workspacesApi.files`） | `WorkspaceFileCatalog.Candidates { paths: string[], truncated: boolean }`，上限 100 条 Git 已跟踪路径；`Cache-Control: no-store`；**仅列路径，绝不授予 Agent 写权限** |
| **工作区文件读写** | `GET /api/workspaces/{id}/file?path=` / `PUT /api/workspaces/{id}/file`（`workspacesApi.readFile` / `writeFile`） | **真实 DTO 仅为 `WorkspaceService.FileContent(String content, String sha256)`（不含 `path`！）**；`PUT /file` 仅允许编辑**符合后端校验的现有文件**（常规文件且 `≤ 1MB`），提交 `{ path, expectedHash, content }` 由服务端核对 SHA-256 乐观锁；新建文件另有独立端点 `POST /api/workspaces/{id}/file`，不属于本编辑器能力 |
| **工作区变更审查** | `GET /api/workspaces/{id}/status`（`useWorkspaceStatus`） | `status.data.diff` 为统一补丁字符串（`git diff` 输出），无双版本原文 |
| **运行交付文件预览** | `GET /api/runs/{id}/delivery/files?path=`（`runsApi.deliveryFile`） | `DeliveryFile { path, receiptSha256, currentSha256, currentMatches, content, nodeLabel }`；存在两条不同失败路径：① 文件内容变化时返回 200 且 `currentMatches=false, content=null`；② 文件授权已撤销时即使内容与摘要未变也直接返回 **403**；另有合法空文件场景 `currentMatches=true, content=""` |

### 3.2 统一薄封装设计

1. **`src/components/CodeEditor.tsx`**：
   - **Props 契约**：`value: string`、`path?: string`、`language?: string`、`readOnly?: boolean`、`onChange?: (next: string) => void`、`minHeight?: number | string`、`maxHeight?: number | string`、`placeholder?: string`、`ariaLabel?: string`、`showCopy?: boolean`、`testId?: string`。
   - **语言识别与安全退化**：内置纯本地扩展名映射表（`.js/.jsx/.ts/.tsx`、`.java`、`.py`、`.json`、`.md`、`.html`、`.css`、`.sql`、`.yml/.yaml`、`.xml`）；**未知扩展名或空路径一律安全回退纯文本**，绝不按文件名远程下载语法包。
   - **能力集**：行号、代码折叠、括号匹配、内置搜索（`Ctrl+F`）、一键复制按钮（带已复制反馈）、只读/可编辑双态、全部走主题语义令牌（无硬编码 `#xxxxxx`）。
   - **大文件保护**：超长单文件（阈值在 2A LLD 锁定，如 `> 300 KB` 或 `> 10,000` 行）自动关闭重型高亮回退纯文本模式并提示，防止编辑器主线程卡顿。
2. **`src/components/CodeDiffViewer.tsx`**：
   - **严格区分两种真实输入形态（绝不造假凑双版本）**：
     - **`mode="patch"`（统一补丁高亮只读模式）**：接收 `patch: string`，本地按 unified diff 语法（`diff --git` / `@@` / `+` / `-`）着色与行号只读呈现，支持折叠文件块与一键复制；空补丁呈现语义空态。
     - **`mode="side-by-side"`（真实双版本并排 Diff 模式）**：基于 `@codemirror/merge`（`MergeView`），接收 `original: string`、`modified: string`、`path?: string`、`originalLabel?: string`、`modifiedLabel?: string`、`readOnly?: boolean`。**仅当调用方同时持有两份真实授权/已知原文时启用**；任一侧缺失时显式退化为单文本预览或补丁模式。

### 3.3 三处业务接入方案与兼容性边界

1. **`WorkspaceFileEditor.jsx`（快照身份绑定 + 编辑 + 双版本并排 Diff + 文件候选检索）**：
   - **修复既有 `file.path === undefined` 与跨工作区错写缺陷（B1 硬性契约）**：
     - 每次读取成功时，前端显式以**本次请求的** `workspaceId + trimmedPath` 搭配**本次响应的** `sha256 + content` 组装只读基线快照：
       ```ts
       interface LoadedFileSnapshot {
         workspaceId: string;
         path: string;
         sha256: string;
         content: string;
       }
       ```
     - 保存请求（`workspacesApi.writeFile(snapshot.workspaceId, { path: snapshot.path, expectedHash: snapshot.sha256, content: draft })`）、语言扩展名识别与双版本 Diff 均**唯一以 `snapshot` 为准**，绝不从实时路径输入框或已切换的新 `workspaceId` 拼装保存目标；
     - 维护递增请求序号 `readSeqRef` 与当前活跃 `workspaceIdRef`：迟到的旧读取响应一律丢弃，不得覆盖新读取结果或把旧草稿错绑到新目标；
     - 父页面切换 `workspaceId` 或编辑器内切换目标文件前，若存在未保存修改（`draft !== snapshot.content`）给出确认；若用户取消切换或确认切换，均确保 `snapshot` 与 `draft` 归属严格一致（切换至新工作区后清空旧快照并作废在途读取，绝不让 A/B 工作区同路径同摘要文件通过哈希检查被错写）。
   - **保留并增强选文件体验**：保留原有「手动输入相对路径 + 读取文件」入口（可读取符合后端限制的任意现有文本文件，如未被 Git 跟踪的既有文件；明确不在本编辑器承诺创建不存在的新文件，新建文件走独立 `POST /file`），同时复用 `workspacesApi.files(workspaceId, keyword)` 在编辑器左侧（2A 先以双栏 Grid 呈现，2C 接入 `SplitPane` 可拖拽分屏）提供可按关键词过滤的 Git 已跟踪文件清单；当 `truncated === true` 时明确提示「仅展示前 100 个文件，请输入关键词缩小范围」；
   - **编辑器升级**：将 `<TextField multiline>` 替换为 `<CodeEditor path={snapshot.path} value={draft} onChange={setDraft} />`；
   - **真实双版本并排 Diff**：加载文件后提供「编辑 / 变更对照」视图切换——切到「变更对照」时，以 `snapshot.content`（服务端校验过的 `snapshot.sha256` 基线）与 `draft`（用户未保存草稿）作为双版本传入 `<CodeDiffViewer mode="side-by-side" path={snapshot.path} />`；
   - **冲突与未保存草稿保护（红线）**：当保存因 SHA-256 冲突（`WorkspaceVersionConflict`）或权限错误失败时，**严禁清空或覆盖用户 `draft`**，在编辑器上方以高亮 `Alert` 说明冲突原因，并允许用户在「变更对照」中查看未保存改动后再决定是否重新加载；保存成功后用本次请求对应的 `snapshot.workspaceId + snapshot.path` 搭配新返回的 `saved.sha256 + saved.content` 原地刷新 `snapshot`。
2. **`WorkspacesPage.jsx`（lines 310–331 变更审查区）**：
   - 将 `status.data?.diff` 的纯文本 `<pre>` 替换为 `<CodeDiffViewer mode="patch" patch={status.data?.diff ?? ''} emptyText={t('workspace.noDiff')} />`；无变更时保持原提示语义。
3. **`RunOutputsPanel.jsx`（lines 510–522 交付文件只读预览弹窗）**：
   - 将弹窗内 `<Readout mono>` 替换为 `<CodeEditor readOnly path={preview?.path} value={preview?.text ?? ''} showCopy />`（带语法高亮、行号、搜索与复制）；
   - **双失败路径严格阻断与空文件兼容（M1）**：
     - 保持 `runsApi.deliveryFile(runId, file.path)` 每次点击实时鉴权校验，不复用先前成功缓存的正文兜底；
     - 路径 ①（摘要变化：`currentMatches === false` / `content === null`）：弹出 `outputs.versionChanged` 告警，不打开预览、不提供复制、不触发下载；
     - 路径 ②（已撤权：后端返回 403 `DeliveryAccessDeniedException`，即使文件摘要未变）：弹出服务端错误信息，不打开预览、不提供复制、不触发下载，同时关闭/清空任何旧预览态；
     - 合法空文件（`currentMatches === true && content === ""`）：正常打开只读预览并明确显示空文件提示，允许合法下载。
4. **明确不越界项**：`src/features/checkpoints/CodeDiffView.jsx`（由 `RunCompareDiffView.jsx` 调用，导出纯函数 `diffLines` 且有既有单测）在 2A 保持原样兼容，避免扩大回归面。

### 3.4 2A 独立退出门禁

- **装包前核验（2A LLD）**：锁定 CodeMirror 6 全套依赖精确版本、逐包及传递依赖 MIT 许可证与 React 19 peer 兼容范围；
- **装包后与功能门禁**：
  - `WorkspaceFileEditor` 覆盖：① 读取（`{ content, sha256 }` 无 `path`）/编辑/正常保存；② **读取后只修改路径输入框直接保存，仍写入原快照路径而非输入框新路径**；③ **工作区 A/B 存在同路径同 SHA-256 文件时切换工作区，绝不把 A 草稿写入 B**；④ **旧读取请求晚于新读取请求返回时被丢弃，不覆盖新快照与草稿**；⑤ SHA-256 冲突失败保留未保存草稿并高亮告警；⑥「编辑 ↔ 双版本并排 Diff」切换与未保存切换取消保护；⑦ 候选 100 条截断提示；
  - `WorkspacesPage` 覆盖统一补丁高亮与空补丁回退；
  - `RunOutputsPanel` 覆盖：① 正常只读高亮预览与未知扩展名纯文本退化；② **合法空文件（`currentMatches=true, content=""`）正常展示**；③ **摘要变化（`currentMatches=false, content=null`）拒绝预览/复制/下载且不用旧缓存兜底**；④ **内容未变但已撤权（403）拒绝预览/复制/下载且不用旧缓存兜底**；
- 实测记录 `editor` chunk gzip 体积与 jsdom 挂载稳定性；验证构建入口依赖图与首页 `/` 网络请求零拉取 `editor` chunk；前端五门禁与静态守卫全绿。

---

## 四、子阶段 2B · 安全现代 Markdown 与纯 React HAST 代码高亮（闭环 B1）

### 4.1 技术选型对比与决策

V9 总纲 §2.3 允许在纯 React HAST 路径下从 `refractor + hast-util-to-jsx-runtime` 与 `shiki codeToHast` 二选一。结合本项目离线本地优先、jsdom 强单测与 Phase 3A 双主题演进要求，对比如下：

| 维度 | `refractor`（零 WASM）+ `hast-util-to-jsx-runtime`（**本设计首选**） | `shiki` `codeToHast` |
|---|---|---|
| **渲染模式** | **100% 同步纯 JS → HAST → React 虚拟 DOM**，无首次渲染异步闪烁 | 依赖异步 highlighter 初始化与 WASM/Oniguruma 或重型正则引擎 |
| **体积与打包** | 按需静态注册 12~15 种本地语言语法，体积小、零 WASM 资产配置烦恼 | 内置多主题与重型语法 JSON，chunk 体积显著更大 |
| **双主题兼容（3A）** | 输出语义 token class（如 `.wb-tok-keyword`），色彩统一归口 `src/theme/` CSS 变量，天然支持 Light/Dark 瞬切且业务文件 0 硬编码色 | 默认输出内联十六进制 `style="color:#..."`，与双主题及色值守卫存在摩擦 |
| **jsdom 测试** | 零异步加载抖动，单测稳定可复现 | 异步初始化增加测试复杂度与超时风险 |

**决策**：2B 采用 **`react-markdown` + `remark-gfm` + `refractor`（本地精简白名单语言）+ `hast-util-to-jsx-runtime`**，将 `src/components/MarkdownView.jsx` 原地演进为 `src/components/MarkdownView.tsx`（删除旧 `.jsx`，消除其 4 处旧基线硬编码色）。

### 4.2 契约兼容与 B1 安全防线设计

1. **Props 100% 向下兼容**：
   ```ts
   export interface MarkdownViewProps {
     text?: string | null;
     maxHeight?: number | string;
     dense?: boolean;
     /** 实时流式输出中为 true：未闭合围栏代码块暂走纯文本退化，避免高频重解析闪烁。 */
     streaming?: boolean;
   }
   ```
   全仓既有 4 个生产调用方（`RunOutputsPanel.jsx`、`NodeGlassboxDialog.jsx`、`HandoffEnvelopePanel.jsx`、`LlmTracePanel.jsx`）零改动即可平滑升级，既有 `MarkdownView.test.jsx` 断言全部通过。
2. **B1 不可信内容安全矩阵（逐项强制落测试）**：
   - **禁止原始 HTML 解析**：绝不引入 `rehype-raw`，绝不使用 `dangerouslySetInnerHTML`；模型输出中的 `<script>`、`<img onerror=...>`、`<iframe src=...>` 一律按纯文本或转义处理，不产生对应危险 DOM 元素；
   - **外链 `<a>` 协议白名单**：通过 `urlTransform` 与自定义 `a` 组件双重校验——仅放行 `http:`、`https:`、`mailto:` 与站内 `#/`；外链强制附加 `target="_blank" rel="noopener noreferrer"`；命中 `javascript:`、`data:`、`vbscript:` 或非法协议时拒绝输出可点击 `href`，退化为不可点击纯文本；
   - **远程与 `data:` 图片阻断（零外域静默请求）**：自定义 `img` 组件**严禁渲染原生 `<img src=...>`**，一律渲染轻量安全占位块（展示 `alt` 描述与「外部图片已默认屏蔽，防止自动外连」提示）；仅当 `src` 通过 `http:`/`https:` 白名单校验时，提供「点击在新标签页打开图片」的显式用户触发链接（`rel="noopener noreferrer" target="_blank"`）；对 `data:` / `javascript:` 图片仅展示文本占位，不提供打开链接；
   - **本地语法高亮白名单**：只注册固定本地语言集合（如 `javascript/jsx/typescript/tsx/java/python/json/bash/sql/yaml/xml/html/css/markdown/diff`）及常见别名（`js/ts/py/sh/yml`）；**未知语言名、高亮解析抛错、超长代码块**均安全退化为纯文本 `<pre><code>` 并始终保留一键复制按钮。
3. **流式未闭合代码块判定与调用落点（M2）**：
   - **严禁用“三反引号出现奇数次”做粗糙判定**（四反引号内嵌三反引号或 GFM `~~~` 波浪号围栏都会误判）；采用符合 CommonMark 规范的轻量行级围栏状态机（识别行首 `0~3` 空格 + 连续 `≥3` 个 `` ` `` 或 `~` 开启围栏并记录字符与长度 `openLen`，仅被同类字符且长度 `≥ openLen` 的闭合行关闭；或等价利用 AST 末尾代码节点 `position` 边界判断），仅当 `streaming === true` 且末尾围栏处于未闭合态时，该块暂以纯文本 `<pre><code>` 渲染，闭合或 `streaming` 结束转 `false` 后同步高亮；
   - **明确 `streaming={true}` 的真实调用入口**：2B 暴露并单测 `streaming` 能力，2C 在 `ReActSwimlane.jsx` 的 `LiveStreamBlock` 流式正文区接入 `<MarkdownView text={content} dense streaming />`（其余 4 处落库调用方维持默认 `streaming={false}`）；
   - 超长代码块（如单块 `> 20,000` 字或 `> 500` 行，具体值在 2B LLD 锁定）无论是否流式均走纯文本退化路径，保护主线程帧率。

### 4.3 2B 独立退出门禁

- 恶意 XSS 套件测试：`<script>`、`<img src=x onerror=alert(1)>`、`[click](javascript:alert(1))`、`[x](data:text/html,...)` 均不产生危险元素或危险 `href`；
- **零外域静默请求专项断言**：渲染包含 `![tracker](https://evil.example/pixel.png)`、`![inline](data:image/png;base64,...)` 与 ` ```unknown-lang-xyz ` 的不可信 Markdown 时，DOM 中 `<img>` 数量为 **0**，不触发任何外域图片加载或远程语法请求；合法外链仅在点击时经 `noopener noreferrer` 触发；
- 流式未闭合代码块（覆盖三反引号、四反引号内嵌三反引号、`~~~` 波浪号围栏）、超长代码块、未知语言、高亮异常退化及一键复制均通过单测；
- **高亮文本断言迁移口径**：语法高亮将单行代码拆分为多个 token `<span>` 后，`MarkdownView.test.jsx` 同步校验 `<code>` 元素的完整 `textContent` 与一键复制内容一致，确保既有 4 处业务调用全部兼容；硬编码色值基线同步下降；验证入口依赖图与首页 `/` 零拉取 `markdown` chunk；五门禁全绿。

---

## 五、子阶段 2C · 桌面级工作台交互套件

2C 由五个高内聚桌面交互能力组成，全部经薄封装暴露，并同步收口我们在实码审计中发现的 **`AuthGate` 401/换号缓存残留安全缺口** 与 **`ReActSwimlane` 思考折叠状态机细节**。

### 5.1 可拖拽分屏（`src/components/SplitPane.tsx`，基于 `react-resizable-panels`）

- **封装契约**：接收 `storageKey: string`、`defaultSizes: [number, number]`、`minSizes: [number, number]`、`left: ReactNode`、`right: ReactNode`、`rightVisible: boolean`、`ariaLabel: string`。
  - 内部封装 `localStorage` 读写容错：遇到损坏 JSON、非数字、总和异常、越界比例或 `localStorage` 抛错时，**静默回退 `defaultSizes`**，绝不白屏或把面板拖丢；
  - 分割柄具备 `role="separator"`、清晰可见的悬停/聚焦高亮线、键盘方向键调宽与双击恢复默认比例；
  - 当 `rightVisible === false` 时平滑退回单栏全宽，不残留多余分割线。
- **两处业务接入点**：
  1. **运行详情页（`RunDetailPage.jsx:858-870`）**：
     - `≥1024px`（`inlineInspector === true`）且 `inspectorOpen && node` 时，启用 `<SplitPane storageKey="wb.ui.split.runInspector" defaultSizes={[66, 34]} minSizes={[45, 22]} ... />`，保障 Windows `125% / 150%` 高 DPI 缩放下主流程图画布始终保留足够可读宽度（具体像素/百分比下限在 2C LLD 细化验证）；
     - `<1024px` 保持既有 MUI `<Drawer>` 侧滑抽屉，关闭后焦点归还触发节点/画布容器。
  2. **工作区文件浏览与编辑（`WorkspaceFileEditor.jsx`）**：
     - 宽屏（`≥900px`）下左侧「Git 候选文件清单」与右侧「CodeMirror 编辑器/并排 Diff」使用 `<SplitPane storageKey="wb.ui.split.workspaceFiles" defaultSizes={[26, 74]} minSizes={[18, 50]} ... />`；窄屏退化为上下堆叠，不挤压代码阅读区。

### 5.2 全局命令面板（`src/components/CommandPalette.tsx`，基于 `cmdk`）

- **挂载与触发**：挂载在 `WorkbenchShell.jsx`，支持 `Ctrl+K`（macOS 兼容 `Cmd+K`）全局快捷键唤起，同时在 `TopBar.jsx` 放置带 `Ctrl+K` 提示的轻量搜索触发按钮。
- **Phase 2 注册命令清单（按会话能力分级，严禁空壳假命令，M3）**：
  1. **页面导航（按会话能力过滤）**：日常与普通已登录用户可见路由（首页、运行与交付、项目空间、助手与工具、工作流画布、评测实验室、系统架构与图鉴、设置、帮助文档）；**管理员受限命令（如「运行监控」`/monitoring`，对应后端 `AuthenticationFilter` 的 `/api/monitoring` 管理员前缀）仅在 `auth?.user?.role === 'ADMIN'` 时注册**，避免在命令面板把普通用户引导至 403 页面；
  2. **快捷动作**：新建任务（复用 `Sidebar.jsx:314` 既有的 `/?new=1` 路径聚焦目标输入框）、切换中英文（`toggleLocale`）、展开/收起侧边栏（`handleToggleCollapsed`）；
  3. **已授权对象检索**：检索当前会话最近任务/运行（复用 `tasksApi.list` 查询缓存，点击直达对应 `/runs/:runId` 或 `/runs`）与工作区（复用 `workspacesApi.list` 查询缓存，点击直达 `/workspaces?id=...`）。仅展示标题、分支/状态与短 ID，**绝不落盘 `localStorage`，绝不暴露任何 5 类机密**；
  4. **明确不包含**：「切换深浅主题」命令延至 Phase 3A 建立 `ThemeModeProvider` 后注册。
- **实码发现的跨账号缓存清理缺口修复与身份切换顺序（`AuthGate.jsx`，M3）**：
  - 实码核验 [AuthGate.jsx](../../frontend/user-workbench/src/features/auth/AuthGate.jsx#L65-L93) 与 [client.js](../../frontend/user-workbench/src/api/client.js#L171-L186)：
    - **保留 `client.js` 既有瞬态 401 恢复机制**：`client.js:171-182` 在首次 401 时已通过 `recoverSession()` 确认并重试会话轮换导致的短暂 401，仅当会话确认真正失效后才回调 `unauthorizedHandler()`；2C 绝不破坏该确认与重试路径，避免把瞬态 401 误判为换号；
    - **严格先清旧缓存再发布新身份**：① `setUnauthorizedHandler`（仅在确认会话失效后触发）先执行 `queryClient.removeQueries({ predicate: q => q.queryKey[0] !== 'auth' })` 清空全部业务查询缓存，再把 `['auth', 'status']` 置为 `currentUser: null`；② 登录 `finish()` 在写入新 `['auth', 'status']` **之前**先清理非 `auth` 的旧业务缓存与派生索引，再发布新用户身份；③ `CommandPalette` 随 `user?.id` 变更自动关闭面板、清空搜索词与派生结果列表（登出/失效卸载前亦同步归零）。
- **快捷键冲突、IME 与焦点归还矩阵**：
  - **中文输入法（IME）**：`event.isComposing || event.keyCode === 229` 时直接放行，绝不吞键或误触发面板；
  - **编辑器快捷键优先级**：CodeMirror 聚焦时，`Ctrl+F` / `Ctrl+H` / `Esc`（编辑态取消选区）由编辑器正常处理；面板打开时 `Esc` 关闭面板，且**关闭后焦点精确归还打开前的 `document.activeElement`**（若原元素已卸载则回退到 `main#workspace`，并在 `WorkbenchShell.jsx:57` 为 `main#workspace` 增加 `tabIndex={-1}` 使其可程序化聚焦）；
  - 未登录（`AuthGate` 处于登录/初始化页）时不挂载 `CommandPalette`，避免未认证页弹出空命令面板。

### 5.3 阻尼堆叠通知（`ToastProvider.tsx`，基于 `sonner`）

- 将 `src/components/ToastProvider.jsx` 原地升级为 `src/components/ToastProvider.tsx`：
  - 对外导出的 `ToastProvider`、`useToast()`（`success / error / warning / info`）与 `src/components/useToastMessage.ts` 保持 **100% 签名兼容**；
  - 内部渲染 `sonner` `<Toaster position="bottom-right" richColors closeButton />`（具体主题变量映射适配当前浅色，预留 Phase 3A 接入 `ThemeModeProvider` 钩子）；
  - 响应 `prefers-reduced-motion`，避免重复相同报错刷屏；全量验证既有所有挂载 `ToastProvider` 的单测绿灯。

### 5.4 克制动效基础设施与 AI 思考折叠块（`motion` + `lucide-react`）

1. **统一动效根封装（`src/components/MotionProvider.tsx` + `src/components/motionPresets.ts`）**：
   - 在 `App.jsx` 根部挂载 `<LazyMotion features={domAnimation} strict><MotionConfig reducedMotion="user">...</MotionConfig></LazyMotion>`；
   - `motionPresets.ts` 集中定义克制、统一的桌面动效预设（时长 `140ms ~ 220ms`、轻微位移 `4px ~ 8px`、无弹跳夸张感），严禁给高频 SSE 正文逐字挂动画；
   - Phase 2 新增封装与组件统一优先使用 `lucide-react` 图标，不强行全仓重写既有 `@mui/icons-material`。
2. **三档视角与 Tab `layoutId` 滑动指示条（`RunHeader.jsx`）**：
   - 在 `RunHeader.jsx` 的 L1/L2/L3 视角切换器与运行 Tab 栏接入基于 `m.span layoutId` 的平滑滑动指示条；
   - **零破坏既有语义与单测**：视角按钮保持 `role="button"` + `aria-pressed`，Tab 保持 `role="tab"` + 干净文本内容，确保 `RunHeader.test.tsx` 零回归；系统开启 `prefers-reduced-motion` 时由 `<MotionConfig reducedMotion="user">` 自动降级为瞬切。
3. **AI 思考过程丝滑折叠块（`src/components/ReasoningCollapsible.tsx`，M4 证据边界收口）**：
   - **真实数据源与证据边界（零臆测、零过度设计）**：
     - **实时态（运行中）**：消费 `useRunExecution.js` 的 `streamsByNode[nodeId]`（瞬态帧 `RunStreamTransient` 仅带 `nodeId` 与时间，**不含 `modelCallId`**）。在 `useRunExecution.js` 中为单节点实时桶记录轻量内存字段：
       - `reasoningStartedAt: number | null`（SSE 持续连通期间，该实时桶首次收到 `MODEL_REASONING_DELTA` 时记录）；
       - `reasoningEndedAt: number | null`（已观测到 `reasoningStartedAt` 且首次收到 `MODEL_DELTA` 时锁定）；
       - `reasoningTruncated: boolean`（实时缓冲超过 `LIVE_BUFFER_LIMIT` 4,000 字时标 `true`，提示「实时预览仅保留末尾 4,000 字，结束后可查看落库记录」）；
       - **断线/重连停止计时原则**：一旦 SSE 发生 `onerror`/断线重连（可能漏掉 `MODEL_STARTED` / `MODEL_FINISHED` 轮次边界，无法证实连续性），立即清空/停用当前桶的观察计时（`reasoningStartedAt = null, reasoningEndedAt = null`），不再显示伪造或跨轮累加的观察时长。
     - **落库态（历史复看 / 断线刷新后）**：消费后端 `ModelCallPayloadEntity` 的真实已脱敏字段 `payload.reasoningContent` 与 `payload.truncated`（`turn.model?.payload`）。
       - 当 `reasoningContent` 为空时说明模型无思考通道或未返回思考链，绝不伪造思考区；
       - **严禁误读 `payload.truncated`**：核验 `ControlledModel.java:499-525` 确认 `payload.truncated` 是**整份模型调用载荷**（请求消息、工具参数、回复正文或思考链任一超长）的共享截断标记；因此当 `payload.truncated === true` 时，提示文案必须如实表述为 **「本次模型调用载荷存在截断」**，绝不据此断言思考链正文一定被截断。
   - **三态展开状态机（兼顾流畅体验、既有单测与简单性）**：
     - 内部维护 `userPreference: 'auto' | 'open' | 'closed'`，**明确不跨越无法证实归属的组件/断线边界做脆弱猜测**：
       1. **实时块（`LiveStreamBlock`）**：实时仅输出思考链且尚无正文（`Boolean(reasoning) && !content`）时 `'auto'` 自动展开；正文开始流出后若用户未手动操作则 `'auto'` 自动收起让位（100% 兼容 `ReActSwimlane.test.jsx`）；一旦用户手动点击则锁定 `userPreference`，后续 `MODEL_DELTA` / `MODEL_REASONING_DELTA` 与 SSE 刷新绝不覆盖；遇到 `MODEL_STARTED` / `MODEL_FINISHED` 清桶或新桶开启时重置为 `'auto'`；
       2. **历史轮次卡（`TurnCard`）**：每张卡片按 `turn.model?.id ?? turn.number` 独立持有折叠态，默认收起（兼容 `ReActSwimlane.test.jsx`）；用户手动展开后，后续 SSE 缓存失效导致的 `node-detail` 刷新绝不将其强行折叠；由于瞬态帧无 `modelCallId`，**不强行在断线重连或无法关联同一模型调用时跨组件迁移手动偏好**（仅在能明确关联同一调用时保留）；
     - 保留既有 `data-testid="swimlane-reasoning-toggle"` / `swimlane-live-reasoning-toggle` / `swimlane-live-reasoning`，替换 `ReActSwimlane.jsx` 内手写 MUI `<Collapse>` 为 `ReasoningCollapsible`（使用 `AnimatePresence` + 主题语义令牌，同步消除 `ReActSwimlane.jsx` 思考块内的紫色硬编码色），并在 `LiveStreamBlock` 正文区接入 2B 的 `<MarkdownView text={content} dense streaming />`。
   - **其余克制 `AnimatePresence` 过渡**：首页 `AdvancedRunConfig` 展开/收起、审批卡片显隐采用轻量高度/透明度过渡，统一受 `MotionConfig reducedMotion="user"` 控制。

### 5.5 2C 独立退出门禁

- **分屏**：覆盖 `≥1024px` 拖拽持久化、`localStorage` 损坏/越界值自动回退、`<1024px` 保持抽屉且关闭焦点归还；
- **命令面板**：覆盖 `Ctrl+K`/`Cmd+K` 唤起、普通用户不注册 `/monitoring` 管理员命令而管理员可见、`/?new=1` 新建任务复用、IME `isComposing` 不抢键、CodeMirror 内快捷键不冲突、关闭焦点归还（含 `main#workspace` `tabIndex={-1}` 回退）、**完整账号切换链路（A 已打开面板 → 确认会话失效 → B 登录后首次打开仅见 B 的对象，且 `client.js` 瞬态 401 重试恢复不被误杀）**、不包含主题切换假命令；
- **通知**：`useToast()` 四类提示在 `sonner` 下工作正常，全仓既有依赖 `ToastProvider` 的单测零回归；
- **动效与思考折叠块**：覆盖 `prefers-reduced-motion` 自动降级；覆盖 AI 思考块全部 6 项场景（① 实时思考展开 + 同一节点第二轮调用不串扰；② 正文到达后未手点则自动收起、用户手动展开后不被后续正文与 SSE 刷新强折；③ **SSE 断线重连可能漏轮次边界时停止/隐藏观察计时**；④ 断线/结束后回读落库 `payload.reasoningContent`；⑤ **仅其他字段触发 `payload.truncated` 时显示「本次模型调用载荷存在截断」，不误报思考链被截断**；⑥ 无思考通道不伪造）；
- 五门禁与静态守卫全绿。

---

## 六、子阶段 2D · 动态行高虚拟列表（`@tanstack/react-virtual`）

### 6.1 实码现状与兼容契约

全仓目前仅 `RunReplayPanel.jsx:333` 一处生产调用 `VirtualList.jsx`（另有 `VirtualList.test.jsx` 4 条单测）。现有实现依赖固定 `rowHeight`，无法动态展开较长事件正文或日志详情。

- **原地演进**：`src/components/VirtualList.jsx` → `src/components/VirtualList.tsx`。
- **100% 兼容既有 Props 与 DOM/ARIA 属性**：
  ```ts
  export interface VirtualListProps<T> {
    items?: T[];
    /** 固定行高模式下的行高；在 dynamic=true 时作为默认估计行高。 */
    rowHeight?: number;
    height?: number;
    overscan?: number;
    renderRow: (item: T, index: number) => ReactNode;
    getKey?: (item: T, index: number) => string | number;
    emptyState?: ReactNode;
    ariaLabel?: string;
    testId?: string;
    /** 启用动态行高测量（默认 false，保持既有固定行高行为完全不变）。 */
    dynamic?: boolean;
    estimateSize?: (index: number) => number;
  }
  ```
  - 保留 `role="list"`、`role="listitem"`、`aria-posinset={index + 1}`、`aria-setsize={total}`、`data-testid={testId}`、`data-total={total}`、`data-rendered={virtualItems.length}`、`data-viewport-rows={viewport}`；
  - **按调用方 `getKey` 稳定追踪项身份（M5）**：`useVirtualizer` 必须传入 `getItemKey: index => (getKey ? getKey(items[index], index) : index)`，确保筛选或列表更新时高度缓存严格跟随真实事件 ID，绝不按数组下标错配；
  - `dynamic === false`（默认）：基于 `useVirtualizer({ count, getScrollElement, getItemKey, estimateSize: () => rowHeight, overscan, initialRect: { width: 600, height } })`，行容器保留固定高度与精确 `translateY(start)` 定位，100% 通过现有 `VirtualList.test.jsx` 全部 4 条断言；
  - `dynamic === true`：挂载 `ref={virtualizer.measureElement}` 与 `data-index={virtualRow.index}` 动态测量真实高度，移除外层行容器 `overflow: 'hidden'` 与定高限制，并配置稳定滚动锚定（避免上方条目展开/快速滚动时视口大幅跳动）；
  - **在 `RunReplayPanel.jsx` 真实回放行落地动态高度（M5）**：
    - `RunReplayPanel.jsx:333-356` 当前内层 `ListItemButton` 写死 `height: 52` 且仅显示事件名与时间戳；2D 同步改造该行：切换到 `<VirtualList dynamic estimateSize={() => 56} getKey={item => item.ID} ... />`，**移除 `ListItemButton` 的固定 `height: 52`**，允许长事件名自然折行并在行内提供可展开/选中态事件正文（`MESSAGE` / `REASON_CODE`）摘要展示（同时保留右侧完整事件详情卡），使动态行高在真实生产回放列表中切实生效而非空转。

### 6.2 2D 独立退出门禁

- 既有固定 `rowHeight` 用法与 `VirtualList.test.jsx` 全部断言 100% 兼容（千级数据渲染数受控、滚动窗口移动、空状态、`aria-posinset`/`aria-setsize`）；
- 动态行高专项测试：条目展开后完整高度与内容可见不截断；千级数据下动态展开某条后快速滚动，渲染节点数仍维持窗口量级且滚动位置稳定不异常跳回顶部；
- **生产回放列表实测回归（M5）**：在 `RunReplayPanel` 真实组件上验收长事件行内展开、`getKey` 稳定追踪以及切换分类/关键词筛选后仍准确定位到目标事件；
- `RunReplayPanel.test.jsx` 及五门禁、静态守卫全绿。

---

## 七、主要风险台账与下一步 LLD 细化清单

### 7.1 风险与应对

| 风险项 | 影响范围 | 缓解措施 |
|---|---|---|
| **React 19.1 peer 依赖冲突** | `@uiw/react-codemirror`、`cmdk`、`react-resizable-panels` 等社区包 | 严格按 `2A → 2B → 2C → 2D` 分批推进：LLD 阶段逐包核对许可证正文与 React 19 peer 范围，进入编码装包首步实测 `npm install` 零 peer 报错并登记锁定版本，严禁盲目强装或混装 |
| **CodeMirror 6 在 jsdom 下挂载报错** | 2A 单测稳定性 | 在 2A 装包后第一时间做最小真实挂载验证，于 `src/test/setup.js` 补齐缺失的 Range 几何 API 兜底；禁止用假空壳完全绕过生产组件逻辑 |
| **原 `.jsx` 文件迁移 `.tsx` 触碰色值守卫** | `MarkdownView`、`ToastProvider`、`VirtualList` | 迁移后的新 `.tsx` 严格做到 **0 硬编码 `#xxxxxx` 色值**（全部用 MUI 主题令牌 / `googleTokens` / CSS 变量），同步删除旧 `.jsx`，确保守卫基线净下降而非报警 |
| **高频 SSE 文本与动效叠加导致卡顿** | 2B + 2C 运行页流式体验 | `MODEL_DELTA` 未闭合代码块纯文本退化；`ReasoningCollapsible` 仅对容器展开/收起做轻量过渡，禁止给流式文本子节点挂弹簧动画 |
| **Windows 125%/150% DPI 窄视口挤压主画布** | 2C `SplitPane` | 运行页分屏设严格最小画布比例下限（`≥45%`），`<1024px` 仍退回既有侧滑抽屉，损坏持久化值自动回退 |

### 7.2 各子阶段 LLD 开工前需锁定的实现细节

本概要设计评审定稿后，按以下顺序逐一推进子阶段 LLD 与编码封板（每完成一个子阶段独立提交验收）：

1. **Step 2A LLD**：锁定 CodeMirror 6 全套依赖版本与许可证清单、本地语言白名单与大文件降级阈值、快照绑定状态机与测试清单、jsdom `Range` 适配方案（实际 `editor` chunk gzip 体积与首屏网络记录于 2A 装包封板时实测验收）；
2. **Step 2B LLD**：锁定 `react-markdown` / `remark-gfm` / `refractor` / `hast-util-to-jsx-runtime` 版本与许可证、15 种本地高亮语言白名单、超长代码块字符/行数阈值、语法 token CSS 变量映射表（预对齐 Phase 3A 双主题）与 B1 恶意输入测试集；
3. **Step 2C LLD**：锁定 `react-resizable-panels` / `cmdk` / `sonner` / `motion` / `lucide-react` 版本与许可证、Windows 125%/150% 分屏精确最小比例、快捷键与 IME 冲突表、`AuthGate` 401/换号清缓存精确逻辑、以及 `ReasoningCollapsible` 与 `useRunExecution` 观察时间戳状态流；
4. **Step 2D LLD**：锁定 `@tanstack/react-virtual` 版本与许可证、`VirtualList.tsx` 固定/动态双模式实现细节与滚动稳定性验证方案。
