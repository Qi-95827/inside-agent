package dev.workbench.framework.tool;

import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.agent.execution.AgentRuntime;
import java.util.List;

/**
 * 本次节点是否获准派发只读子分队，以及派发所需的全部已冻结事实。
 *
 * <p>它只由装配点（{@code AgentScopeExecutor}）构造：开关关闭、角色不含该工具或当前已是子分队
 * （{@code depth >= 1}）时一律为 {@link #disabled()}，工具提供者在装配阶段即拒绝注册。
 */
public record SubagentGrant(
    ReadOnlySubagentPort port,
    AgentRuntime runtime,
    String parentAgentId,
    String parentNodeId,
    AgentRole role,
    String runId,
    String workspaceId,
    List<String> readPaths,
    Scenario scenario,
    ModelMode modelMode,
    String modelConnectionId,
    AgentDefinitionRef definitionRef,
    String expectedDefinitionSha256,
    String locale,
    boolean runtimeRagEnabled,
    int depth) {
  public SubagentGrant {
    readPaths = readPaths == null ? List.of() : List.copyOf(readPaths);
  }

  /** 未获准派发：开关关闭、角色不允许或当前已是子分队。 */
  public static SubagentGrant disabled() {
    return new SubagentGrant(
        null, null, null, null, null, null, null, List.of(), null, null, null, null, null, null, false, 0);
  }

  /** 只有端口与运行时都就绪、角色已冻结且深度为 0 的父节点才允许派发。 */
  public boolean delegable() {
    return port != null && runtime != null && role != null && depth == 0;
  }

  /** 构造一次派发请求；未获准派发时返回 null，调用方必须拒绝而不是降级执行。 */
  public ReadOnlySubagentPort.Request request(String question, String purpose, int maxSummaryChars) {
    if (!delegable()) return null;
    return new ReadOnlySubagentPort.Request(
        runId,
        parentAgentId,
        parentNodeId,
        role,
        workspaceId,
        readPaths,
        scenario,
        modelMode,
        modelConnectionId,
        definitionRef,
        expectedDefinitionSha256,
        locale,
        runtimeRagEnabled,
        runtime,
        question,
        purpose,
        depth,
        maxSummaryChars);
  }
}
