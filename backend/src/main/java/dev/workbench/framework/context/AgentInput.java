package dev.workbench.framework.context;

import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import java.util.List;
import java.util.Objects;

/** 实际提交给 Agent 的文本、受信装配代码记录的来源标识，以及本次随 Prompt 一并解析的记忆证据。 */
public record AgentInput(
    String runId,
    String text,
    List<Source> sources,
    List<AgentAssemblySnapshot.MemoryMatchView> memoryMatches,
    List<Origin> origins) {
  public AgentInput {
    if (text == null) throw new IllegalArgumentException("上下文文本不能为空。");
    sources = List.copyOf(sources);
    memoryMatches = memoryMatches == null ? List.of() : List.copyOf(memoryMatches);
    origins = origins == null ? List.of() : List.copyOf(origins);
  }

  /** 兼容未携带 2.2 来源旁路元数据的运行上下文构造。 */
  public AgentInput(
      String runId,
      String text,
      List<Source> sources,
      List<AgentAssemblySnapshot.MemoryMatchView> memoryMatches) {
    this(runId, text, sources, memoryMatches, List.of());
  }

  /** 兼容未携带记忆证据的运行上下文构造。 */
  public AgentInput(String runId, String text, List<Source> sources) {
    this(runId, text, sources, List.of());
  }

  /** 兼容没有运行标识的独立上下文构造。 */
  public AgentInput(String text, List<Source> sources) {
    this(null, text, sources, List.of());
  }

  /** 上下文贡献器返回片段时一并携带同批记忆证据，供执行器直接写入装配快照而不再二次查库。 */
  public AgentInput(
      String text,
      List<Source> sources,
      List<AgentAssemblySnapshot.MemoryMatchView> memoryMatches) {
    this(null, text, sources, memoryMatches);
  }

  public record Source(Kind kind, String id, Integer version) {
    public Source {
      Objects.requireNonNull(kind, "上下文来源类型不能为空");
      if (id == null || !id.matches("[A-Za-z0-9_-]{1,96}") || (version != null && version < 1))
        throw new IllegalArgumentException("上下文来源标识或版本无效。");
    }
  }

  public enum Kind {
    CONTRIBUTOR,
    TASK,
    MEMORY,
    BUG_CHECK,
    HANDOFF,
    WORKFLOW_NODE,
    WORKFLOW_ATTEMPT,
    SYSTEM_CHECK,
    TOOL_CALL
  }

  /**
   * 2.2 B 批可选来源旁路元数据：描述接收尝试的输入块候选来源，不进入模型可见文本。
   *
   * <p>只有装配器在同一次输入构造中显式传递、且 ControlledModel 在最终消息块上能定位时才可落库；
   * 它不是卡片事实，也不改变请求内容或订阅/重试语义。
   */
  public record Origin(
      String receiverAttemptId,
      String dependencyNodeId,
      String sourceKind,
      String sourceNodeId,
      String sourceExecutionId,
      int inputOrdinal,
      String fieldKind,
      String receiptKey,
      String relationKind,
      int schemaVersion) {
    public Origin {
      if (receiverAttemptId == null || receiverAttemptId.isBlank())
        throw new IllegalArgumentException("接收尝试标识不能为空。");
      if (dependencyNodeId == null || dependencyNodeId.isBlank())
        throw new IllegalArgumentException("依赖节点标识不能为空。");
      if (sourceKind == null || sourceKind.isBlank())
        throw new IllegalArgumentException("来源类型不能为空。");
      if (sourceNodeId == null || sourceNodeId.isBlank())
        throw new IllegalArgumentException("来源节点不能为空。");
      if (sourceExecutionId == null || sourceExecutionId.isBlank())
        throw new IllegalArgumentException("来源执行标识不能为空。");
      if (inputOrdinal < 0) throw new IllegalArgumentException("输入序号不能为负。");
      if (fieldKind == null || fieldKind.isBlank())
        throw new IllegalArgumentException("来源字段类型不能为空。");
      if (relationKind == null || relationKind.isBlank())
        throw new IllegalArgumentException("关系类型不能为空。");
      if (schemaVersion < 1) throw new IllegalArgumentException("schema 版本无效。");
    }
  }
}
