package dev.workbench.framework.trace;

/**
 * 证据采集作用域：精确标识一次运行的执行坐标。
 *
 * <p>缺少的可选维度保持 {@code null}，绝不作为跨范围匹配的通配符。
 */
public record Scope(
    String runId,
    String planVersionId,
    String nodeId,
    String attemptId,
    String agentId,
    String branchId) {

  /** 无运行绑定时的空作用域（仅用于未接入运行控制器的独立测试桩）。 */
  public static final Scope EMPTY = new Scope(null, null, null, null, null, null);

  public Scope {
    runId = normalize(runId);
    planVersionId = normalize(planVersionId);
    nodeId = normalize(nodeId);
    attemptId = normalize(attemptId);
    agentId = normalize(agentId);
    branchId = normalize(branchId);
  }

  /** 是否精确归属同一运行；两侧任一为空都返回 false，禁止通配。 */
  public boolean matchesRun(String expectedRunId) {
    String normalized = normalize(expectedRunId);
    return normalized != null && normalized.equals(runId);
  }

  /** 是否与另一作用域在同一运行且同一 Agent 实例内；任一缺失都返回 false。 */
  public boolean matchesAgentScope(Scope other) {
    if (other == null || runId == null || agentId == null) return false;
    return runId.equals(other.runId) && agentId.equals(other.agentId);
  }

  private static String normalize(String value) {
    return value == null || value.isBlank() ? null : value.strip();
  }
}
