package dev.workbench.framework.agent.execution;

/**
 * 只读子分队的独立启用开关与窗口上限。
 *
 * <p>默认关闭：这是「按需独立开关原语」，关闭时子分队工具在装配阶段完全不出现，而不是注册后再报错。
 * 三个上限都必须有界——不接受 {@code Integer.MAX_VALUE} 之类的「无限」配置，否则一次派发就能烧穿运行预算。
 */
public class SubagentReadonlyPolicy {
  /** 子分队短窗口的 ReAct 轮次上限；与父节点无关，也不可配置放大。 */
  public static final int MAX_ITERATIONS = 4;

  /** 单次派发允许回传父节点的摘要长度上限，避免子分队把整篇正文搬回父上下文。 */
  public static final int DEFAULT_MAX_SUMMARY_CHARS = 4000;

  /** 单次派发墙钟上限；超时按取消处理并落账本。 */
  public static final int DEFAULT_TIMEOUT_SECONDS = 120;

  private final boolean enabled;
  private final int maxSummaryChars;
  private final int timeoutSeconds;

  /** 默认关闭：独立验证与未配置环境不会悄悄获得派发能力。 */
  public SubagentReadonlyPolicy() {
    this(false, DEFAULT_MAX_SUMMARY_CHARS, DEFAULT_TIMEOUT_SECONDS);
  }

  public SubagentReadonlyPolicy(boolean enabled, int maxSummaryChars, int timeoutSeconds) {
    this.enabled = enabled;
    this.maxSummaryChars =
        maxSummaryChars < 1 || maxSummaryChars > 100_000
            ? DEFAULT_MAX_SUMMARY_CHARS
            : maxSummaryChars;
    this.timeoutSeconds =
        timeoutSeconds < 1 || timeoutSeconds > 1_800 ? DEFAULT_TIMEOUT_SECONDS : timeoutSeconds;
  }

  public boolean enabled() {
    return enabled;
  }

  public int maxSummaryChars() {
    return maxSummaryChars;
  }

  public int timeoutSeconds() {
    return timeoutSeconds;
  }

  /** 子分队的 ReAct 轮次上限；结构常量，防止配置漂移。 */
  public int maxIterations() {
    return MAX_ITERATIONS;
  }
}
