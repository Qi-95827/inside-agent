package dev.workbench.observability;

import dev.workbench.persistence.repository.MonitoringDashboardRepository;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.HandoffRow;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.NodeRow;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.WorkflowHandoffRow;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 统一只读交接投影：把旧版角色交接与工作流依赖交接归一成同一组只读事实。
 *
 * <p>两条链路没有共享的稳定身份：旧版 {@code handoffs.id} 与 {@code workflow_handoffs} 的
 * {@code (receiver_attempt_id, dependency_node_id)} 之间既无外键也无内容摘要可对齐。因此本投影
 * <b>只保留来源、不做任何按节点名或时间猜测的合并</b>；将来若出现显式身份映射，再在该映射上合并去重。
 *
 * <p>状态只有三种：{@link #RECEIVED}（有接收回执）、{@link #SENT}（已发送但无回执）、
 * {@link #UNKNOWN}（历史记录缺失状态字段）。绝不把「没有记录」当成「没有发生」。
 */
@Service
public class RunHandoffProjectionService {
  public static final String LEGACY = "LEGACY";
  public static final String WORKFLOW = "WORKFLOW";
  public static final String SENT = "SENT";
  public static final String RECEIVED = "RECEIVED";
  public static final String UNKNOWN = "UNKNOWN";

  /** 归一只读记录；节点标识只在能证明映射时填写，否则保持 null。 */
  public record UnifiedHandoff(
      String id,
      String source,
      String direction,
      String fromNodeId,
      String toNodeId,
      String senderAgentId,
      String receiverAgentId,
      String senderAttemptId,
      String receiverAttemptId,
      String status,
      String sentAt,
      String receivedAt) {}

  private final MonitoringDashboardRepository repository;

  public RunHandoffProjectionService(MonitoringDashboardRepository repository) {
    this.repository = repository;
  }

  /** 读取一次运行的两种交接来源并归一；节点标签映射来自调用方已加载的节点快照。 */
  @Transactional(readOnly = true)
  public List<UnifiedHandoff> project(String runId, List<NodeRow> nodes) {
    Map<String, NodeRow> nodesById = new LinkedHashMap<>();
    Map<String, NodeRow> nodesByAgent = new LinkedHashMap<>();
    for (NodeRow node : nodes) {
      nodesById.put(node.id(), node);
      if (node.agentId() != null && !node.agentId().isBlank()) nodesByAgent.put(node.agentId(), node);
    }
    List<UnifiedHandoff> result = new ArrayList<>();
    for (HandoffRow row : repository.handoffs(runId)) {
      result.add(legacy(row, nodesByAgent));
    }
    for (WorkflowHandoffRow row : repository.workflowHandoffs(runId)) {
      // 工作流回执行只在接收时落库，accepted_at 非空即代表已接收；节点身份直接来自计划节点。
      String status =
          row.acceptedAt() == null || row.acceptedAt().isBlank() ? UNKNOWN : RECEIVED;
      result.add(
          new UnifiedHandoff(
              "workflow:" + row.receiverAttemptId() + ":" + row.dependencyNodeId(),
              WORKFLOW,
              "DEPENDENCY",
              nodeIdOrNull(nodesById, row.dependencyNodeId()),
              nodeIdOrNull(nodesById, row.receiverNodeId()),
              row.senderAgentId(),
              row.receiverAgentId(),
              row.senderAttemptId(),
              row.receiverAttemptId(),
              status,
              null,
              row.acceptedAt()));
    }
    return List.copyOf(result);
  }

  private static UnifiedHandoff legacy(HandoffRow row, Map<String, NodeRow> nodesByAgent) {
    NodeRow agentNode = row.agentId() == null ? null : nodesByAgent.get(row.agentId());
    String nodeId = agentNode == null ? null : agentNode.id();
    String direction = row.direction() == null ? UNKNOWN : row.direction();
    // 旧记录只有 Agent 维度：委派时 Agent 是接收方，其余方向（Agent 间交接/回传）Agent 是发送方。
    boolean delegation = "DELEGATION".equals(direction);
    String fromNodeId = delegation ? null : nodeId;
    String toNodeId = delegation ? nodeId : null;
    String status = row.receivedAt() == null || row.receivedAt().isBlank() ? SENT : RECEIVED;
    return new UnifiedHandoff(
        row.id(),
        LEGACY,
        direction,
        fromNodeId,
        toNodeId,
        delegation ? null : row.agentId(),
        delegation ? row.agentId() : null,
        null,
        null,
        status,
        row.createdAt(),
        row.receivedAt());
  }

  private static String nodeIdOrNull(Map<String, NodeRow> nodesById, String nodeId) {
    return nodeId != null && nodesById.containsKey(nodeId) ? nodeId : null;
  }
}
