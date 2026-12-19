package dev.workbench.delivery.reader;

import java.util.ArrayList;
import java.util.List;

/**
 * 2.2 通用教学规则门面：按固定顺序编排各内聚规则模块。
 *
 * <p>所有规则从类型化索引绑定，不按课名、自然语言、固定动作序号或时间接近选题。每张卡片的每个动态槽位都带至少一条可核对引用；没有权威事实时只产生规定的降级/缺口陈述。
 */
final class TeachingRuleBook {
  private TeachingRuleBook() {}

  static List<TeachingGenerator.Candidate> buildCandidates(TeachingEvidenceIndex index) {
    var out = new ArrayList<TeachingGenerator.Candidate>();
    TeachingOutcomeBoundaryRules.addT01(index, out);
    TeachingOutcomeBoundaryRules.addB01(index, out);
    TeachingScheduleAssemblyRules.addS01(index, out);
    TeachingScheduleAssemblyRules.addS02(index, out);
    TeachingHandoffRules.addS03(index, out);
    TeachingHandoffRules.addS03Handoffs(index, out);
    TeachingModelOriginRules.addS04(index, out);
    TeachingModelOriginRules.addS04ToolRequests(index, out);
    TeachingWorkflowOriginRules.addS04WorkflowOrigins(index, out);
    TeachingWorkflowOriginRules.addS04WorkflowCarriedReferences(index, out);
    TeachingGatewayRules.addS05(index, out);
    TeachingContextMemoryRules.addS06(index, out);
    TeachingContextMemoryRules.addS07(index, out);
    TeachingBudgetSubagentRules.addS08(index, out);
    TeachingBudgetSubagentRules.addS09(index, out);
    TeachingWriteVerifyRules.addWriteAndVerify(index, out);
    TeachingModelOriginRules.associateS04WithRequests(index, out);
    return out;
  }
}
