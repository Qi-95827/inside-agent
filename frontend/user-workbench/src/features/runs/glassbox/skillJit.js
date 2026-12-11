import { latestAssemblyAttempt } from './assemblyAttempt';

/**
 * JIT 技能证据的唯一读取口径。
 *
 * <p>索引卡、装配耗时与首轮节省都来自服务端装配快照；「已翻阅清单」只来自节点详情的
 * `openedSkillIds`（由真实 `read_skill_manual` 调用推导）。缺失一律表达为 null / 空集：
 * `recorded=false` 表示旧快照没有采集 JIT，绝不补造卡片或耗时。
 */
export function jitEvidence(attempts, openedSkillIds) {
  const latest = latestAssemblyAttempt(attempts);
  const components = latest?.assembly?.components ?? null;
  const cards = Array.isArray(components?.skillIndexCards) ? components.skillIndexCards : null;
  const durationMs = Number.isFinite(components?.assemblyDurationMs)
    ? components.assemblyDurationMs
    : null;
  const savedTokens = Number.isFinite(components?.estimatedFirstTurnSavedTokens)
    ? components.estimatedFirstTurnSavedTokens
    : null;
  const opened = Array.isArray(openedSkillIds) ? openedSkillIds : null;
  return {
    latest,
    attemptNumber: latest?.number ?? null,
    cards: cards ?? [],
    durationMs,
    savedTokens,
    opened,
    // 只要快照里出现过任一 JIT 字段，就说明这次装配真的采集过。
    recorded: cards !== null || durationMs !== null || savedTokens !== null
  };
}
