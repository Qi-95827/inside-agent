package dev.workbench.framework.tool;

import java.util.Map;

/**
 * H1 声明式安全 Hook 的不可变决策。
 *
 * <p>只允许三种动作；不提供脚本、SpEL 或任意表达式执行入口。
 */
public record SecurityHookDecision(
    Action action,
    String ruleId,
    String ruleSetSha256,
    String reason,
    String field,
    String policyExcerpt,
    boolean matched,
    Map<String, Object> evidence) {

  public enum Action {
    ALLOW,
    HARD_DENY,
    REQUIRE_APPROVAL
  }

  public SecurityHookDecision {
    action = action == null ? Action.HARD_DENY : action;
    ruleId = blankToNull(ruleId);
    ruleSetSha256 = blankToNull(ruleSetSha256);
    reason = blankToNull(reason);
    field = blankToNull(field);
    policyExcerpt = blankToNull(policyExcerpt);
    evidence = evidence == null ? Map.of() : Map.copyOf(evidence);
  }

  public static SecurityHookDecision allow(String ruleSetSha256) {
    return new SecurityHookDecision(
        Action.ALLOW, null, ruleSetSha256, null, null, null, false, Map.of());
  }

  public static SecurityHookDecision hardDeny(
      String ruleId,
      String ruleSetSha256,
      String reason,
      String field,
      String policyExcerpt,
      Map<String, Object> evidence) {
    return new SecurityHookDecision(
        Action.HARD_DENY,
        ruleId,
        ruleSetSha256,
        reason,
        field,
        policyExcerpt,
        true,
        evidence);
  }

  public static SecurityHookDecision requireApproval(
      String ruleId, String ruleSetSha256, String reason, String policyExcerpt) {
    return new SecurityHookDecision(
        Action.REQUIRE_APPROVAL,
        ruleId,
        ruleSetSha256,
        reason,
        null,
        policyExcerpt,
        true,
        Map.of());
  }

  public boolean denied() {
    return action == Action.HARD_DENY;
  }

  private static String blankToNull(String value) {
    return value == null || value.isBlank() ? null : value.strip();
  }
}
