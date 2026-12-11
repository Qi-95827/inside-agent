package dev.workbench.studio;

import java.util.List;

/** 工作流蓝图的 REST 模型；字段名即 JSON 字段名。 */
public final class BlueprintModels {
  private BlueprintModels() {}

  /** 画布提交的整图；保存与发布都只接受这一种形状。 */
  public record Draft(
      String name,
      String description,
      String requiredScope,
      Integer maxAttempts,
      List<Node> nodes,
      List<Edge> edges,
      List<RevisionEdge> revisionEdges) {
    public Draft {
      nodes = nodes == null ? List.of() : List.copyOf(nodes);
      edges = edges == null ? List.of() : List.copyOf(edges);
      revisionEdges = revisionEdges == null ? List.of() : List.copyOf(revisionEdges);
    }
  }

  /** 一个画布节点；{@code semanticRole} 只用于视觉分组，权限以绑定 Agent 的真实角色为准。 */
  public record Node(
      String key,
      String label,
      String semanticRole,
      String agentKind,
      String definitionId,
      Integer definitionVersion,
      List<String> readPatterns,
      List<String> writePatterns,
      List<String> outputs,
      Budget budget,
      ModelOverride modelOverride,
      boolean breakpointBefore,
      Integer posX,
      Integer posY) {
    public Node {
      readPatterns = readPatterns == null ? List.of() : List.copyOf(readPatterns);
      writePatterns = writePatterns == null ? List.of() : List.copyOf(writePatterns);
      outputs = outputs == null ? List.of() : List.copyOf(outputs);
    }
  }

  /** 节点预算；字段为空表示继承私有 Agent 默认预算或系统默认。 */
  public record Budget(Integer maxModelCalls, Integer maxToolCalls) {}

  /** 节点模型覆盖：{@code mode} 为 mock / deepseek / user。 */
  public record ModelOverride(String mode, String connectionId) {}

  /** 交接边；{@code breakpointOnHandoff} 归一为接收节点的 {@code breakpointBefore}。 */
  public record Edge(
      String from, String to, HandoffContract handoffContract, boolean breakpointOnHandoff) {}

  /** 边契约：期望产物与摘要提示，作为节点入参提示与交接透视第二列对照。 */
  public record HandoffContract(List<String> expectedArtifacts, String summaryHint) {
    public HandoffContract {
      expectedArtifacts = expectedArtifacts == null ? List.of() : List.copyOf(expectedArtifacts);
    }
  }

  /** 反思回边；同一审查节点只允许一条。 */
  public record RevisionEdge(String reviewer, String target, int maxRevisions) {}

  /** 列表/详情视图。 */
  public record BlueprintView(
      String id,
      String name,
      String description,
      String status,
      int currentVersion,
      String draftSha256,
      String updatedAt,
      String archivedAt,
      Draft draft) {}

  /** 已发布版本视图；{@code snapshot} 是发布时的只读图。 */
  public record VersionView(
      String blueprintId,
      int version,
      String requiredScope,
      int maxAttempts,
      String graphSha256,
      String createdAt,
      Draft snapshot) {}

  /** 只读校验结果：{@code errors} 为空才算可发布。 */
  public record ValidationResult(
      boolean valid, String draftSha256, List<String> errors, List<String> warnings) {
    public ValidationResult {
      errors = errors == null ? List.of() : List.copyOf(errors);
      warnings = warnings == null ? List.of() : List.copyOf(warnings);
    }
  }

  /** 发布请求：带草稿摘要做乐观并发控制。 */
  public record PublishRequest(String expectedDraftSha256) {}

  /** 条件更新请求：{@code expectedDraftSha256} 不匹配返回 409。 */
  public record UpdateRequest(String expectedDraftSha256, Draft draft) {}

  /** 启动请求：工作区、模型与幂等键；费用硬预算可选，留空表示不启用。 */
  public record LaunchRequest(
      String workspaceId,
      String goal,
      String modelMode,
      String modelConnectionId,
      String clientRequestId,
      List<String> constraints,
      List<String> acceptanceCriteria,
      Long maxCostMicros,
      Boolean runtimeRagEnabled) {
    /** 兼容既有 8 参调用方：未显式授权运行期 RAG。 */
    public LaunchRequest(
        String workspaceId,
        String goal,
        String modelMode,
        String modelConnectionId,
        String clientRequestId,
        List<String> constraints,
        List<String> acceptanceCriteria,
        Long maxCostMicros) {
      this(
          workspaceId,
          goal,
          modelMode,
          modelConnectionId,
          clientRequestId,
          constraints,
          acceptanceCriteria,
          maxCostMicros,
          false);
    }

    /** 兼容既有 7 参调用方：不启用费用硬预算。 */
    public LaunchRequest(
        String workspaceId,
        String goal,
        String modelMode,
        String modelConnectionId,
        String clientRequestId,
        List<String> constraints,
        List<String> acceptanceCriteria) {
      this(
          workspaceId,
          goal,
          modelMode,
          modelConnectionId,
          clientRequestId,
          constraints,
          acceptanceCriteria,
          null);
    }

    public LaunchRequest {
      constraints = constraints == null ? List.of() : List.copyOf(constraints);
      acceptanceCriteria =
          acceptanceCriteria == null ? List.of() : List.copyOf(acceptanceCriteria);
    }
  }

  /** 启动结果。 */
  public record LaunchView(String runId, String taskId, String workspaceId, boolean replayed) {}
}
