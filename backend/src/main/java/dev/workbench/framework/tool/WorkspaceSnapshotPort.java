package dev.workbench.framework.tool;

/**
 * 工作区只读快照端口：H1 拒绝前后各采样一次，由上层实现（workspace/tool 装配层）注入。
 *
 * <p>framework 不依赖 workspace；实现方可复用 WorkspaceService 的既有哈希逻辑。
 */
@FunctionalInterface
public interface WorkspaceSnapshotPort {
  /** 返回稳定快照摘要；不可用时返回 null，调用方必须如实标记未记录而不是伪造相等。 */
  String snapshot(String workspaceId);
}
