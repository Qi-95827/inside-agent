package dev.workbench.agent;

import dev.workbench.framework.tool.ToolSpecification;
import dev.workbench.workspace.WorkspaceService;

/**
 * 测试探针：让跨包的真实生产链路测试能复用包级 {@link WorkspaceWriteTool} 规范。
 *
 * <p>只转发生产实现，不改变任何行为；不进入主代码。
 */
public final class WorkspaceWriteProbe {
  private WorkspaceWriteProbe() {}

  public static ToolSpecification<WorkspaceWriteTool.WriteReceipt> specification(
      WorkspaceService service, String workspaceId, String scope) {
    return WorkspaceWriteTool.specification(service, workspaceId, scope);
  }

  public static WorkspaceWriteTool.WriteReceipt writeFile(
      WorkspaceService service,
      String workspaceId,
      String scope,
      String expectedSha256,
      String content) {
    return WorkspaceWriteTool.writeFile(
        service, workspaceId, scope, expectedSha256, content);
  }
}
