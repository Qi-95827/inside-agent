# C 批 · 对照面板（范围交付）

状态：可用的前端教学对照闭环已接入既有阅读器，但不等于完整 C 全机制/全视觉验收。

## 已完成

- 阅读器入口受 `overview.capabilities.teachingContrastV1 === true` 门控；缺少能力不请求任何 teaching 接口。
- 新 `TeachingContrastPanel`：焦点（OUTCOME/ACTION/BRANCH）、GUIDED/INDEPENDENT、服务端重建选项与 COMPARE 计数、ANSWER/REVEAL、反馈/解释/依据高亮、INCORRECT 重试与辅助标识、REVEALED 引导版同卡、409 手动核对、404 清理并重新核权、加载保留原标题、不自动后台重答。
- 独立模式：服务端可强制收紧；前端只提供 GUIDED→INDEPENDENT 的收紧入口；答前不显示事实/限制/原理/关系标记，使用中性标题和原始角色、选项标签 `teaching.choice.option.*`。
- 材料：受授码点短预览、定位/覆盖信息、无锚点时动作定位；有 block 锚点时打开既有 `PayloadReaderModal` 并传 actionId/actionRevision/blockId，返回保留面板和已选状态。只读，不提供任务命令按钮。
- 双语：`zh-CN` / `en-US` 的 `teaching.*` 195 键 1:1，ui 键与后端展示键都有翻译；`TeachingI18n.test.ts` 校验 parity/占位符/动态键。
- 测试：`TeachingContrastPanel.test.tsx` 5（后续补测：服务端强制独立模式、候选 404 清卡并重新核权、Esc 关闭）、`TeachingI18n.test.ts` 2、`ReaderPageShell.test.tsx` 新增 2（文件总计 5）通过；S05 词典键加入后的前端全量回归 **140 文件/987 测试通过**；`format:check`、`typecheck`、`lint`、`build` 均已在最新改动后重跑通过（构建仅保留 Vite 大 chunk 警告）。
- S05 已新增**记录数量说明 + 题干分支**（`TeachingRuleBook.addS05`）：确有网关检查记录的非歧义工具调用生成 S05 候选，动态显示记录数；若恰有一个非 PASS 且有状态的检查、各 gate 名互异，则用 LOCATE 问“哪一项检查状态不是 PASS”并按实际 gate 判分；若所有 status 均有值且全为 PASS，则用 BOUNDARY 问“是否所有记录状态都是 PASS”（反馈仍限定为记录状态、不扩大为任务验收）；若不能唯一 LOCATE 且全部 status 已知但有非 PASS，则用 COMPARE 问“状态不是 PASS 的网关检查有几项”；status 不全时退回总记录数 COMPARE。无检查记录不生成。`TeachingGeneratorTest` 10 tests 通过（含 COMPARE、全 PASS BOUNDARY、PASS+FAIL LOCATE、重复 gate 退回 non-PASS 计数 COMPARE）；中英 keys、`TeachingI18n.test.ts`、`format:check`、API 3、规则向量 2 通过。**仍未完整实现 S05**：多非 PASS/重复 gate 不猜具体拒绝关卡，E01 条件—结果推演未做。

## 未完成 / 问题

- 没有真实浏览器（390px、200% 缩放、Tab/Esc 回焦、双主题）走查；未拿到 Figma（HTTP 405）。
- 未补 S01/S02/S06–S09 的专项规则/UI、S05 的条件题面与推演、E01/E02 教学入口与实验结果返回；既有阅读器的机制索引/实验面板仅保持旧功能回归通过。
- 未做真实模型、性能 2.1 vs 2.2 对比、真人试用或代理替代统计。
- B 来源采集未实现；面板对 `UNBOUND/GAP` 的降级只读展示不生成伪边。

## 下一步

先按总览做 B，再在隔离环境用真实授权运行和真实浏览器补 D06/D08/D09/D10/D12/D13；未验证前维持默认关闭。
