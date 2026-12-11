package dev.workbench.framework.tool;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * Gate 5.5 活跃审批上下文注册表。
 *
 * <p>以审批单唯一 ID 登记与 {@code ToolGateway} 同源的 {@code editedValidate}，以及本次调用的真实
 * {@link ToolEffect} 与目标路径。审批接口命中时复用同一份运行态事实，避免把只读 MCP 调用误判为写操作。
 * 注册与注销都按 {@code (approvalId, context)} 身份精确配对，避免旧调用误删新注册。注册表位于 {@code
 * framework} 纯契约层，不依赖业务或持久化包。
 */
public final class ApprovalEditPrechecks {
  private static final Map<String, Context> ACTIVE = new ConcurrentHashMap<>();

  private ApprovalEditPrechecks() {}

  /** 一次活跃审批的不可变运行态上下文；effect 为 null 表示历史调用未提供，读取方须走离线兜底。 */
  public record Context(
      ToolEffect effect, List<String> targetPaths, Consumer<String> editedValidate) {
    public Context {
      targetPaths = targetPaths == null ? List.of() : List.copyOf(targetPaths);
    }
  }

  /** 历史兼容入口：只登记改参预检器，不携带 effect/路径。 */
  public static void register(String approvalId, Consumer<String> validator) {
    if (approvalId != null && validator != null)
      ACTIVE.put(approvalId, new Context(null, List.of(), validator));
  }

  /** 登记完整审批上下文并返回同一实例凭证；注销必须使用该实例。 */
  public static Context registerContext(
      String approvalId,
      ToolEffect effect,
      List<String> targetPaths,
      Consumer<String> editedValidate) {
    if (approvalId == null) return null;
    Context context = new Context(effect, targetPaths, editedValidate);
    ACTIVE.put(approvalId, context);
    return context;
  }

  /** 只移除本次注册的同一个 validator，绝不误删后来者。 */
  public static void unregister(String approvalId, Consumer<String> validator) {
    if (approvalId != null && validator != null)
      ACTIVE.computeIfPresent(
          approvalId, (key, current) -> current.editedValidate() == validator ? null : current);
  }

  /** 仅当当前登记仍是同一实例时才注销，防止旧调用误删新注册。 */
  public static void unregisterContext(String approvalId, Context context) {
    if (approvalId != null && context != null) ACTIVE.remove(approvalId, context);
  }

  public static Context context(String approvalId) {
    return approvalId == null ? null : ACTIVE.get(approvalId);
  }

  /**
   * 执行活跃预检。
   *
   * @return true 表示命中并已通过；false 表示当前没有活跃调用，调用方应使用持久化兜底预检
   */
  public static boolean validate(String approvalId, String editedArgsJson) {
    Context context = context(approvalId);
    if (context == null || context.editedValidate() == null) return false;
    context.editedValidate().accept(editedArgsJson);
    return true;
  }

  /** 该审批单当前是否有活跃预检器；用于兜底预检无法重建同等约束时拒绝受理。 */
  public static boolean active(String approvalId) {
    Context context = context(approvalId);
    return context != null && context.editedValidate() != null;
  }

  /** 单次写入字节上限，与 ToolGateway 04 门保持同一数值。 */
  public static void requireWriteByteLimit(String content) {
    if (content != null && content.getBytes(StandardCharsets.UTF_8).length > 1_000_000)
      throw new IllegalArgumentException("单次写入超过 1,000,000 字节上限。");
  }
}
