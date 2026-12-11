package dev.workbench.store;

import dev.workbench.domain.WorkbenchIds;
import dev.workbench.domain.WorkbenchTime;
import dev.workbench.persistence.entity.SubagentLedgerEntity;
import dev.workbench.persistence.repository.SubagentLedgerRepository;
import java.util.Collection;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 只读子分队双账本：主窗估算减负与子分队真实 Token/费用并列留痕。
 *
 * <p>写入方只有派发器：每次派发无论成功、失败、超时还是被预算拒绝都必须留一条，绝不静默丢弃。
 * 查询方必须先经 {@code ownership.requireRun} 校验归属；本类只做存储与投影，不判断权限。
 */
@Service
public class SubagentLedgerStore {
  /** 账本状态：稳定枚举名，前端只做翻译，不按文案匹配。 */
  public static final String SUCCEEDED = "SUCCEEDED";
  public static final String FAILED = "FAILED";
  public static final String TIMEOUT = "TIMEOUT";
  public static final String CANCELLED = "CANCELLED";
  public static final String BUDGET_EXCEEDED = "BUDGET_EXCEEDED";
  public static final String REJECTED = "REJECTED";

  private final SubagentLedgerRepository rows;
  private final TransactionTemplate tx;

  public SubagentLedgerStore(SubagentLedgerRepository rows, TransactionTemplate tx) {
    this.rows = rows;
    this.tx = tx;
  }

  /**
   * 一次派发一条；失败也必须落库，否则「派出过但没留痕」比失败本身更危险。
   *
   * <p>{@code entry.id()} 非空时直接使用该固定主键，供派发器与迟到回补共享唯一账本身份；为空时
   * 继续自动生成 ID，保持旧调用方 100% 兼容。
   */
  public void record(Entry entry) {
    tx.executeWithoutResult(
        ignored ->
            rows.save(
                new SubagentLedgerEntity(
                    entry.id() == null ? WorkbenchIds.newId() : entry.id(),
                    entry.runId(),
                    entry.parentNodeId(),
                    entry.subagentCallId(),
                    entry.purpose(),
                    entry.depth(),
                    entry.toolCalls(),
                    entry.parentSavedTokensEst(),
                    entry.subagentInputTokens(),
                    entry.subagentOutputTokens(),
                    entry.subagentCostMicros(),
                    entry.status(),
                    entry.createdAt() == null ? WorkbenchTime.now() : entry.createdAt())));
  }

  /**
   * 迟到结算回补：按固定 ledgerId 原地更新唯一一行，0 新增行，不覆盖终态 status/createdAt。
   *
   * <p>调用方必须已用 {@link #record(Entry)} 以同一 ID 落过初始终态行；找不到时静默返回，
   * 不伪造第二条或凭空新增。
   */
  public void reconcileUsage(
      String ledgerId,
      int toolCalls,
      Integer parentSavedTokensEst,
      Integer subagentInputTokens,
      Integer subagentOutputTokens,
      Long subagentCostMicros) {
    if (ledgerId == null || ledgerId.isBlank()) return;
    tx.executeWithoutResult(
        ignored ->
            rows.findById(ledgerId)
                .ifPresent(
                    row ->
                        row.reconcileUsage(
                            toolCalls,
                            parentSavedTokensEst,
                            subagentInputTokens,
                            subagentOutputTokens,
                            subagentCostMicros)));
  }

  /**
   * 本节点派发过的账本行，按时间正序。
   *
   * <p>节点标识优先按计划节点精确匹配；历史上没有节点行的运行退化为按父实例标识匹配，
   * 两者都查不到时返回空列表——空列表是「未派出」，不是「已派出但没有证据」。
   */
  public List<Entry> forNode(String runId, String parentNodeId, Collection<String> parentAgentIds) {
    var ids = parentAgentIds == null ? List.<String>of() : List.copyOf(parentAgentIds);
    var candidates = rows.findByRunIdOrderByCreatedAtAsc(runId);
    var result = new java.util.ArrayList<Entry>();
    for (var row : candidates) {
      boolean matchesNode = parentNodeId != null && parentNodeId.equals(row.getParentNodeId());
      boolean matchesAgent = ids.contains(row.getParentNodeId());
      if (matchesNode || matchesAgent) result.add(view(row));
    }
    return List.copyOf(result);
  }

  /** 全运行账本行：用于运行级双账本汇总。 */
  public List<Entry> forRun(String runId) {
    return rows.findByRunIdOrderByCreatedAtAsc(runId).stream().map(SubagentLedgerStore::view).toList();
  }

  private static Entry view(SubagentLedgerEntity row) {
    return new Entry(
        row.getId(),
        row.getRunId(),
        row.getParentNodeId(),
        row.getSubagentCallId(),
        row.getPurpose(),
        row.getDepth(),
        row.getToolCalls(),
        row.getParentSavedTokensEst(),
        row.getSubagentInputTokens(),
        row.getSubagentOutputTokens(),
        row.getSubagentCostMicros(),
        row.getStatus(),
        row.getCreatedAt());
  }

  /** 一条派发事实；Token 与费用可为空，空表示供应方未上报，绝不填估算值。 */
  public record Entry(
      String id,
      String runId,
      String parentNodeId,
      String subagentCallId,
      String purpose,
      int depth,
      int toolCalls,
      Integer parentSavedTokensEst,
      Integer subagentInputTokens,
      Integer subagentOutputTokens,
      Long subagentCostMicros,
      String status,
      String createdAt) {}
}
