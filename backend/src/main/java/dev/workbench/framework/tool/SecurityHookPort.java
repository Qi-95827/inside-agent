package dev.workbench.framework.tool;

/** H1 声明式安全 Hook 端口；实现位于 tool 层，framework 只保留契约。 */
public interface SecurityHookPort {
  boolean enabled();

  /** 当前加载规则集的确定性摘要；加载失败时为 null，调用方必须 fail-closed。 */
  String ruleSetSha256();

  SecurityHookDecision evaluate(SecurityHookRequest request);
}
