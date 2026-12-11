package dev.workbench.app;

import dev.workbench.framework.agent.execution.SubagentReadonlyPolicy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * 只读子分队的配置装配：开关与上限全部来自服务端配置，模型与用户都不能开启。
 *
 * <p>默认 {@code false}，与 H1 开关一致：按需独立开关原语，关闭时工具在装配阶段整体消失。
 */
@Configuration
class SubagentConfiguration {
  @Bean
  SubagentReadonlyPolicy subagentReadonlyPolicy(
      @Value("${workbench.subagent.readonly.enabled:false}") boolean enabled,
      @Value("${workbench.subagent.readonly.max-summary-chars:4000}") int maxSummaryChars,
      @Value("${workbench.subagent.readonly.timeout-seconds:120}") int timeoutSeconds) {
    return new SubagentReadonlyPolicy(enabled, maxSummaryChars, timeoutSeconds);
  }
}
