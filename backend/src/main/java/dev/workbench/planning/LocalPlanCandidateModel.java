package dev.workbench.planning;

import dev.workbench.framework.planning.PlanCandidateModel;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * 本地规则规划器的装配入口，仅在 {@code workbench.planning.generator=local} 时启用。
 *
 * <p>规则本身位于 {@link LocalPlanCandidatePlanner}：候选生成服务按规划模式直接调用同一实现，
 * 因此 {@code MOCK}/{@code LOCAL} 不依赖这个条件 Bean 是否装配，任何模式下都能保证零外呼。
 */
@Component
@ConditionalOnProperty(name = "workbench.planning.generator", havingValue = "local")
public class LocalPlanCandidateModel implements PlanCandidateModel {
  private final LocalPlanCandidatePlanner planner = new LocalPlanCandidatePlanner();

  @Override
  public Reply propose(String instructions, String input) {
    return planner.propose(instructions, input);
  }
}
