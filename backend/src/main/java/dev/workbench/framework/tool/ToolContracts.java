package dev.workbench.framework.tool;

import dev.workbench.domain.ToolKind;

/** 内置工具的服务端契约版本；版本不由模型或用户选择。 */
public final class ToolContracts {
  public static final int SIMULATED_VERSION = 1;
  public static final int SINGLE_FILE_VERSION = 1;
  public static final int MULTI_FILE_VERSION = 2;
  public static final int SEARCH_VERSION = 1;
  /** 作用域只读工具（知识库检索、上下文产物回读）的契约版本。 */
  public static final int READ_SCOPE_VERSION = 1;

  /** 按需翻书工具（JIT 技能手册）的契约版本；手册集合由装配快照确定，与文件数无关。 */
  public static final int SKILL_MANUAL_VERSION = 1;

  private ToolContracts() {}

  /** 操作性质由受控工具类型决定。 */
  public static ToolEffect effectFor(ToolKind kind) {
    return switch (kind) {
      case SIMULATED_INSPECTION, WORKSPACE_READ, WORKSPACE_SEARCH, KNOWLEDGE_SEARCH,
              CONTEXT_ARTIFACT_READ, SKILL_MANUAL_READ, SUBAGENT_READONLY_EXPLORE ->
          ToolEffect.READ_ONLY;
      // 受控 HTTP 的写语义由具体方法决定，这里给出静态默认值，实际调用使用显式推导的效果。
      case WORKSPACE_WRITE, PRIVATE_HTTP, MCP -> ToolEffect.WRITE;
    };
  }

  /** 根据实际将注册的工具类型和授权文件数量选择契约。 */
  public static int versionFor(ToolKind kind, int fileCount) {
    if (kind == null || fileCount < 0 || fileCount > 20)
      throw new IllegalArgumentException("工具契约参数无效。");
    return switch (kind) {
      case SIMULATED_INSPECTION -> SIMULATED_VERSION;
      case KNOWLEDGE_SEARCH, CONTEXT_ARTIFACT_READ, PRIVATE_HTTP, SKILL_MANUAL_READ,
              SUBAGENT_READONLY_EXPLORE ->
          // 这几个工具的作用域由运行、工作区或冻结的工具版本决定，与授权文件数量无关。
          READ_SCOPE_VERSION;
      case WORKSPACE_SEARCH -> {
        if (fileCount == 0) throw new IllegalArgumentException("搜索工具需要授权文件。");
        yield SEARCH_VERSION;
      }
      case WORKSPACE_READ, WORKSPACE_WRITE -> {
        if (fileCount == 0) throw new IllegalArgumentException("文件工具需要授权文件。");
        yield fileCount == 1 ? SINGLE_FILE_VERSION : MULTI_FILE_VERSION;
      }
      case MCP -> 1;
    };
  }
}
