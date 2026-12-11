package dev.workbench.framework.tool;

import java.util.List;

/**
 * 一次 H1 求值的只读输入：最终生效参数、归一化目标路径与执行阶段。
 *
 * <p>工作区快照摘要由上层网关在命中拒绝时采样并通过 evidence 回传；framework 层不依赖 workspace。
 */
public record SecurityHookRequest(
    String toolName,
    ToolEffect effect,
    String argsJson,
    List<String> targetPaths,
    Stage stage) {

  public enum Stage {
    PRE_TOOL_CALL,
    PRE_ACTION
  }

  public SecurityHookRequest {
    toolName = toolName == null ? "" : toolName.strip();
    effect = effect == null ? ToolEffect.READ_ONLY : effect;
    argsJson = argsJson == null ? "{}" : argsJson;
    targetPaths = targetPaths == null ? List.of() : List.copyOf(targetPaths);
    stage = stage == null ? Stage.PRE_TOOL_CALL : stage;
  }
}
