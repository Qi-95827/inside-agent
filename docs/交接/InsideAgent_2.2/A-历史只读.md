# A 批 · 历史只读

状态：后端只读投影、规则/生成器/令牌与 API 已实现；前端基础对照面板已接入（见 C 记录）。默认 `teaching.enabled=false`，不新增迁移、不改历史表。

## 已完成

- 六类规则：T01 终态/停止原因、B01 纯文本保底、S03 独立材料、S04 输入来源/派发、W01 写入修改与去重比较、V01 目标版本验证缺口；保留 `UNKNOWN/REFUTED/SUPPORTED/CONFLICT` 与单侧 `GAP`/无题降级。
- 纯函数层 `TeachingRules`：WRITE 去重分组、成功原子提交与前后完整摘要比较、ORIGIN 四态与派发分开、RANK 向量排序；20 条向量测试与测试资源校验。
- `TeachingGenerator`：focus OUTCOME/ACTION/BRANCH 过滤、priority/语义键排序、primary + 最多 2 个不同 ruleKey 的 others、事实指纹、reconstruct 选项与 promptId、evaluate 反馈。
- `TeachingSnapshotTokenService`：独立用途子密钥 HMAC，绑定 principal/run/focus/mode/水位/事实指纹/schema/规则版本。
- `TeachingEngine` / `TeachingController`：稳定快照读取、UTF-8 受限预览、三个 teaching API、Cache-Control `private, no-store`、错误映射与访问控制。
- `ReaderProjector` / `ReaderController`：仅按 `teaching.enabled` 暴露 overview 能力 `teachingContrastV1`；旧接口兼容。

## 验证

实际命令与结果见 [总览](README.md#3-本地验证记录实际执行)。本批新增后端测试 21 个通过（规则向量 2、生成器 8、API 集成 3、快照重试 4、预览有界读取 4）；前端对应 `TeachingContrastPanel` 5、`TeachingI18n` 2、ReaderPageShell 新能力门控 2 个测试通过。API 集成后续补测包括服务端盲测收紧（显式迁移启动记录 → 请求 GUIDED 仍返回 INDEPENDENT 卡片）及直接插入 `reader_input_origins` 行后稳定快照读入；预览单测覆盖 2 KiB 扫描上限、解包与不完整/墓碑降级。

## 问题 / 下一步

- 真实 PostgreSQL、Docker、真实模型与真实留存数据未验证。
- 没有新增 B 来源绑定；只使用既有证据链接，缺链接时按规则降级。
- B 开启前不得把 `TeachingRules` 的合成测试结果当作真实采集能力声明。
